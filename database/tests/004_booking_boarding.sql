BEGIN;
SET LOCAL search_path = ev_ferry, pg_catalog;
\ir fixtures/service.sql
\ir fixtures/bookable.sql

SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'dispatcher', true);
SELECT publish_departure(:'run');
SELECT set_config('ev_ferry.account_id', :'passenger1', true);
SELECT request_booking(:'run', :'a', :'b') AS booking1 \gset
SELECT set_config('ev_ferry.account_id', :'passenger2', true);
SELECT request_booking(:'run', :'b', :'c') AS booking2 \gset
RESET ROLE;
UPDATE bookings SET status = 'confirmed' WHERE id IN (:'booking1', :'booking2');
UPDATE departure_seat_allocations SET seat_limit = 1 WHERE departure_id = :'run';
SELECT NOT has_segment_capacity(
  (SELECT id FROM departure_seat_allocations WHERE departure_id = :'run'), 1, 3) AS full \gset
\if :full
\else
  DO $$BEGIN RAISE EXCEPTION 'Overlap consumed more than the seat limit'; END$$;
\endif

SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'driver_account', true);
SELECT confirm_run_stop(:'run', :'a');
SELECT confirm_run_stop(:'run', :'a', true);
SELECT confirm_run_stop(:'run', :'b');
SELECT board_rider(:'run', :'b', :'rider2', :'booking2', '20000000-0000-0000-0000-000000000001') AS ride \gset
SELECT board_rider(:'run', :'b', :'rider2', :'booking2', '20000000-0000-0000-0000-000000000001');
SELECT confirm_run_stop(:'run', :'b', true);
SELECT confirm_run_stop(:'run', :'c');
SELECT rider_exit(:'ride', :'c', '20000000-0000-0000-0000-000000000002');
RESET ROLE;

DO $$
BEGIN
  IF (SELECT count(*) FROM bookings WHERE status = 'no_show') <> 1
     OR (SELECT count(*) FROM ride_events) <> 2
     OR (SELECT count(*) FROM rides WHERE dropped_off_at IS NOT NULL) <> 1 THEN
    RAISE EXCEPTION 'No-show or scan handling failed';
  END IF;
END
$$;
ROLLBACK;
