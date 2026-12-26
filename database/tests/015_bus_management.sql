BEGIN;
SET LOCAL search_path = ev_ferry, pg_catalog;
\ir fixtures/service.sql
\ir fixtures/bookable.sql

SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'dispatcher', true);
INSERT INTO buses (fleet_number, seat_capacity, registration_number, model)
VALUES ('test-replacement-bus', 5, 'TEST-1234', 'Test model') RETURNING id AS replacement \gset
UPDATE buses SET available = false WHERE id = :'bus';
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM buses WHERE fleet_number = 'test-bus' AND NOT available AND bus_capacity_locked(id))
     OR NOT EXISTS (SELECT FROM buses WHERE fleet_number = 'test-replacement-bus' AND available AND registration_number = 'TEST-1234') THEN
    RAISE EXCEPTION 'Availability or capacity lock is incorrect';
  END IF;
  BEGIN
    UPDATE buses SET seat_capacity = 4 WHERE fleet_number = 'test-bus';
    RAISE EXCEPTION 'Assigned bus capacity changed';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'Reassign active departures before changing this bus capacity' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM retire_service_record('buses', (SELECT id FROM buses WHERE fleet_number = 'test-bus'));
    RAISE EXCEPTION 'Bus with an active departure was retired';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Reassign active departures before retiring this resource' THEN RAISE; END IF;
  END;
END
$$;
RESET ROLE;

DO $$
BEGIN
  BEGIN
    INSERT INTO weekly_departures (route_pattern_id, default_bus_id, default_driver_id, weekdays)
    SELECT route_pattern_id, default_bus_id, default_driver_id, weekdays FROM weekly_departures;
    RAISE EXCEPTION 'Unavailable bus assigned to a new weekly timetable';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'New assignments require an available, active bus' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO departure_assignments (departure_id, bus_id, driver_id, operating_period)
    SELECT departure_id, bus_id, driver_id, operating_period FROM departure_assignments;
    RAISE EXCEPTION 'Unavailable bus assigned to a new departure';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'New assignments require an available, active bus' THEN RAISE; END IF;
  END;
END
$$;

SET LOCAL ROLE ev_ferry_api;
SELECT replace_departure_assignment(:'run', :'replacement', :'driver');
UPDATE buses SET seat_capacity = 4, registration_number = NULL, model = 'Updated model' WHERE id = :'bus';
UPDATE buses SET available = true WHERE id = :'bus';
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM buses WHERE fleet_number = 'test-bus' AND NOT bus_capacity_locked(id) AND available AND seat_capacity = 4) THEN
    RAISE EXCEPTION 'Reassigned bus did not unlock capacity';
  END IF;
  BEGIN
    PERFORM retire_service_record('buses', (SELECT id FROM buses WHERE fleet_number = 'test-bus'));
    RAISE EXCEPTION 'Bus serving an active weekly timetable was retired';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'Reassign active departures and weekly timetables before retiring this bus' THEN RAISE; END IF;
  END;
END
$$;
RESET ROLE;
UPDATE weekly_departures SET default_bus_id = :'replacement' WHERE id = :'weekly';
SET LOCAL ROLE ev_ferry_api;
SELECT retire_service_record('buses', :'bus');
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM buses b JOIN departure_assignments a ON a.bus_id = b.id
      WHERE b.fleet_number = 'test-bus' AND b.retired_at IS NOT NULL AND a.superseded_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Retirement lost bus assignment history';
  END IF;
  BEGIN
    INSERT INTO buses (fleet_number, seat_capacity) VALUES ('test-bus', 4);
    RAISE EXCEPTION 'Fleet number of a retired bus was reused';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
END
$$;
ROLLBACK;
