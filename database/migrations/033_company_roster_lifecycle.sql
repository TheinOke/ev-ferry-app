SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path=ev_ferry,pg_catalog;

CREATE FUNCTION roster_affected_services(membership uuid,first_ineligible date) RETURNS jsonb LANGUAGE sql STABLE
 SET search_path=pg_catalog,ev_ferry AS $$
 SELECT jsonb_build_object(
 'assignments',(SELECT count(*) FROM ferry_assignments f WHERE f.membership_id=membership AND f.cancelled_at IS NULL AND f.effective && daterange(first_ineligible,NULL,'[)')),
 'bookings',coalesce((SELECT jsonb_agg(jsonb_build_object('id',b.id,'departureId',d.id,'serviceDate',d.service_date,'status',b.status) ORDER BY d.service_date,b.id)
 FROM bookings b JOIN departures d ON d.id=b.departure_id WHERE b.sponsoring_membership_id=membership
  AND b.status IN ('held','confirmed') AND d.service_date>=first_ineligible AND d.status IN ('draft','published','running')
  AND NOT EXISTS(SELECT FROM rides WHERE booking_id=b.id)),'[]'::jsonb),
 'offers',coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'bookingId',b.id,'departureId',d.id,'serviceDate',d.service_date) ORDER BY d.service_date,o.id)
 FROM booking_change_offers o JOIN bookings b ON b.id=o.booking_id JOIN departures d ON d.id=o.proposed_departure_id
 WHERE b.sponsoring_membership_id=membership AND o.status='pending' AND o.expires_at>statement_timestamp()
  AND d.service_date>=first_ineligible AND d.status IN ('draft','published','running')),'[]'::jsonb))
$$;
CREATE FUNCTION company_roster_end_preview(company uuid,membership uuid,first_ineligible date) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF NOT can_read_company(company) THEN RAISE insufficient_privilege; END IF;
 IF first_ineligible IS NULL OR first_ineligible<local_service_date() THEN RAISE invalid_parameter_value; END IF;
 IF NOT EXISTS(SELECT FROM company_ferry_memberships WHERE company_id=company AND id=membership) THEN RETURN NULL; END IF;
 RETURN roster_affected_services(membership,first_ineligible);
 END $$;
CREATE FUNCTION require_roster_dependencies_resolved(membership uuid,first_ineligible date) RETURNS void LANGUAGE plpgsql
 SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE blockers jsonb;
 BEGIN
 blockers:=roster_affected_services(membership,first_ineligible);
 IF jsonb_array_length(blockers->'bookings')>0 OR jsonb_array_length(blockers->'offers')>0 THEN
   PERFORM schedule_conflict('Resolve affected sponsored bookings and replacement offers before ending enrollment');
 END IF;
 END $$;
CREATE FUNCTION trim_roster_assignments(membership uuid,first_ineligible date) RETURNS void LANGUAGE plpgsql
 SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 UPDATE ferry_assignments SET cancelled_at=clock_timestamp() WHERE membership_id=membership AND cancelled_at IS NULL
   AND lower(effective)>=first_ineligible;
 UPDATE ferry_assignments SET effective=daterange(lower(effective),first_ineligible,'[)')
 WHERE membership_id=membership AND cancelled_at IS NULL AND lower(effective)<first_ineligible
   AND effective && daterange(first_ineligible,NULL,'[)');
 END $$;
CREATE FUNCTION roster_has_history(membership uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,ev_ferry AS $$
 SELECT EXISTS(SELECT FROM bookings WHERE sponsoring_membership_id=membership)
 OR EXISTS(SELECT FROM rides WHERE sponsoring_membership_id=membership)
 OR EXISTS(SELECT FROM ferry_assignments WHERE membership_id=membership)
$$;
CREATE FUNCTION update_company_roster_member(company uuid,membership uuid,employee text,start_day date,last_day date)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE m company_ferry_memberships; dates daterange;
 BEGIN
 m:=lock_roster_member(company,membership);
 IF m.id IS NULL THEN RETURN NULL; END IF;
 IF NOT roster_membership_current_or_future(m) THEN PERFORM schedule_conflict('Enrollment is historical'); END IF;
 IF employee IS NULL OR btrim(employee)='' THEN RAISE invalid_parameter_value; END IF;
 dates:=roster_effective_dates(start_day,last_day);
 IF lower(dates)<>lower(m.effective) AND (lower(m.effective)<=local_service_date() OR lower(dates)<local_service_date() OR roster_has_history(m.id)) THEN
   PERFORM schedule_conflict('The original enrollment start cannot be changed');
 END IF;
 IF NOT upper_inf(dates) AND (upper_inf(m.effective) OR upper(dates)<upper(m.effective)) THEN
   PERFORM schedule_conflict('Use End enrollment to shorten the service period');
 END IF;
 IF m.effective=dates THEN
   UPDATE company_ferry_memberships SET employee_name=btrim(employee) WHERE id=m.id RETURNING * INTO m;
 ELSE
   UPDATE company_ferry_memberships SET employee_name=btrim(employee),effective=dates WHERE id=m.id RETURNING * INTO m;
 END IF;
 RETURN company_membership_json(m);
 END $$;
CREATE FUNCTION cancel_company_roster_member(company uuid,membership uuid,why text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE m company_ferry_memberships;
 BEGIN
 m:=lock_roster_member(company,membership);
 IF m.id IS NULL THEN RETURN NULL; END IF;
 IF why IS NULL OR btrim(why)='' THEN RAISE invalid_parameter_value; END IF;
 IF m.cancelled_at IS NOT NULL THEN RETURN company_membership_json(m); END IF;
 IF NOT roster_membership_current_or_future(m) OR (m.rider_id IS NOT NULL AND lower(m.effective)<local_service_date())
 OR roster_has_history(m.id) THEN PERFORM schedule_conflict('Use End enrollment for a started or used membership'); END IF;
 PERFORM set_config('ev_ferry.roster_reason',btrim(why),true);
 UPDATE company_ferry_memberships SET cancelled_at=clock_timestamp() WHERE id=m.id RETURNING * INTO m;
 PERFORM set_config('ev_ferry.roster_reason','',true);
 RETURN company_membership_json(m);
 END $$;
CREATE FUNCTION end_company_roster_member(company uuid,membership uuid,first_ineligible date,why text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE m company_ferry_memberships;
 BEGIN
 m:=lock_roster_member(company,membership);
 IF m.id IS NULL THEN RETURN NULL; END IF;
 IF why IS NULL OR btrim(why)='' OR first_ineligible IS NULL OR first_ineligible<local_service_date() THEN RAISE invalid_parameter_value; END IF;
 IF m.cancelled_at IS NOT NULL OR (NOT upper_inf(m.effective) AND upper(m.effective)<=first_ineligible) THEN RETURN company_membership_json(m); END IF;
 PERFORM require_roster_dependencies_resolved(m.id,first_ineligible);
 IF first_ineligible<=lower(m.effective) AND (EXISTS(SELECT FROM rides WHERE sponsoring_membership_id=m.id)
   OR EXISTS(SELECT FROM bookings b JOIN departures d ON d.id=b.departure_id
     WHERE b.sponsoring_membership_id=m.id AND d.service_date<first_ineligible)) THEN
   PERFORM schedule_conflict('Enrollment has historical service; choose a later first ineligible date');
 END IF;
 PERFORM trim_roster_assignments(m.id,first_ineligible);
 PERFORM set_config('ev_ferry.roster_reason',btrim(why),true);
 PERFORM set_config('ev_ferry.roster_end','true',true);
 IF first_ineligible<=lower(m.effective) THEN
   UPDATE company_ferry_memberships SET cancelled_at=clock_timestamp() WHERE id=m.id RETURNING * INTO m;
 ELSE
   UPDATE company_ferry_memberships SET effective=daterange(lower(m.effective),first_ineligible,'[)') WHERE id=m.id RETURNING * INTO m;
 END IF;
 PERFORM set_config('ev_ferry.roster_reason','',true);
 PERFORM set_config('ev_ferry.roster_end','',true);
 RETURN company_membership_json(m);
 END $$;
CREATE OR REPLACE FUNCTION cancel_ferry_membership(membership uuid) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE company uuid;
 BEGIN
 SELECT company_id INTO company FROM company_ferry_memberships WHERE id=membership AND cancelled_at IS NULL AND can_manage_company(company_id);
 IF NOT FOUND THEN RETURN false; END IF;
 RETURN cancel_company_roster_member(company,membership,'Registration cancelled') IS NOT NULL;
 END $$;

-- All admission paths revalidate after the rider account share lock. Roster
-- termination takes the account write lock before the membership lock.
CREATE FUNCTION require_sponsored_eligibility(membership uuid,passenger uuid,run uuid) RETURNS void LANGUAGE plpgsql
 SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 PERFORM require_active_rider(passenger);
 IF NOT EXISTS(SELECT FROM company_ferry_memberships m JOIN companies c ON c.id=m.company_id JOIN departures d ON d.id=run
   WHERE m.id=membership AND m.rider_id=passenger AND m.cancelled_at IS NULL AND c.retired_at IS NULL AND m.effective @> d.service_date)
 THEN PERFORM schedule_conflict('Company enrollment is unavailable for this service date'); END IF;
 END $$;
CREATE FUNCTION guard_roster_sponsored_booking() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF NEW.sponsoring_membership_id IS NOT NULL AND NEW.status IN ('held','confirmed') THEN
   PERFORM require_sponsored_eligibility(NEW.sponsoring_membership_id,NEW.rider_id,NEW.departure_id);
 END IF;
 RETURN NEW;
 END $$;
CREATE TRIGGER roster_sponsored_booking_guard BEFORE INSERT OR UPDATE OF status,departure_id,sponsoring_membership_id,rider_id
 ON bookings FOR EACH ROW EXECUTE FUNCTION guard_roster_sponsored_booking();
CREATE FUNCTION guard_roster_sponsored_offer() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE b bookings;
 BEGIN
 IF NEW.status='pending' THEN
   SELECT * INTO b FROM bookings WHERE id=NEW.booking_id;
   IF b.sponsoring_membership_id IS NOT NULL THEN PERFORM require_sponsored_eligibility(b.sponsoring_membership_id,b.rider_id,NEW.proposed_departure_id); END IF;
 END IF;
 RETURN NEW;
 END $$;
CREATE TRIGGER roster_sponsored_offer_guard BEFORE INSERT OR UPDATE OF status,proposed_departure_id ON booking_change_offers
 FOR EACH ROW EXECUTE FUNCTION guard_roster_sponsored_offer();
CREATE FUNCTION guard_roster_sponsored_boarding() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF NEW.sponsoring_membership_id IS NOT NULL THEN PERFORM require_sponsored_eligibility(NEW.sponsoring_membership_id,NEW.rider_id,NEW.departure_id); END IF;
 RETURN NEW;
 END $$;
CREATE TRIGGER roster_sponsored_boarding_guard BEFORE INSERT ON rides FOR EACH ROW EXECUTE FUNCTION guard_roster_sponsored_boarding();
CREATE FUNCTION guard_roster_assignment_range() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE m company_ferry_memberships;
 BEGIN
 IF NEW.cancelled_at IS NOT NULL THEN RETURN NEW; END IF;
 SELECT * INTO m FROM company_ferry_memberships WHERE id=NEW.membership_id;
 IF m.rider_id IS NOT NULL THEN PERFORM FROM accounts a JOIN riders r ON r.account_id=a.id WHERE r.id=m.rider_id FOR SHARE OF a;
 ELSE PERFORM lock_rider_identity(); END IF;
 IF NOT EXISTS(SELECT FROM company_ferry_memberships WHERE id=NEW.membership_id AND cancelled_at IS NULL AND effective @> NEW.effective)
 THEN PERFORM schedule_conflict('Assignment dates must be within company enrollment'); END IF;
 RETURN NEW;
 END $$;
CREATE TRIGGER roster_assignment_range_guard BEFORE INSERT OR UPDATE OF membership_id,effective,cancelled_at ON ferry_assignments
 FOR EACH ROW EXECUTE FUNCTION guard_roster_assignment_range();
GRANT EXECUTE ON FUNCTION company_roster_end_preview(uuid,uuid,date),update_company_roster_member(uuid,uuid,text,date,date),
 end_company_roster_member(uuid,uuid,date,text),cancel_company_roster_member(uuid,uuid,text) TO ev_ferry_runtime;
