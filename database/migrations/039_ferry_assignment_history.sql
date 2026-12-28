SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path=ev_ferry,pg_catalog;
-- Propagate the HR enrollment end reason into resulting assignment events.
CREATE OR REPLACE FUNCTION end_company_roster_member(company uuid,membership uuid,first_ineligible date,why text) RETURNS jsonb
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
 PERFORM set_config('ev_ferry.roster_reason',btrim(why),true);
 PERFORM trim_roster_assignments(m.id,first_ineligible);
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

CREATE FUNCTION guard_ferry_assignment_event_relation() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF NEW.related_assignment_id IS NOT NULL AND NOT EXISTS(
  SELECT FROM ferry_assignments a JOIN ferry_assignments b ON b.id=NEW.related_assignment_id
  WHERE a.id=NEW.assignment_id AND a.id<>b.id AND a.membership_id=b.membership_id AND a.kind=b.kind
 ) THEN RAISE EXCEPTION 'Related assignments must belong to the same employee and commute period' USING ERRCODE='23514'; END IF;
 RETURN NEW;
 END $$;
CREATE TRIGGER ferry_assignment_event_relation_guard BEFORE INSERT ON ferry_assignment_events
 FOR EACH ROW EXECUTE FUNCTION guard_ferry_assignment_event_relation();
