SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path=ev_ferry,pg_catalog;

ALTER TABLE ferry_assignments ADD COLUMN created_at timestamptz, ADD COLUMN created_by_account_id uuid REFERENCES accounts;
ALTER TABLE ferry_assignments ALTER COLUMN created_at SET DEFAULT clock_timestamp();
CREATE TABLE ferry_assignment_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), assignment_id uuid NOT NULL REFERENCES ferry_assignments,
 related_assignment_id uuid REFERENCES ferry_assignments, actor_account_id uuid REFERENCES accounts,
 event_type text NOT NULL CHECK(event_type IN ('created','replaced','ended','cancelled','enrollment_adjusted')),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(), reason text,
 previous_effective daterange,new_effective daterange,change_summary jsonb
);
ALTER TABLE ferry_assignment_events ENABLE ROW LEVEL SECURITY;
CREATE INDEX ferry_assignment_event_history ON ferry_assignment_events(assignment_id,occurred_at DESC,id DESC);
CREATE INDEX ferry_assignment_member_period ON ferry_assignments(membership_id,kind,lower(effective) DESC,id);
CREATE INDEX rides_ferry_assignment_lookup ON rides(ferry_assignment_id) WHERE ferry_assignment_id IS NOT NULL;
CREATE FUNCTION forbid_ferry_assignment_event_revision() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog
 AS $$ BEGIN RAISE EXCEPTION 'Ferry assignment history is append-only'; END $$;
CREATE TRIGGER ferry_assignment_event_history_guard BEFORE UPDATE OR DELETE ON ferry_assignment_events
 FOR EACH ROW EXECUTE FUNCTION forbid_ferry_assignment_event_revision();

CREATE FUNCTION ferry_compatible_versions(window_id uuid,pickup uuid,dropoff uuid) RETURNS SETOF uuid
 LANGUAGE sql STABLE SET search_path=pg_catalog,ev_ferry AS $$
 SELECT DISTINCT p.id FROM route_patterns p JOIN service_windows w ON w.id=p.service_window_id
 JOIN lines l ON l.id=w.line_id
 JOIN route_stops a ON a.route_pattern_id=p.id JOIN route_stops b ON b.route_pattern_id=p.id AND b.position>a.position
 JOIN stops sa ON sa.id=a.stop_id JOIN stops sb ON sb.id=b.stop_id
 WHERE w.id=window_id AND w.kind IN ('morning','evening') AND p.retired_at IS NULL AND w.retired_at IS NULL
 AND l.retired_at IS NULL AND sa.retired_at IS NULL AND sb.retired_at IS NULL
 AND a.stop_id=pickup AND b.stop_id=dropoff AND pickup<>dropoff
$$;
CREATE FUNCTION ferry_assignment_snapshot(f ferry_assignments) RETURNS jsonb LANGUAGE sql STABLE
 SET search_path=pg_catalog,ev_ferry AS $$
 SELECT jsonb_build_object('serviceWindowId',w.id,'lineId',l.id,'lineName',l.name,'kind',f.kind,
 'windowStartsAt',w.starts_at,'windowEndsAt',w.ends_at,'pickupStopId',f.pickup_stop_id,'pickupName',a.name,
 'dropoffStopId',f.dropoff_stop_id,'dropoffName',b.name)
 FROM service_windows w JOIN lines l ON l.id=w.line_id JOIN stops a ON a.id=f.pickup_stop_id
 JOIN stops b ON b.id=f.dropoff_stop_id WHERE w.id=f.service_window_id
$$;
CREATE FUNCTION ferry_assignment_json(f ferry_assignments) RETURNS jsonb LANGUAGE sql STABLE
 SET search_path=pg_catalog,ev_ferry AS $$
 SELECT ferry_assignment_snapshot(f) || jsonb_build_object('assignmentId',f.id,'membershipId',m.id,'companyId',m.company_id,
 'startsOn',lower(f.effective),'lastServiceDay',CASE WHEN upper_inf(f.effective) THEN NULL ELSE upper(f.effective)-1 END,
 'createdAt',f.created_at,'cancelledAt',f.cancelled_at,
 'assignmentStatus',CASE WHEN f.cancelled_at IS NOT NULL THEN 'cancelled'
   WHEN m.cancelled_at IS NOT NULL OR (NOT upper_inf(m.effective) AND upper(m.effective)<=local_service_date())
      OR (NOT upper_inf(f.effective) AND upper(f.effective)<=local_service_date()) THEN 'ended'
   WHEN lower(f.effective)>local_service_date() THEN 'upcoming' ELSE 'active' END,
 'onboardingStatus',company_membership_json(m)->>'onboardingStatus',
 'employeeName',company_membership_json(m)->>'employeeName',
 'serviceReviewRequired',NOT EXISTS(SELECT FROM ferry_compatible_versions(f.service_window_id,f.pickup_stop_id,f.dropoff_stop_id)),
 'compatibleVersionIds',coalesce((SELECT jsonb_agg(id) FROM ferry_compatible_versions(f.service_window_id,f.pickup_stop_id,f.dropoff_stop_id) id),'[]'::jsonb))
 FROM company_ferry_memberships m WHERE m.id=f.membership_id
$$;
CREATE FUNCTION record_ferry_assignment_event() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE event text; why text:=nullif(current_setting('ev_ferry.assignment_reason',true),'');
 related uuid:=nullif(current_setting('ev_ferry.assignment_related',true),'')::uuid;
 BEGIN
 IF TG_OP='INSERT' THEN
  INSERT INTO ferry_assignment_events(assignment_id,actor_account_id,event_type,reason,new_effective,change_summary,related_assignment_id)
  VALUES(NEW.id,coalesce(actor_id(),NEW.created_by_account_id),'created',why,NEW.effective,ferry_assignment_snapshot(NEW),related);
 ELSIF NEW.effective IS DISTINCT FROM OLD.effective OR NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at THEN
  event:=coalesce(nullif(current_setting('ev_ferry.assignment_action',true),''),'enrollment_adjusted');
  INSERT INTO ferry_assignment_events(assignment_id,actor_account_id,event_type,reason,previous_effective,new_effective,change_summary,related_assignment_id)
  VALUES(NEW.id,actor_id(),event,coalesce(why,nullif(current_setting('ev_ferry.roster_reason',true),'')),OLD.effective,NEW.effective,ferry_assignment_snapshot(NEW),related);
 END IF;
 RETURN NULL;
 END $$;
CREATE TRIGGER ferry_assignment_event AFTER INSERT OR UPDATE ON ferry_assignments FOR EACH ROW EXECUTE FUNCTION record_ferry_assignment_event();

CREATE FUNCTION company_assignment_records(company uuid,service_day date) RETURNS TABLE(id uuid,profile jsonb)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF NOT can_read_company(company) THEN RAISE insufficient_privilege; END IF;
 RETURN QUERY SELECT m.id,company_membership_json(m)||jsonb_build_object('morning',CASE WHEN am.id IS NOT NULL THEN ferry_assignment_json(am) END,
 'evening',CASE WHEN pm.id IS NOT NULL THEN ferry_assignment_json(pm) END)
 FROM company_ferry_memberships m
 LEFT JOIN ferry_assignments am ON am.membership_id=m.id AND am.kind='morning' AND am.cancelled_at IS NULL AND am.effective @> service_day
 LEFT JOIN ferry_assignments pm ON pm.membership_id=m.id AND pm.kind='evening' AND pm.cancelled_at IS NULL AND pm.effective @> service_day
 WHERE m.company_id=company AND m.cancelled_at IS NULL AND m.effective @> service_day;
 END $$;
CREATE FUNCTION company_assignment_member(company uuid,membership uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE m company_ferry_memberships;
 BEGIN
 IF NOT can_read_company(company) THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO m FROM company_ferry_memberships WHERE id=membership AND company_id=company;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('member',company_membership_json(m),'assignments',
 coalesce((SELECT jsonb_agg(ferry_assignment_json(f) ORDER BY lower(f.effective) DESC,f.id) FROM ferry_assignments f WHERE f.membership_id=membership),'[]'::jsonb));
 END $$;
CREATE FUNCTION company_assignment_detail(company uuid,assignment uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF NOT can_read_company(company) THEN RAISE insufficient_privilege; END IF;
 RETURN (SELECT ferry_assignment_json(f) FROM ferry_assignments f JOIN company_ferry_memberships m ON m.id=f.membership_id
 WHERE f.id=assignment AND m.company_id=company);
 END $$;
CREATE FUNCTION company_assignment_history(company uuid,assignment uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF company_assignment_detail(company,assignment) IS NULL THEN RETURN NULL; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'eventType',e.event_type,'actorName',coalesce(a.display_name,'System'),
 'occurredAt',e.occurred_at,'reason',e.reason,'previousEffective',e.previous_effective::text,'newEffective',e.new_effective::text,
 'relatedAssignmentId',e.related_assignment_id,'changeSummary',e.change_summary) ORDER BY e.occurred_at DESC,e.id DESC)
 FROM ferry_assignment_events e LEFT JOIN accounts a ON a.id=e.actor_account_id WHERE e.assignment_id=assignment),'[]'::jsonb);
 END $$;
CREATE FUNCTION company_assignment_options(company uuid,commute service_kind,selected_line uuid DEFAULT NULL) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF NOT can_read_company(company) THEN RAISE insufficient_privilege; END IF;
 IF commute NOT IN ('morning','evening') THEN RAISE invalid_parameter_value; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('serviceWindowId',w.id,'lineId',l.id,'lineCode',l.code,'lineName',l.name,
 'kind',w.kind,'startsAt',w.starts_at,'endsAt',w.ends_at,'versions',
 (SELECT jsonb_agg(jsonb_build_object('id',p.id,'version',p.version,'name',coalesce(p.name,l.name),
 'startsAt',p.window_starts_at,'endsAt',p.window_ends_at,'stops',
 (SELECT jsonb_agg(jsonb_build_object('stopId',s.id,'name',s.name,'position',rs.position,'retired',s.retired_at IS NOT NULL) ORDER BY rs.position)
 FROM route_stops rs JOIN stops s ON s.id=rs.stop_id WHERE rs.route_pattern_id=p.id)) ORDER BY p.version DESC)
 FROM route_patterns p WHERE p.service_window_id=w.id AND p.retired_at IS NULL)) ORDER BY l.code,w.starts_at,w.id)
 FROM service_windows w JOIN lines l ON l.id=w.line_id WHERE w.kind=commute AND w.retired_at IS NULL AND l.retired_at IS NULL
 AND (selected_line IS NULL OR w.line_id=selected_line) AND EXISTS(SELECT FROM route_patterns p WHERE p.service_window_id=w.id AND p.retired_at IS NULL)),'[]'::jsonb);
 END $$;
CREATE FUNCTION company_assignment_departures(company uuid,window_id uuid,pickup uuid,dropoff uuid,service_day date) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF NOT can_read_company(company) THEN RAISE insufficient_privilege; END IF;
 IF pickup=dropoff OR NOT EXISTS(SELECT FROM service_windows WHERE id=window_id AND kind IN ('morning','evening') AND retired_at IS NULL) THEN RAISE invalid_parameter_value; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('departureId',d.id,'serviceDate',d.service_date,'pickupAt',a.scheduled_at,
 'dropoffAt',b.scheduled_at,'ferrySeatLimit',seats.seat_limit) ORDER BY a.scheduled_at,d.id)
 FROM departures d JOIN route_patterns p ON p.id=d.route_pattern_id
 JOIN departure_seat_allocations seats ON seats.departure_id=d.id AND seats.pool='ferry'
 JOIN LATERAL(SELECT x.position,x.scheduled_at FROM departure_stops x WHERE x.departure_id=d.id AND x.stop_id=pickup
   AND x.skipped_at IS NULL AND x.departed_at IS NULL AND EXISTS(SELECT FROM departure_stops z WHERE z.departure_id=d.id AND z.stop_id=dropoff
   AND z.position>x.position AND z.skipped_at IS NULL) ORDER BY x.position LIMIT 1) a ON true
 JOIN LATERAL(SELECT z.scheduled_at FROM departure_stops z WHERE z.departure_id=d.id AND z.stop_id=dropoff
   AND z.position>a.position AND z.skipped_at IS NULL ORDER BY z.position LIMIT 1) b ON true
 WHERE p.service_window_id=window_id AND d.service_date=service_day AND d.status IN ('published','running')),'[]'::jsonb);
 END $$;
CREATE FUNCTION own_ferry_assignments() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE passenger uuid:=own_rider();
 BEGIN
 IF passenger IS NULL THEN RAISE insufficient_privilege; END IF;
 RETURN coalesce((SELECT jsonb_agg(ferry_assignment_json(f) ORDER BY lower(f.effective),f.kind,f.id)
 FROM ferry_assignments f JOIN company_ferry_memberships m ON m.id=f.membership_id JOIN companies c ON c.id=m.company_id
 WHERE m.rider_id=passenger AND c.retired_at IS NULL AND roster_membership_current_or_future(m)
 AND f.cancelled_at IS NULL AND f.effective && daterange(local_service_date(),NULL,'[)')),'[]'::jsonb);
 END $$;
GRANT EXECUTE ON FUNCTION company_assignment_records(uuid,date),company_assignment_member(uuid,uuid),company_assignment_detail(uuid,uuid),
 company_assignment_history(uuid,uuid),company_assignment_options(uuid,service_kind,uuid),company_assignment_departures(uuid,uuid,uuid,uuid,date),
 own_ferry_assignments() TO ev_ferry_runtime;
