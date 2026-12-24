BEGIN;
SET LOCAL search_path = ev_ferry, pg_catalog;
\ir fixtures/service.sql

SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'dispatcher', true);
SELECT materialize_departure(:'weekly', '2026-12-23') AS wednesday \gset
SELECT materialize_departure(:'weekly', '2026-12-24') AS thursday \gset
SELECT materialize_departure(:'weekly', '2026-12-23') = :'wednesday'::uuid AS idempotent \gset
\if :idempotent
\else
  DO $$BEGIN RAISE EXCEPTION 'Duplicate materialization'; END$$;
\endif
RESET ROLE;

UPDATE departure_stops SET skipped_at = now()
WHERE departure_id = :'wednesday' AND position = 2;
UPDATE departures SET status = 'cancelled' WHERE id = :'wednesday';

DO $$
BEGIN
  IF (SELECT count(*) FROM departure_stops WHERE skipped_at IS NOT NULL) <> 1
     OR (SELECT count(*) FROM departure_stops WHERE skipped_at IS NULL) <> 5
     OR (SELECT count(*) FROM departures WHERE status = 'cancelled') <> 1 THEN
    RAISE EXCEPTION 'Dated detour or cancellation modified the wrong run';
  END IF;
  BEGIN
    INSERT INTO departure_assignments (departure_id, bus_id, driver_id, operating_period)
    SELECT d.id, a.bus_id, a.driver_id, a.operating_period
    FROM departure_assignments a JOIN departures d ON d.status = 'cancelled'
    WHERE a.departure_id <> d.id;
    RAISE EXCEPTION 'Overlapping resource assignment was accepted';
  EXCEPTION WHEN exclusion_violation THEN NULL;
  END;
END
$$;
ROLLBACK;
