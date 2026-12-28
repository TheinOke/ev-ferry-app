BEGIN;
SET LOCAL search_path=ev_ferry,pg_catalog;
\ir fixtures/service.sql
\ir fixtures/bookable.sql
SELECT provision_staff_account('Booking Restriction Support','+12025550870','rider_support') AS support \gset
SELECT publish_departure(:'run');
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'passenger1',true);
SELECT request_booking(:'run',:'a',:'b') AS booking \gset
SELECT start_wallet_top_up(1000,:'booking') AS topup \gset
SELECT set_config('ev_ferry.account_id',:'support',true);
SELECT restrict_regular_rider(:'rider1',NULL,'Restriction after valid hold')->>'bookingAccess'='restricted' AS active \gset
\if :active
\else
 DO $$BEGIN RAISE EXCEPTION 'New restriction response is stale'; END$$;
\endif
SELECT restrict_regular_rider(:'rider2',clock_timestamp()+interval '500 milliseconds','Temporary restriction');
SELECT pg_sleep(0.6);
SELECT customer_service_rider(:'rider2')->>'bookingAccess'='allowed' AS expired \gset
\if :expired
\else
 DO $$BEGIN RAISE EXCEPTION 'Temporary restriction did not expire'; END$$;
\endif
SET LOCAL ROLE ev_ferry_payment_worker;
SELECT record_successful_top_up(:'topup','valid-restriction-hold','valid-restriction-hold',1000);
RESET ROLE;
DO $$BEGIN
 IF NOT EXISTS(SELECT FROM bookings WHERE status='confirmed') OR NOT EXISTS(SELECT FROM rider_wallets WHERE balance=500) THEN
   RAISE EXCEPTION 'Valid pre-restriction hold did not settle'; END IF;
END$$;
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'driver_account',true);
SELECT confirm_run_stop(:'run',:'a');
SELECT board_rider(:'run',:'a',:'rider1',:'booking','30000000-0000-4000-8000-000000000001') AS ride \gset
SELECT confirm_run_stop(:'run',:'a',true);
SELECT confirm_run_stop(:'run',:'b');
SELECT rider_exit(:'ride',:'b','30000000-0000-4000-8000-000000000002');
RESET ROLE;
DO $$BEGIN
 IF NOT EXISTS(SELECT FROM rides WHERE dropped_off_at IS NOT NULL) THEN RAISE EXCEPTION 'Restricted confirmed rider could not board and exit'; END IF;
END$$;
ROLLBACK;
