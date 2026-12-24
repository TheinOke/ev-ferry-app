BEGIN;
SET LOCAL search_path = ev_ferry, pg_catalog;
\ir fixtures/service.sql
\ir fixtures/bookable.sql

INSERT INTO stops (name, latitude, longitude) VALUES ('Detour-only stop', 16.85, 96.12) RETURNING id AS detour \gset
INSERT INTO departure_stops (departure_id, route_pattern_id, stop_id, position, scheduled_at)
VALUES (:'run', :'pattern', :'detour', 4, '2026-12-23 11:00+06:30');
INSERT INTO stops (name, latitude, longitude) VALUES ('Assignment pickup', 16.86, 96.13) RETURNING id AS pickup \gset
INSERT INTO stops (name, latitude, longitude) VALUES ('Assignment dropoff', 16.87, 96.14) RETURNING id AS dropoff \gset
INSERT INTO companies (code, name) VALUES ('stops-assignment-company', 'Stops Assignment') RETURNING id AS company \gset
INSERT INTO company_ferry_memberships (company_id, registered_phone, effective)
VALUES (:'company', '+12025550125', daterange(local_service_date(), NULL)) RETURNING id AS membership \gset
INSERT INTO service_windows (line_id, kind, starts_at, ends_at)
VALUES (:'line', 'morning', '07:00', '09:00') RETURNING id AS morning \gset
INSERT INTO ferry_assignments (membership_id, service_window_id, kind, pickup_stop_id, dropoff_stop_id, effective)
VALUES (:'membership', :'morning', 'morning', :'pickup', :'dropoff', daterange(local_service_date() + 1, NULL)) RETURNING id AS assignment \gset

SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'dispatcher', true);
INSERT INTO stops (name, latitude, longitude, address, landmark)
VALUES ('Unused stop', 16.8, 96.1, 'Address', 'Landmark') RETURNING id AS unused \gset
UPDATE stops SET latitude = 16.81, address = NULL WHERE id = :'unused';
INSERT INTO stops (name, latitude, longitude) VALUES ('Formerly referenced stop', 16.82, 96.15) RETURNING id AS formerly_used \gset
INSERT INTO route_patterns (service_window_id, version) VALUES (:'service_window', 2) RETURNING id AS draft_pattern \gset
INSERT INTO route_stops (route_pattern_id, stop_id, position) VALUES (:'draft_pattern', :'formerly_used', 1) RETURNING id AS draft_stop \gset
DELETE FROM route_stops WHERE id = :'draft_stop';

DO $$
DECLARE stop_record record;
BEGIN
  IF NOT EXISTS (SELECT FROM stops WHERE name = 'Unused stop' AND latitude = 16.81 AND NOT location_locked AND address IS NULL) THEN
    RAISE EXCEPTION 'Unused stop could not be edited';
  END IF;
  FOR stop_record IN SELECT id, name FROM stops WHERE name IN ('A', 'Detour-only stop', 'Assignment pickup', 'Formerly referenced stop') LOOP
    BEGIN
      UPDATE stops SET latitude = latitude + 0.01 WHERE id = stop_record.id;
      RAISE EXCEPTION 'Referenced stop % was moved', stop_record.name;
    EXCEPTION WHEN check_violation THEN
      IF SQLERRM <> 'This stop location is protected; create a new stop to relocate it' THEN RAISE; END IF;
    END;
    IF stop_record.name <> 'Formerly referenced stop' THEN
      BEGIN
        PERFORM retire_service_record('stops', stop_record.id);
        RAISE EXCEPTION 'Referenced stop % was retired', stop_record.name;
      EXCEPTION WHEN check_violation THEN
        IF SQLERRM <> 'Resolve active routes, rider assignments, and departures before retiring this stop' THEN RAISE; END IF;
      END;
    END IF;
  END LOOP;
END
$$;
UPDATE stops SET landmark = 'Corrected landmark' WHERE id = :'stop_a';
SELECT retire_service_record('stops', :'unused');
SELECT retire_service_record('stops', :'formerly_used');
RESET ROLE;

UPDATE departures SET status = 'cancelled' WHERE id = :'run';
UPDATE ferry_assignments SET cancelled_at = now() WHERE id = :'assignment';
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'dispatcher', true);
SELECT retire_service_record('route_patterns', :'pattern');
SELECT retire_service_record('stops', :'stop_a');
SELECT retire_service_record('stops', :'detour');
SELECT retire_service_record('stops', :'pickup');
RESET ROLE;

DO $$
BEGIN
  IF (SELECT count(*) FROM stops WHERE name IN ('A', 'Detour-only stop', 'Assignment pickup') AND retired_at IS NOT NULL AND location_locked) <> 3
     OR NOT EXISTS (SELECT FROM route_stops r JOIN stops s ON s.id = r.stop_id WHERE s.name = 'A')
     OR NOT EXISTS (SELECT FROM departure_stops d JOIN stops s ON s.id = d.stop_id WHERE s.name = 'Detour-only stop') THEN
    RAISE EXCEPTION 'Retirement did not preserve locked stop history';
  END IF;
  BEGIN
    UPDATE route_patterns SET retired_at = NULL WHERE retired_at IS NOT NULL;
    RAISE EXCEPTION 'Route containing a retired stop was reactivated';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END
$$;
ROLLBACK;
