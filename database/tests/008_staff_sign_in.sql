BEGIN;
SET LOCAL search_path = ev_ferry, pg_catalog;
\ir fixtures/service.sql
\ir fixtures/bookable.sql

INSERT INTO companies (code, name) VALUES ('staff-a', 'Staff Company A') RETURNING id AS company_a \gset
INSERT INTO companies (code, name) VALUES ('staff-b', 'Staff Company B') RETURNING id AS company_b \gset
SELECT provision_staff_account('Root', '+12025550110', 'root_admin') AS root_id \gset
SELECT provision_staff_account('Dispatch', '+12025550111', 'dispatcher') AS dispatch_id \gset
SELECT provision_staff_account('HR', '+12025550112', 'company_hr', :'company_a') AS hr_id \gset
SELECT provision_staff_account('HR', '+12025550112', 'company_hr', :'company_a') = :'hr_id' AS same_account \gset
\if :same_account
\else
  DO $$BEGIN RAISE EXCEPTION 'Staff provisioning was not idempotent'; END$$;
\endif

INSERT INTO company_ferry_memberships (company_id, registered_phone, effective)
VALUES (:'company_a', '+12025550113', daterange(local_service_date(), NULL)) RETURNING id AS pending \gset
INSERT INTO company_ferry_memberships (company_id, registered_phone, effective)
VALUES (:'company_b', '+12025550114', daterange(local_service_date(), NULL)) RETURNING id AS foreign_pending \gset
INSERT INTO accounts (display_name, phone) VALUES ('No active role', '+12025550115');

INSERT INTO company_ferry_memberships (company_id, rider_id, registered_phone, effective, linked_at, off_peak_approved)
VALUES (:'company_a', :'rider1', '+12025550116', daterange('2020-01-01', NULL), now(), true);

SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', '', true);
DO $$
BEGIN
  IF NOT can_request_sign_in('+12025550110') OR NOT can_request_sign_in('+12025550111')
     OR NOT can_request_sign_in('+12025550112') OR NOT can_request_sign_in('+12025550113')
     OR can_request_sign_in('+12025550115') OR can_request_sign_in('+12025550199') THEN
    RAISE EXCEPTION 'Sign-in eligibility is incorrect';
  END IF;
  IF EXISTS (SELECT FROM accounts)
     OR has_function_privilege('provision_staff_account(text,phone_e164,text,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Sign-in grants expose accounts or staff provisioning';
  END IF;
END
$$;

SELECT set_config('ev_ferry.account_id', :'dispatch_id', true);
INSERT INTO buses (fleet_number, seat_capacity) VALUES ('staff-test', 4) RETURNING id AS new_bus \gset
UPDATE buses SET seat_capacity = 5 WHERE id = :'new_bus';
SELECT retire_service_record('buses', :'new_bus') AS retired \gset
\if :retired
\else
  DO $$BEGIN RAISE EXCEPTION 'Dispatcher could not retire a bus'; END$$;
\endif
SELECT publish_departure(:'run');

SELECT set_config('ev_ferry.account_id', :'passenger1', true);
SELECT request_booking(:'run', :'a', :'b', true) AS company_booking \gset
SELECT set_config('ev_ferry.account_id', :'passenger2', true);
SELECT request_booking(:'run', :'b', :'c') AS private_booking \gset
RESET ROLE;
UPDATE bookings SET status = 'confirmed' WHERE id IN (:'company_booking', :'private_booking');

SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'driver_account', true);
SELECT confirm_run_stop(:'run', :'a');
SELECT board_rider(:'run', :'a', :'rider1', :'company_booking', gen_random_uuid()) AS company_ride \gset
SELECT confirm_run_stop(:'run', :'a', true);
SELECT confirm_run_stop(:'run', :'b');
SELECT rider_exit(:'company_ride', :'b', gen_random_uuid());
SELECT board_rider(:'run', :'b', :'rider2', :'private_booking', gen_random_uuid());

SELECT set_config('ev_ferry.account_id', :'hr_id', true);
SELECT count(*) = 1 AS report_ok FROM company_ride_history(:'company_a', 'today')
WHERE pickup_stop = 'A' AND dropoff_stop = 'B' AND dropped_off_at IS NOT NULL \gset
\if :report_ok
\else
  DO $$BEGIN RAISE EXCEPTION 'Company-covered ride missing from HR report'; END$$;
\endif
SELECT count(*) = 1 AS report_ok FROM company_ride_history(:'company_a', 'month') \gset
\if :report_ok
\else
  DO $$BEGIN RAISE EXCEPTION 'HR report should contain only the company-covered ride'; END$$;
\endif
SELECT cancel_ferry_membership(:'pending') AND NOT cancel_ferry_membership(:'foreign_pending') AS scoped \gset
\if :scoped
\else
  DO $$BEGIN RAISE EXCEPTION 'Roster cancellation scope is incorrect'; END$$;
\endif
DO $$
BEGIN
  IF can_request_sign_in('+12025550113') THEN RAISE EXCEPTION 'Cancelled registration is eligible'; END IF;
  BEGIN
    INSERT INTO lines (code, name) VALUES ('forbidden', 'Forbidden');
    RAISE EXCEPTION 'HR was allowed to create a line';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM company_ride_history(gen_random_uuid(), 'week');
    RAISE EXCEPTION 'HR was allowed to read another company report';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$$;

SELECT set_config('ev_ferry.account_id', :'root_id', true);
INSERT INTO lines (code, name) VALUES ('staff-root', 'Root Line');
SELECT count(*) = 1 AS report_ok FROM company_ride_history(:'company_a', 'week') \gset
\if :report_ok
\else
  DO $$BEGIN RAISE EXCEPTION 'Root could not read the company history'; END$$;
\endif
ROLLBACK;
