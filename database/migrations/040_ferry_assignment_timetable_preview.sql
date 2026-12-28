SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path=ev_ferry,pg_catalog;

-- A repeating timetable is useful to HR even before dispatch publishes a dated run.
CREATE FUNCTION company_assignment_planned_departures(company uuid,window_id uuid,pickup uuid,dropoff uuid,service_day date) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF NOT can_read_company(company) THEN RAISE insufficient_privilege; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('timetableId',w.id,'routeVersionId',p.id,'serviceDate',service_day,
 'pickupAt',(service_day::timestamp+a.scheduled_offset) AT TIME ZONE 'Asia/Yangon',
 'dropoffAt',(service_day::timestamp+b.scheduled_offset) AT TIME ZONE 'Asia/Yangon') ORDER BY a.scheduled_offset,w.id)
 FROM weekly_departures w JOIN route_patterns p ON p.id=w.route_pattern_id
 JOIN service_windows sw ON sw.id=p.service_window_id JOIN lines l ON l.id=sw.line_id
 JOIN LATERAL(SELECT rs.position,t.scheduled_offset FROM route_stops rs JOIN weekly_stop_times t ON t.route_stop_id=rs.id AND t.weekly_departure_id=w.id
   WHERE rs.route_pattern_id=p.id AND rs.stop_id=pickup AND EXISTS(SELECT FROM route_stops later JOIN weekly_stop_times lt ON lt.route_stop_id=later.id AND lt.weekly_departure_id=w.id
   WHERE later.route_pattern_id=p.id AND later.stop_id=dropoff AND later.position>rs.position)
   ORDER BY rs.position LIMIT 1) a ON true
 JOIN LATERAL(SELECT t.scheduled_offset FROM route_stops rs JOIN weekly_stop_times t ON t.route_stop_id=rs.id AND t.weekly_departure_id=w.id
   WHERE rs.route_pattern_id=p.id AND rs.stop_id=dropoff AND rs.position>a.position ORDER BY rs.position LIMIT 1) b ON true
 WHERE sw.id=window_id AND sw.kind IN ('morning','evening') AND sw.retired_at IS NULL AND l.retired_at IS NULL AND p.retired_at IS NULL
 AND w.retired_at IS NULL AND extract(isodow FROM service_day)::smallint=ANY(w.weekdays)
 AND NOT EXISTS(SELECT FROM departures d WHERE d.weekly_departure_id=w.id AND d.service_date=service_day AND d.status<>'draft')),'[]'::jsonb);
 END $$;
GRANT EXECUTE ON FUNCTION company_assignment_planned_departures(uuid,uuid,uuid,uuid,date) TO ev_ferry_runtime;
