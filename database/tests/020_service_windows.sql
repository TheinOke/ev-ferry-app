BEGIN;
SET LOCAL search_path=ev_ferry,pg_catalog;
\ir fixtures/service.sql
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'dispatcher',true);
SELECT create_managed_route(:'line','off_peak','Overnight test',NULL,ARRAY[:'stop_a',:'stop_b']::uuid[],time '18:00',time '01:00') AS route \gset
SELECT create_managed_route(:'line','evening','Overlapping service test',NULL,ARRAY[:'stop_b',:'stop_c']::uuid[],time '17:00',time '19:00') AS overlap_route \gset
SELECT version_id AS v1 FROM configured_route_version_records(NULL) WHERE route_id=:'route' AND latest \gset
SELECT save_configured_weekly_timetable(NULL,jsonb_build_object('routeId',:'route','busId',:'bus','driverId',:'driver',
  'weekdays',ARRAY[1,2,3,4,5,6,7],
  'stopTimes',(SELECT jsonb_agg(jsonb_build_object('routeStopId',s->>'id','scheduledTime',
      CASE s->>'position' WHEN '1' THEN '23:30' ELSE '24:15' END))
    FROM configured_route_version_records(NULL) CROSS JOIN LATERAL jsonb_array_elements(stops) s
    WHERE route_id=:'route' AND latest))) AS timetable \gset
SELECT generate_configured_weekly_departures(:'timetable','2026-12-21','2026-12-21');
DO $$
DECLARE current_record record; invalid_times jsonb;
BEGIN
  SELECT * INTO STRICT current_record FROM configured_weekly_timetable_records(NULL) WHERE route_name='Overnight test';
  IF current_record.window_starts_at<>'18:00:00' OR current_record.window_ends_at<>'01:00:00' THEN
    RAISE EXCEPTION 'Timetable service window missing';
  END IF;
  IF NOT EXISTS(SELECT FROM configured_departure_records(NULL) WHERE timetable_id=current_record.id
      AND scheduled_end_at='2026-12-22 00:15:00+06:30'::timestamptz AND window_ends_at='01:00:00') THEN
    RAISE EXCEPTION 'Overnight generation failed';
  END IF;
  invalid_times:=jsonb_set(current_record.stop_times,'{1,scheduledTime}','"25:01"'::jsonb);
  BEGIN
    PERFORM save_configured_weekly_timetable(current_record.id,jsonb_build_object('stopTimes',invalid_times));
    RAISE EXCEPTION 'Out-of-window stop time accepted';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'Scheduled stop times must fall within the route version service window' THEN RAISE; END IF;
  END;
END
$$;
SELECT update_managed_route(:'route','{"endsAt":"00:00"}'::jsonb);
SELECT version_id AS v2 FROM configured_route_version_records(NULL) WHERE route_id=:'route' AND latest \gset
DO $$
DECLARE current_record record;
BEGIN
  SELECT * INTO STRICT current_record FROM configured_weekly_timetable_records(NULL) WHERE route_name='Overnight test';
  IF NOT current_record.needs_review OR current_record.window_ends_at<>'01:00:00' THEN
    RAISE EXCEPTION 'Old timetable service window changed';
  END IF;
  IF NOT EXISTS(SELECT FROM configured_route_version_records(NULL) WHERE route_id=current_record.route_id AND latest AND window_ends_at='00:00:00') THEN
    RAISE EXCEPTION 'New service window version missing';
  END IF;
END
$$;
SELECT generate_configured_weekly_departures(:'timetable','2026-12-22','2026-12-22');
SELECT save_configured_weekly_timetable(:'timetable',jsonb_build_object('routeVersionId',:'v2','stopTimes',
  (SELECT jsonb_agg(jsonb_build_object('routeStopId',s->>'id','scheduledTime',
      CASE s->>'position' WHEN '1' THEN '23:00' ELSE '23:45' END))
   FROM configured_route_version_records(NULL) CROSS JOIN LATERAL jsonb_array_elements(stops) s
   WHERE route_id=:'route' AND latest)));
SELECT generate_configured_weekly_departures(:'timetable','2026-12-23','2026-12-23');
DO $$
DECLARE current_record record;
BEGIN
  SELECT * INTO STRICT current_record FROM configured_weekly_timetable_records(NULL) WHERE route_name='Overnight test';
  IF current_record.needs_review OR current_record.window_ends_at<>'00:00:00' THEN
    RAISE EXCEPTION 'Reviewed service window not applied';
  END IF;
  IF (SELECT count(*) FROM configured_departure_records(NULL) WHERE timetable_id=current_record.id AND route_version=1 AND window_ends_at='01:00:00')<>2
    OR (SELECT count(*) FROM configured_departure_records(NULL) WHERE timetable_id=current_record.id AND route_version=2 AND window_ends_at='00:00:00')<>1 THEN
    RAISE EXCEPTION 'Historical departure service windows were altered';
  END IF;
END
$$;
ROLLBACK;
