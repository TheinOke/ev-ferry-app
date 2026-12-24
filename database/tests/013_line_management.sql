BEGIN;
SET LOCAL search_path = ev_ferry, pg_catalog;
SELECT provision_staff_account('Line Test Dispatcher', '+12025550124', 'dispatcher') AS operator \gset

SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'operator', true);
INSERT INTO lines (code, name, description) VALUES ('line-013', 'Line Test', 'Initial description') RETURNING id AS line \gset
UPDATE lines SET description = NULL WHERE id = :'line';
INSERT INTO service_windows (line_id, kind, starts_at, ends_at)
VALUES (:'line', 'morning', '07:00', '09:00') RETURNING id AS service_window \gset
INSERT INTO route_patterns (service_window_id, version) VALUES (:'service_window', 1) RETURNING id AS pattern \gset

DO $$
BEGIN
  BEGIN
    INSERT INTO lines (code, name) VALUES ('LINE-013', 'Duplicate');
    RAISE EXCEPTION 'Duplicate active line code accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    PERFORM retire_service_record('lines', (SELECT id FROM lines WHERE code = 'line-013'));
    RAISE EXCEPTION 'Line with an active route was retired';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'Retire the active routes before retiring this line' THEN RAISE; END IF;
  END;
END
$$;

SELECT retire_service_record('route_patterns', :'pattern');
SELECT retire_service_record('lines', :'line');
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM lines WHERE code = 'line-013' AND retired_at IS NOT NULL AND description IS NULL) THEN
    RAISE EXCEPTION 'Retired line or its updated description was lost';
  END IF;
  BEGIN
    INSERT INTO route_patterns (service_window_id, version)
    SELECT w.id, 2 FROM service_windows w JOIN lines l ON l.id = w.line_id WHERE l.code = 'line-013';
    RAISE EXCEPTION 'New route was created for a retired line';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'An active route requires an active line' THEN RAISE; END IF;
  END;
END
$$;
INSERT INTO lines (code, name) VALUES ('LINE-013', 'New active line');
ROLLBACK;
