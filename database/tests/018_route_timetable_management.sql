BEGIN;
SET LOCAL search_path=ev_ferry,pg_catalog;
\ir fixtures/service.sql
\ir fixtures/bookable.sql
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'dispatcher', true);
SELECT create_managed_route(:'line','morning','Managed Route',NULL,ARRAY[:'stop_a',:'stop_b']::uuid[]) AS route \gset
SELECT version_id AS version1 FROM route_version_records(NULL) WHERE route_id=:'route' AND latest \gset
SELECT save_weekly_timetable(NULL,jsonb_build_object('routeId',:'route','busId',:'bus','driverId',:'driver',
  'weekdays',ARRAY[1,2,3,4,5], 'stopTimes',
  (SELECT jsonb_agg(jsonb_build_object('routeStopId',s->>'id','scheduledTime',CASE s->>'position' WHEN '1' THEN '07:00' ELSE '07:30' END))
    FROM route_version_records(NULL) CROSS JOIN LATERAL jsonb_array_elements(stops) s WHERE route_id=:'route' AND latest))) AS timetable \gset
SELECT generate_weekly_departures(:'timetable','2026-12-21','2026-12-23');
DO $$
DECLARE r record;
BEGIN
  SELECT * INTO STRICT r FROM weekly_timetable_records(NULL) WHERE route_name='Managed Route';
  IF r.route_version<>1 OR r.needs_review OR NOT r.retirement_locked THEN RAISE EXCEPTION 'Initial schedule incorrect'; END IF;
  IF (SELECT count(*) FROM managed_departure_records(NULL) WHERE timetable_id=r.id)<>3 THEN RAISE EXCEPTION 'Expected three generated dates'; END IF;
  BEGIN
    PERFORM retire_weekly_timetable(r.id);
    RAISE EXCEPTION 'Active timetable retired';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    PERFORM save_weekly_timetable(NULL,jsonb_build_object('routeId',r.route_id,'busId',r.bus_id,'driverId',r.driver_id,
      'weekdays',r.weekdays,'stopTimes',r.stop_times));
    RAISE EXCEPTION 'Overlapping weekly timetable was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END
$$;
SELECT update_managed_route(:'route',jsonb_build_object('stops',jsonb_build_array(
  jsonb_build_object('stopId',:'stop_a','position',1),jsonb_build_object('stopId',:'stop_c','position',2))));
SELECT version_id AS version2 FROM route_version_records(NULL) WHERE route_id=:'route' AND latest \gset
DO $$
DECLARE r record; current_version uuid;
BEGIN
  SELECT * INTO STRICT r FROM weekly_timetable_records(NULL) WHERE route_name='Managed Route';
  SELECT version_id INTO current_version FROM route_version_records(NULL) WHERE route_id=r.route_id AND latest;
  IF NOT r.needs_review THEN RAISE EXCEPTION 'Changed route was not flagged for review'; END IF;
  BEGIN
    PERFORM save_weekly_timetable(r.id,jsonb_build_object('routeVersionId',current_version));
    RAISE EXCEPTION 'Timetable switched without reviewed times';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END
$$;
SELECT save_weekly_timetable(:'timetable',jsonb_build_object('routeVersionId',:'version2','stopTimes',
  (SELECT jsonb_agg(jsonb_build_object('routeStopId',s->>'id','scheduledTime',CASE s->>'position' WHEN '1' THEN '08:00' ELSE '08:30' END))
   FROM route_version_records(NULL) CROSS JOIN LATERAL jsonb_array_elements(stops) s WHERE route_id=:'route' AND latest)));
SELECT create_one_off_departure(:'pattern','2026-12-24',:'bus',:'driver',
  ARRAY['2026-12-24 08:00+06:30','2026-12-24 08:15+06:30','2026-12-24 08:30+06:30']::timestamptz[]) AS conflict_run \gset
DO $$
DECLARE timetable uuid; results jsonb;
BEGIN
  SELECT id INTO timetable FROM weekly_timetable_records(NULL) WHERE route_name='Managed Route';
  results:=generate_weekly_departures(timetable,'2026-12-22','2026-12-25');
  IF (SELECT count(*) FROM jsonb_array_elements(results) r WHERE r->>'status'='existing')<>2
    OR (SELECT count(*) FROM jsonb_array_elements(results) r WHERE r->>'status'='generated')<>1
    OR NOT EXISTS (SELECT FROM jsonb_array_elements(results) r WHERE r->>'status'='skipped' AND r->>'date'='2026-12-24'
      AND r->>'reason'='Bus or driver has a conflicting departure') THEN
    RAISE EXCEPTION 'Partial generation conflict handling failed: %', results;
  END IF;
END
$$;
SELECT cancel_departure(:'conflict_run');
SELECT generate_weekly_departures(:'timetable','2026-12-24','2026-12-25');
DO $$
DECLARE r record;
BEGIN
  SELECT * INTO STRICT r FROM weekly_timetable_records(NULL) WHERE route_name='Managed Route';
  IF r.route_version<>2 OR r.needs_review THEN RAISE EXCEPTION 'Reviewed version not active'; END IF;
  IF (SELECT count(*) FROM managed_departure_records(NULL) WHERE timetable_id=r.id AND route_version=1)<>3
    OR (SELECT count(*) FROM managed_departure_records(NULL) WHERE timetable_id=r.id AND route_version=2)<>2 THEN
    RAISE EXCEPTION 'Route versions or generation idempotency failed';
  END IF;
  BEGIN
    PERFORM retire_managed_route(r.route_id);
    RAISE EXCEPTION 'Active route retired';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END
$$;
SELECT cancel_departure(id) FROM managed_departure_records(NULL) WHERE timetable_id=:'timetable';
SELECT retire_weekly_timetable(:'timetable');
SELECT retire_managed_route(:'route');
ROLLBACK;
