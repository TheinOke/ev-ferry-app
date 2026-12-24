BEGIN;
SET LOCAL search_path = ev_ferry, pg_catalog;
\ir fixtures/service.sql
\ir fixtures/bookable.sql
INSERT INTO stops (name, latitude, longitude) VALUES ('Detour', 17.1, 96.1) RETURNING id AS detour \gset
INSERT INTO buses (fleet_number, seat_capacity) VALUES ('replacement', 1) RETURNING id AS replacement_bus \gset

SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'dispatcher', true);
SELECT publish_departure(:'run');
SELECT add_detour_stop(:'run', :'detour', '2026-12-23 10:10+06:30') AS detour_visit \gset
SELECT set_config('ev_ferry.account_id', :'passenger1', true);
SELECT request_booking(:'run', :'a', :'c');
SELECT set_config('ev_ferry.account_id', :'passenger2', true);
SELECT request_booking(:'run', :'a', :'c');
SELECT set_config('ev_ferry.account_id', :'dispatcher', true);
SELECT set_config('ev_ferry.test_replacement_bus', :'replacement_bus', true);
DO $$
BEGIN
  BEGIN
    PERFORM replace_departure_assignment((SELECT id FROM departures), current_setting('ev_ferry.test_replacement_bus')::uuid,
      (SELECT id FROM drivers));
    RAISE EXCEPTION 'Swap stranded a reserved seat';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Resolve the replacement seat shortfall first' THEN RAISE; END IF;
  END;
END
$$;
RESET ROLE;
UPDATE bookings SET status = 'expired' WHERE status = 'held';
SET LOCAL ROLE ev_ferry_api;
SELECT replace_departure_assignment(:'run', :'replacement_bus', :'driver');
SELECT retire_service_record('route_patterns', :'pattern');
SELECT retire_service_record('lines', :'line');
RESET ROLE;
DO $$
BEGIN
  IF (SELECT position FROM departure_stops d JOIN stops s ON s.id = d.stop_id WHERE s.name = 'Detour') <> 2
     OR (SELECT count(*) FROM departure_assignments WHERE superseded_at IS NOT NULL) <> 1
     OR (SELECT count(*) FROM departure_assignments WHERE superseded_at IS NULL) <> 1
     OR (SELECT count(*) FROM departure_stops) <> 4 THEN
    RAISE EXCEPTION 'Detour insertion or replacement history failed';
  END IF;
  BEGIN
    PERFORM materialize_departure((SELECT id FROM weekly_departures), '2026-12-24');
    RAISE EXCEPTION 'Retired line produced a new dated departure';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Weekly departure is unavailable on that date' THEN RAISE; END IF;
  END;
END
$$;

-- Make planner checks large enough to exercise indexed date and stop lookups.
INSERT INTO departures (route_pattern_id, service_date, scheduled_start_at, scheduled_end_at)
SELECT :'pattern', at_time::date, at_time, at_time + interval '30 minutes'
FROM generate_series('2027-01-01 10:00+00'::timestamptz, '2027-04-01 10:00+00', interval '15 minutes') at_time;
INSERT INTO departure_stops (departure_id, route_pattern_id, stop_id, position, scheduled_at)
SELECT id, route_pattern_id, :'stop_a', 1, scheduled_start_at FROM departures WHERE weekly_departure_id IS NULL;
ANALYZE departures;
ANALYZE departure_stops;
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
SELECT id FROM departures WHERE route_pattern_id = :'pattern' AND scheduled_start_at >= '2027-03-01' ORDER BY scheduled_start_at LIMIT 20;
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
SELECT id FROM departure_stops WHERE stop_id = :'stop_a' AND scheduled_at >= '2027-03-01'
  AND skipped_at IS NULL ORDER BY scheduled_at LIMIT 20;
ROLLBACK;
