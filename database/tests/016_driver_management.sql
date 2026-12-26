BEGIN;
SET LOCAL search_path = ev_ferry, pg_catalog;
\ir fixtures/service.sql
\ir fixtures/bookable.sql

SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'dispatcher', true);
SELECT register_driver('New Driver', '+12025550180', 'LIC-123', '2020-01-01', true) AS replacement \gset
DO $$
DECLARE driver uuid; account uuid; claims jsonb; code bytea := decode(repeat('ab', 32), 'hex');
BEGIN
  SELECT id, account_id INTO STRICT driver, account FROM driver_records() WHERE full_name = 'New Driver';
  IF NOT EXISTS (SELECT FROM driver_records() WHERE id = driver AND license_number = 'LIC-123'
      AND license_expiry_date = '2020-01-01' AND available AND NOT retirement_locked) THEN
    RAISE EXCEPTION 'New driver details were not stored';
  END IF;
  BEGIN
    PERFORM register_driver('Duplicate', '+12025550180', NULL, NULL, true);
    RAISE EXCEPTION 'Duplicate phone was accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  PERFORM update_driver(driver, '{"fullName":"Renamed Driver","licenseNumber":null}'::jsonb);
  IF NOT EXISTS (SELECT FROM driver_records() WHERE id = driver AND full_name = 'Renamed Driver' AND license_number IS NULL) THEN
    RAISE EXCEPTION 'Driver update failed';
  END IF;
  PERFORM issue_sign_in_challenge('+12025550180', code);
  claims := verify_sign_in_challenge('+12025550180', code);
  IF claims IS NULL OR claims->'roles' <> '["driver"]'::jsonb OR claims->>'sessionVersion' <> '0' THEN
    RAISE EXCEPTION 'Driver sign-in did not return driver access';
  END IF;
  PERFORM issue_sign_in_challenge('+12025550180', code);
  PERFORM change_driver_phone(driver, '+12025550181');
  IF account_access(account)->>'sessionVersion' <> '1'
     OR issue_sign_in_challenge('+12025550180', code) <> 'ineligible'
     OR verify_sign_in_challenge('+12025550180', code) IS NOT NULL THEN
    RAISE EXCEPTION 'Phone change did not invalidate the prior authentication';
  END IF;
  PERFORM issue_sign_in_challenge('+12025550181', code);
  claims := verify_sign_in_challenge('+12025550181', code);
  IF claims IS NULL OR claims->>'sub' <> account::text OR claims->>'sessionVersion' <> '1' THEN
    RAISE EXCEPTION 'Driver cannot sign in using new phone';
  END IF;
END
$$;

SELECT update_driver(:'driver', '{"available":false}'::jsonb);
RESET ROLE;
DO $$
BEGIN
  BEGIN
    INSERT INTO weekly_departures (route_pattern_id, default_bus_id, default_driver_id, weekdays)
    SELECT route_pattern_id, default_bus_id, default_driver_id, weekdays FROM weekly_departures;
    RAISE EXCEPTION 'Unavailable driver received weekly assignment';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'New assignments require an available, active driver' THEN RAISE; END IF;
  END;
END
$$;
SET LOCAL ROLE ev_ferry_api;
SELECT update_driver(:'driver', '{"available":true}'::jsonb);
RESET ROLE;
UPDATE departures SET status = 'running' WHERE id = :'run';

SET LOCAL ROLE ev_ferry_api;
DO $$
DECLARE driver uuid := (SELECT id FROM driver_records() WHERE full_name = 'Test Driver');
BEGIN
  BEGIN
    PERFORM update_driver(driver, '{"available":false}'::jsonb);
    RAISE EXCEPTION 'Running driver made unavailable';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'Replace the driver on running departures before changing availability' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM change_driver_phone(driver, '+12025550182');
    RAISE EXCEPTION 'Running driver phone changed';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'Replace the driver on running departures before changing phone number' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM retire_service_record('drivers', driver);
    RAISE EXCEPTION 'Running driver retired';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Reassign active departures before retiring this resource' THEN RAISE; END IF;
  END;
END
$$;
SELECT replace_departure_assignment(:'run', :'bus', :'replacement');
DO $$
BEGIN
  BEGIN
    PERFORM retire_service_record('drivers', (SELECT id FROM driver_records() WHERE full_name = 'Test Driver'));
    RAISE EXCEPTION 'Weekly default driver retired';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'Reassign active departures and weekly timetables before retiring this driver' THEN RAISE; END IF;
  END;
END
$$;
RESET ROLE;
UPDATE weekly_departures SET default_driver_id = :'replacement' WHERE id = :'weekly';
SET LOCAL ROLE ev_ferry_api;
SELECT retire_service_record('drivers', :'driver');
SELECT set_config('ev_ferry.account_id', :'passenger1', true);
DO $$
BEGIN
  BEGIN
    PERFORM driver_records();
    RAISE EXCEPTION 'Rider was allowed to read driver management records';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$$;
ROLLBACK;
