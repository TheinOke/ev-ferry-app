BEGIN;
SET LOCAL search_path = ev_ferry, pg_catalog;
\ir fixtures/service.sql
\ir fixtures/bookable.sql

SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'dispatcher', true);
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM driver_management_records() WHERE full_name = 'Test Driver'
      AND retirement_locked AND NOT running_assignment_locked AND phone_change_allowed) THEN
    RAISE EXCEPTION 'Draft assignment dashboard permissions are incorrect';
  END IF;
END
$$;
RESET ROLE;
UPDATE departures SET status = 'running' WHERE id = :'run';
INSERT INTO account_roles (account_id, role) VALUES (:'driver_account', 'root_admin');
SET LOCAL ROLE ev_ferry_api;
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM driver_management_records() WHERE full_name = 'Test Driver'
      AND retirement_locked AND running_assignment_locked AND NOT phone_change_allowed) THEN
    RAISE EXCEPTION 'Running assignment or mixed-role phone restriction missing';
  END IF;
END
$$;
SELECT set_config('ev_ferry.account_id', :'driver_account', true);
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM driver_management_records() WHERE full_name = 'Test Driver' AND phone_change_allowed) THEN
    RAISE EXCEPTION 'Root phone-change permission missing';
  END IF;
END
$$;
SELECT set_config('ev_ferry.account_id', :'passenger1', true);
DO $$
BEGIN
  BEGIN
    PERFORM driver_management_records();
    RAISE EXCEPTION 'Rider was granted management information';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$$;
ROLLBACK;
