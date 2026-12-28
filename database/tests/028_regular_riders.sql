BEGIN;
SET LOCAL search_path=ev_ferry,pg_catalog;
\ir fixtures/service.sql
\ir fixtures/bookable.sql
SELECT provision_staff_account('Rider Test Root','+12025550861','root_admin') AS root \gset
SELECT provision_staff_account('Rider Test Support','+12025550862','rider_support') AS support \gset
INSERT INTO companies(code,name) VALUES('rider-test','Rider Test Company') RETURNING id AS company \gset
SELECT provision_staff_account('Rider Test HR','+12025550863','company_hr',:'company') AS hr \gset
UPDATE accounts SET phone='+12025550864',phone_verified_at=now() WHERE id=:'passenger1';
UPDATE accounts SET phone='+12025550865',phone_verified_at=now() WHERE id=:'passenger2';
SELECT publish_departure(:'run');
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'passenger1',true);
SELECT request_booking(:'run',:'a',:'b') AS booking \gset
SELECT start_wallet_top_up(1000,:'booking') AS topup \gset
SELECT set_config('ev_ferry.account_id',:'support',true);
SELECT restrict_regular_rider(:'rider1',NULL,'Test restriction');
SELECT customer_service_rider(:'rider1')->'activeRestriction'->>'id' AS restriction \gset
DO $$BEGIN
  IF NOT EXISTS(SELECT FROM customer_service_rider_records() WHERE profile->>'bookingAccess'='restricted') THEN
    RAISE EXCEPTION 'Restricted rider not in directory'; END IF;
  IF has_table_privilege(current_user,'ev_ferry.rider_identity_challenges','SELECT') OR
     has_table_privilege(current_user,'ev_ferry.rider_restrictions','INSERT') THEN
    RAISE EXCEPTION 'Runtime can directly read OTP or insert restrictions'; END IF;
END$$;
SELECT set_config('ev_ferry.account_id',:'passenger1',true);
DO $$DECLARE b bookings;
BEGIN
 SELECT * INTO b FROM bookings WHERE rider_id=own_rider();
 BEGIN
   PERFORM request_booking(b.departure_id,b.pickup_departure_stop_id,b.dropoff_departure_stop_id);
   RAISE EXCEPTION 'Restricted rider booked';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF my_rider_record()->>'bookingAccess'<>'restricted' THEN RAISE EXCEPTION 'Rider self access wrong'; END IF;
END$$;
SELECT set_config('ev_ferry.account_id',:'hr',true);
DO $$DECLARE company uuid;
BEGIN
 SELECT id INTO company FROM companies WHERE code='rider-test';
 BEGIN
   PERFORM register_ferry_member(company,'+12025550864',daterange(local_service_date(),NULL));
   RAISE EXCEPTION 'Restricted rider enrolled';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
   PERFORM customer_service_rider_records();
   RAISE EXCEPTION 'HR accessed customer service';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;
RESET ROLE;
UPDATE bookings SET hold_expires_at=clock_timestamp()-interval '1 second' WHERE id=:'booking';
SET LOCAL ROLE ev_ferry_payment_worker;
SELECT record_successful_top_up(:'topup','restricted-test-event','restricted-test-reference',1000);
RESET ROLE;
DO $$BEGIN
 IF NOT EXISTS(SELECT FROM bookings WHERE status='expired') OR NOT EXISTS(SELECT FROM rider_wallets WHERE balance=1000) THEN
  RAISE EXCEPTION 'Expired restricted hold consumed credit'; END IF;
END$$;
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'support',true);
SELECT lift_regular_rider_restriction(:'rider1',:'restriction','Resolved');
SELECT set_config('ev_ferry.account_id',:'hr',true);
SELECT register_ferry_member(:'company','+12025550864',daterange(local_service_date(),NULL)) AS member \gset
SELECT set_config('ev_ferry.account_id',:'support',true);
DO $$BEGIN
 IF EXISTS(SELECT FROM customer_service_rider_records() WHERE profile->>'phone'='+12025550864') THEN
  RAISE EXCEPTION 'Pending employee visible'; END IF;
END$$;
SELECT set_config('ev_ferry.account_id',:'hr',true);
SELECT cancel_ferry_membership(:'member');
SELECT set_config('ev_ferry.account_id',:'support',true);
SELECT update_regular_rider(:'rider1','Updated Rider');
SELECT gen_random_uuid() AS registration \gset
SELECT issue_rider_identity_challenge(:'registration','register_rider','+12025550866','OTP Rider',NULL,decode(repeat('ab',32),'hex'));
SELECT set_config('ev_ferry.account_id','',true);
SELECT verify_rider_identity_challenge(:'registration','register_rider',decode(repeat('aa',32),'hex')) IS NULL AS wrong_code \gset
\if :wrong_code
\else
 DO $$BEGIN RAISE EXCEPTION 'Wrong OTP accepted'; END$$;
\endif
SELECT verify_rider_identity_challenge(:'registration','register_rider',decode(repeat('ab',32),'hex'))->>'riderId' AS registered \gset
SELECT verify_rider_identity_challenge(:'registration','register_rider',decode(repeat('ab',32),'hex')) IS NULL AS replay_rejected \gset
\if :replay_rejected
\else
 DO $$BEGIN RAISE EXCEPTION 'OTP replay accepted'; END$$;
\endif
SELECT set_config('ev_ferry.account_id',:'support',true);
SELECT gen_random_uuid() AS change \gset
SELECT issue_rider_identity_challenge(:'change','change_rider_phone','+12025550867',NULL,:'registered',decode(repeat('cd',32),'hex'));
SELECT set_config('ev_ferry.account_id','',true);
SELECT verify_rider_identity_challenge(:'change','change_rider_phone',decode(repeat('cd',32),'hex'));
SELECT set_config('ev_ferry.account_id',:'support',true);
SELECT customer_service_rider(:'registered')->>'phone'='+12025550867' AS phone_changed \gset
\if :phone_changed
\else
 DO $$BEGIN RAISE EXCEPTION 'Phone verification failed'; END$$;
\endif
RESET ROLE;
DO $$BEGIN
 IF NOT EXISTS(SELECT FROM rider_identity_events WHERE event_type='phone_changed') OR
    NOT EXISTS(SELECT FROM admin_audit_events WHERE resource='rider_restrictions' AND operation='UPDATE') THEN
  RAISE EXCEPTION 'Identity/restriction audit missing'; END IF;
END$$;
ROLLBACK;
