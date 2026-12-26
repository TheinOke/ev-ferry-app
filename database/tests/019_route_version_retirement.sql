BEGIN;
SET LOCAL search_path=ev_ferry,pg_catalog;
\ir fixtures/service.sql
\ir fixtures/bookable.sql
INSERT INTO companies(code,name) VALUES('route-company','Route Company') RETURNING id AS company \gset
INSERT INTO companies(code,name) VALUES('unrelated-route-company','Other Company') RETURNING id AS other_company \gset
SELECT provision_staff_account('Schedule HR','+12025550911','company_hr',:'company') AS hr \gset
INSERT INTO company_ferry_memberships(company_id,registered_phone,effective)
VALUES(:'company','+12025550912',daterange(local_service_date()+1,NULL)) RETURNING id AS membership \gset
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'dispatcher',true);
SELECT create_managed_route(:'line','morning','Company Route',NULL,ARRAY[:'stop_a',:'stop_b']::uuid[]) AS route \gset
SELECT version_id AS v1 FROM route_version_records(NULL) WHERE route_id=:'route' AND latest \gset
SELECT save_weekly_timetable(NULL,jsonb_build_object('routeId',:'route','busId',:'bus','driverId',:'driver',
  'weekdays',ARRAY[1,2,3,4,5,6,7], 'stopTimes',
  (SELECT jsonb_agg(jsonb_build_object('routeStopId',s->>'id','scheduledTime',CASE s->>'position' WHEN '1' THEN '07:00' ELSE '07:30' END))
   FROM route_version_records(NULL) CROSS JOIN LATERAL jsonb_array_elements(stops) s WHERE route_id=:'route' AND latest))) AS timetable \gset
SELECT generate_weekly_departures(:'timetable',local_service_date(),local_service_date()+1);
SELECT publish_departure(id,0) FROM managed_departure_records(NULL) WHERE timetable_id=:'timetable';
RESET ROLE;
INSERT INTO ferry_assignments(membership_id,service_window_id,kind,pickup_stop_id,dropoff_stop_id,effective)
VALUES(:'membership',:'route','morning',:'stop_a',:'stop_b',daterange(local_service_date()+1,NULL));
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'hr',true);
SELECT set_config('test.company',:'company',true);
SELECT set_config('test.other_company',:'other_company',true);
DO $$
DECLARE company uuid:=current_setting('test.company')::uuid; other uuid:=current_setting('test.other_company')::uuid;
BEGIN
  IF (SELECT count(*) FROM route_version_records(company) WHERE name='Company Route')<>1 OR
     (SELECT count(*) FROM managed_departure_records(company) WHERE route_name='Company Route')<>1 THEN
    RAISE EXCEPTION 'Company routes or departure date coverage incorrect';
  END IF;
  BEGIN
    PERFORM route_version_records(other);
    RAISE EXCEPTION 'Unassigned company routes exposed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM managed_departure_records(other);
    RAISE EXCEPTION 'Unassigned company departures exposed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$$;
SELECT set_config('ev_ferry.account_id',:'dispatcher',true);
SELECT update_managed_route(:'route',jsonb_build_object('name','Company Route revised'));
DO $$
DECLARE pattern uuid; route uuid;
BEGIN
  SELECT route_id,version_id INTO route,pattern FROM route_version_records(NULL) WHERE name='Company Route';
  BEGIN
    PERFORM retire_managed_route_version(route,pattern);
    RAISE EXCEPTION 'An old route version with active dependencies was retired';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END
$$;
SELECT cancel_departure(id) FROM managed_departure_records(NULL) WHERE timetable_id=:'timetable';
SELECT retire_weekly_timetable(:'timetable');
SELECT retire_managed_route_version(:'route',:'v1');
DO $$
BEGIN
  IF NOT EXISTS(SELECT FROM route_version_records(NULL) WHERE name='Company Route' AND retired_at IS NOT NULL)
     OR NOT EXISTS(SELECT FROM route_version_records(NULL) WHERE name='Company Route revised' AND retired_at IS NULL AND latest) THEN
    RAISE EXCEPTION 'Superseded retirement did not preserve latest version';
  END IF;
END
$$;
ROLLBACK;
