SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path=ev_ferry,pg_catalog;

CREATE FUNCTION lock_ferry_assignment(company uuid,assignment uuid) RETURNS ferry_assignments LANGUAGE plpgsql
 SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE f ferry_assignments; m company_ferry_memberships;
 BEGIN
 IF NOT can_manage_company(company) THEN RAISE insufficient_privilege; END IF;
 SELECT a.* INTO f FROM ferry_assignments a JOIN company_ferry_memberships e ON e.id=a.membership_id
 WHERE a.id=assignment AND e.company_id=company;
 IF f.id IS NULL THEN RETURN NULL; END IF;
 m:=lock_roster_member(company,f.membership_id);
 IF m.id IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO f FROM ferry_assignments WHERE id=assignment AND membership_id=m.id FOR UPDATE;
 RETURN f;
 END $$;
CREATE FUNCTION require_ferry_assignment_window(window_id uuid,pickup uuid,dropoff uuid) RETURNS service_kind LANGUAGE plpgsql
 SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE commute service_kind;
 BEGIN
 SELECT w.kind INTO commute FROM service_windows w JOIN lines l ON l.id=w.line_id
 WHERE w.id=window_id AND w.retired_at IS NULL AND l.retired_at IS NULL AND w.kind IN ('morning','evening') FOR SHARE OF w,l;
 IF NOT FOUND THEN PERFORM schedule_conflict('Choose an active morning or evening service window'); END IF;
 PERFORM FROM stops WHERE id IN(pickup,dropoff) ORDER BY id FOR SHARE;
 IF NOT EXISTS(SELECT FROM ferry_compatible_versions(window_id,pickup,dropoff)) THEN
   PERFORM schedule_conflict('Pickup must precede drop-off on an active route');
 END IF;
 RETURN commute;
 END $$;
CREATE FUNCTION require_assignment_member(m company_ferry_memberships,dates daterange) RETURNS void LANGUAGE plpgsql
 SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF NOT roster_membership_current_or_future(m) OR dates IS NULL OR isempty(dates) OR lower_inf(dates)
  OR lower(dates)<local_service_date() OR NOT (m.effective @> dates) THEN
  PERFORM schedule_conflict('Assignment dates must be within the current or upcoming company enrollment');
 END IF;
 IF m.rider_id IS NOT NULL THEN PERFORM require_active_rider(m.rider_id); END IF;
 END $$;
CREATE FUNCTION ferry_member_dates(m company_ferry_memberships,start_day date,last_day date) RETURNS daterange LANGUAGE plpgsql
 SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF last_day IS NULL AND NOT upper_inf(m.effective) THEN last_day:=upper(m.effective)-1; END IF;
 RETURN roster_effective_dates(start_day,last_day);
 END $$;
CREATE OR REPLACE FUNCTION assign_ferry(membership uuid,service_window uuid,pickup uuid,dropoff uuid,dates daterange)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE m company_ferry_memberships; commute service_kind; result uuid;
 BEGIN
 SELECT * INTO m FROM company_ferry_memberships WHERE id=membership AND can_manage_company(company_id);
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 m:=lock_roster_member(m.company_id,membership);
 PERFORM require_assignment_member(m,dates);
 commute:=require_ferry_assignment_window(service_window,pickup,dropoff);
 SELECT id INTO result FROM ferry_assignments WHERE membership_id=membership AND cancelled_at IS NULL
 AND service_window_id=service_window AND pickup_stop_id=pickup AND dropoff_stop_id=dropoff AND effective=dates;
 IF FOUND THEN RETURN result; END IF;
 INSERT INTO ferry_assignments(membership_id,service_window_id,kind,pickup_stop_id,dropoff_stop_id,effective,created_by_account_id)
 VALUES(membership,service_window,commute,pickup,dropoff,dates,actor_id()) RETURNING id INTO result;
 RETURN result;
 END $$;
CREATE FUNCTION create_company_ferry_assignment(company uuid,membership uuid,window_id uuid,pickup uuid,dropoff uuid,start_day date,last_day date)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE m company_ferry_memberships; result uuid;
 BEGIN
 m:=lock_roster_member(company,membership);
 IF m.id IS NULL THEN RETURN NULL; END IF;
 result:=assign_ferry(m.id,window_id,pickup,dropoff,ferry_member_dates(m,start_day,last_day));
 RETURN company_assignment_detail(company,result);
 END $$;
CREATE FUNCTION ferry_assignment_used_after(assignment uuid,service_day date) RETURNS boolean LANGUAGE sql STABLE
 SET search_path=pg_catalog,ev_ferry AS $$
 SELECT EXISTS(SELECT FROM rides r JOIN departures d ON d.id=r.departure_id WHERE r.ferry_assignment_id=assignment AND d.service_date>=service_day)
$$;
CREATE FUNCTION company_assignment_change_preview(company uuid,assignment uuid,effective_on date) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE f ferry_assignments;
 BEGIN
 IF NOT can_read_company(company) THEN RAISE insufficient_privilege; END IF;
 IF effective_on IS NULL OR effective_on<local_service_date() THEN RAISE invalid_parameter_value; END IF;
 SELECT a.* INTO f FROM ferry_assignments a JOIN company_ferry_memberships m ON m.id=a.membership_id WHERE a.id=assignment AND m.company_id=company;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('hasHistoricalUse',ferry_assignment_used_after(f.id,effective_on),
  'otherPeriods',coalesce((SELECT jsonb_agg(ferry_assignment_json(a) ORDER BY lower(a.effective),a.id)
  FROM ferry_assignments a WHERE a.membership_id=f.membership_id AND a.kind=f.kind AND a.id<>f.id
    AND a.cancelled_at IS NULL AND a.effective && daterange(effective_on,NULL,'[)')),'[]'::jsonb));
 END $$;
CREATE FUNCTION replace_company_ferry_assignment(company uuid,assignment uuid,window_id uuid,pickup uuid,dropoff uuid,
 effective_on date,last_day date,why text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE f ferry_assignments; m company_ferry_memberships; dates daterange; commute service_kind; result uuid;
 BEGIN
 f:=lock_ferry_assignment(company,assignment);
 IF f.id IS NULL THEN RETURN NULL; END IF;
 IF why IS NULL OR btrim(why)='' OR effective_on IS NULL THEN RAISE invalid_parameter_value; END IF;
 SELECT * INTO m FROM company_ferry_memberships WHERE id=f.membership_id;
 dates:=ferry_member_dates(m,effective_on,last_day);
 PERFORM require_assignment_member(m,dates);
 commute:=require_ferry_assignment_window(window_id,pickup,dropoff);
 IF commute<>f.kind THEN PERFORM schedule_conflict('Replacement must use the same commute kind'); END IF;
 SELECT id INTO result FROM ferry_assignments WHERE membership_id=f.membership_id AND cancelled_at IS NULL
 AND service_window_id=window_id AND pickup_stop_id=pickup AND dropoff_stop_id=dropoff AND effective=dates;
 IF FOUND THEN RETURN company_assignment_detail(company,result); END IF;
 IF f.cancelled_at IS NOT NULL OR effective_on<lower(f.effective) OR (NOT upper_inf(f.effective) AND effective_on>upper(f.effective))
 THEN PERFORM schedule_conflict('Choose a replacement date within or adjacent to the original assignment'); END IF;
 IF ferry_assignment_used_after(f.id,effective_on) THEN PERFORM schedule_conflict('This assignment has a ride on or after the selected date'); END IF;
 PERFORM set_config('ev_ferry.assignment_reason',btrim(why),true);
 PERFORM set_config('ev_ferry.assignment_action','replaced',true);
 IF effective_on=lower(f.effective) THEN
   UPDATE ferry_assignments SET cancelled_at=clock_timestamp() WHERE id=f.id;
 ELSIF upper_inf(f.effective) OR effective_on<upper(f.effective) THEN
   UPDATE ferry_assignments SET effective=daterange(lower(f.effective),effective_on,'[)') WHERE id=f.id;
 END IF;
 PERFORM set_config('ev_ferry.assignment_related',f.id::text,true);
 result:=assign_ferry(m.id,window_id,pickup,dropoff,dates);
 PERFORM set_config('ev_ferry.assignment_related','',true);
 PERFORM set_config('ev_ferry.assignment_action','',true);
 PERFORM set_config('ev_ferry.assignment_reason','',true);
 RETURN company_assignment_detail(company,result);
 END $$;
CREATE FUNCTION end_company_ferry_assignment(company uuid,assignment uuid,first_ineligible date,why text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE f ferry_assignments;
 BEGIN
 f:=lock_ferry_assignment(company,assignment);
 IF f.id IS NULL THEN RETURN NULL; END IF;
 IF why IS NULL OR btrim(why)='' OR first_ineligible IS NULL OR first_ineligible<local_service_date() THEN RAISE invalid_parameter_value; END IF;
 IF f.cancelled_at IS NOT NULL OR (NOT upper_inf(f.effective) AND upper(f.effective)<=first_ineligible) THEN RETURN ferry_assignment_json(f); END IF;
 IF ferry_assignment_used_after(f.id,first_ineligible) THEN PERFORM schedule_conflict('This assignment has a ride on or after the selected date'); END IF;
 PERFORM set_config('ev_ferry.assignment_reason',btrim(why),true);
 PERFORM set_config('ev_ferry.assignment_action',CASE WHEN first_ineligible<=lower(f.effective) THEN 'cancelled' ELSE 'ended' END,true);
 IF first_ineligible<=lower(f.effective) THEN UPDATE ferry_assignments SET cancelled_at=clock_timestamp() WHERE id=f.id;
 ELSE UPDATE ferry_assignments SET effective=daterange(lower(f.effective),first_ineligible,'[)') WHERE id=f.id; END IF;
 PERFORM set_config('ev_ferry.assignment_action','',true);
 PERFORM set_config('ev_ferry.assignment_reason','',true);
 RETURN company_assignment_detail(company,f.id);
 END $$;
CREATE FUNCTION cancel_company_ferry_assignment(company uuid,assignment uuid,why text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE f ferry_assignments;
 BEGIN
 f:=lock_ferry_assignment(company,assignment);
 IF f.id IS NULL THEN RETURN NULL; END IF;
 IF why IS NULL OR btrim(why)='' THEN RAISE invalid_parameter_value; END IF;
 IF f.cancelled_at IS NOT NULL THEN RETURN ferry_assignment_json(f); END IF;
 IF lower(f.effective)<local_service_date() OR EXISTS(SELECT FROM rides WHERE ferry_assignment_id=f.id)
 THEN PERFORM schedule_conflict('Use End assignment for a started or used assignment'); END IF;
 RETURN end_company_ferry_assignment(company,f.id,local_service_date(),why);
 END $$;
CREATE OR REPLACE FUNCTION cancel_ferry_assignment(assignment uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE company uuid;
 BEGIN
 SELECT m.company_id INTO company FROM ferry_assignments f JOIN company_ferry_memberships m ON m.id=f.membership_id
 WHERE f.id=assignment AND f.cancelled_at IS NULL AND can_manage_company(m.company_id);
 IF NOT FOUND THEN RETURN false; END IF;
 RETURN cancel_company_ferry_assignment(company,assignment,'Assignment cancelled') IS NOT NULL;
 END $$;
CREATE OR REPLACE FUNCTION company_assignment_history(company uuid,assignment uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF company_assignment_detail(company,assignment) IS NULL THEN RETURN NULL; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'eventType',e.event_type,'actorName',coalesce(a.display_name,'System'),
 'occurredAt',e.occurred_at,'reason',e.reason,'previousEffective',e.previous_effective::text,'newEffective',e.new_effective::text,
 'assignmentId',e.assignment_id,'relatedAssignmentId',e.related_assignment_id,'changeSummary',e.change_summary) ORDER BY e.occurred_at DESC,e.id DESC)
 FROM ferry_assignment_events e LEFT JOIN accounts a ON a.id=e.actor_account_id
 WHERE e.assignment_id=assignment OR e.related_assignment_id=assignment),'[]'::jsonb);
 END $$;

-- Recheck a ferry assignment after the existing rider account share lock.
-- Prior historical rides and paid/sponsored booking paths keep their established rules.
CREATE OR REPLACE FUNCTION guard_roster_sponsored_boarding() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF NEW.sponsoring_membership_id IS NOT NULL THEN
   PERFORM require_sponsored_eligibility(NEW.sponsoring_membership_id,NEW.rider_id,NEW.departure_id);
 END IF;
 IF NEW.ferry_assignment_id IS NOT NULL AND NOT EXISTS(
   SELECT FROM ferry_assignments f JOIN company_ferry_memberships m ON m.id=f.membership_id
   JOIN riders r ON r.id=m.rider_id JOIN accounts account ON account.id=r.account_id
   JOIN departures d ON d.id=NEW.departure_id JOIN route_patterns p ON p.id=d.route_pattern_id
   JOIN departure_stops a ON a.id=NEW.pickup_stop_id AND a.departure_id=d.id
   JOIN departure_stops b ON b.id=NEW.booked_dropoff_stop_id AND b.departure_id=d.id
   WHERE f.id=NEW.ferry_assignment_id AND m.id=NEW.sponsoring_membership_id AND m.rider_id=NEW.rider_id
   AND account.phone_verified_at IS NOT NULL AND f.cancelled_at IS NULL AND f.effective @> d.service_date
   AND p.service_window_id=f.service_window_id AND a.stop_id=f.pickup_stop_id AND b.stop_id=f.dropoff_stop_id
   AND a.skipped_at IS NULL AND b.skipped_at IS NULL AND b.position>a.position
 ) THEN PERFORM schedule_conflict('Ferry assignment is unavailable for this departure'); END IF;
 RETURN NEW;
 END $$;
GRANT EXECUTE ON FUNCTION create_company_ferry_assignment(uuid,uuid,uuid,uuid,uuid,date,date),
 company_assignment_change_preview(uuid,uuid,date),replace_company_ferry_assignment(uuid,uuid,uuid,uuid,uuid,date,date,text),
 end_company_ferry_assignment(uuid,uuid,date,text),cancel_company_ferry_assignment(uuid,uuid,text) TO ev_ferry_runtime;
