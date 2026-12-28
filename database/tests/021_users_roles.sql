BEGIN;
SET LOCAL search_path=ev_ferry,pg_catalog;
\ir fixtures/service.sql
\ir fixtures/bookable.sql
SELECT provision_staff_account('Users Test Root','+12025550910','root_admin') AS root \gset
INSERT INTO companies(code,name) VALUES('users-test-a','Users Test A') RETURNING id AS company_a \gset
INSERT INTO companies(code,name) VALUES('users-test-b','Users Test B') RETURNING id AS company_b \gset
UPDATE accounts SET phone='+12025550911' WHERE id=:'driver_account';
UPDATE accounts SET phone='+12025550912' WHERE id=:'passenger1';

SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'root',true);
SELECT create_managed_user('Multi Staff','+12025550913',ARRAY['dispatcher','company_hr'],ARRAY[:'company_a',:'company_b']::uuid[]) AS staff \gset
SELECT create_managed_user('Second Root','+12025550914',ARRAY['root_admin'],ARRAY[]::uuid[]) AS second_root \gset
DO $$
DECLARE u record; me uuid:=actor_id(); code bytea:=decode(repeat('ab',32),'hex'); claims jsonb; prior_version int;
BEGIN
 SELECT * INTO STRICT u FROM managed_user_records() WHERE full_name='Multi Staff';
 IF u.roles<>ARRAY['company_hr','dispatcher'] OR cardinality(u.company_ids)<>2 OR u.status<>'active' THEN
   RAISE EXCEPTION 'Multi-role grant or company choices failed';
 END IF;
 BEGIN
   PERFORM create_managed_user('Duplicate','+12025550913',ARRAY['dispatcher'],ARRAY[]::uuid[]);
   RAISE EXCEPTION 'Duplicate phone accepted';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 BEGIN
   PERFORM update_managed_user_status(me,'inactive');
   RAISE EXCEPTION 'Root self-deactivation accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   PERFORM update_managed_user_access(me,ARRAY['dispatcher'],ARRAY[]::uuid[]);
   RAISE EXCEPTION 'Root self-removal accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 PERFORM issue_sign_in_challenge('+12025550913',code);
 claims:=verify_sign_in_challenge('+12025550913',code);
 prior_version:=(claims->>'sessionVersion')::int;
 PERFORM issue_sign_in_challenge('+12025550913',code);
 PERFORM update_managed_user_access(u.id,ARRAY['dispatcher','company_hr'],ARRAY[u.company_ids[1]]);
 IF (account_access(u.id)->>'sessionVersion')::int<=prior_version
    OR verify_sign_in_challenge('+12025550913',code) IS NOT NULL
    OR jsonb_array_length(account_access(u.id)->'companyAccess'->'companyIds')<>1 THEN
   RAISE EXCEPTION 'Permission change did not revoke sessions and OTPs';
 END IF;
 prior_version:=(account_access(u.id)->>'sessionVersion')::int;
 PERFORM update_managed_user_access(u.id,ARRAY['dispatcher','company_hr'],ARRAY[u.company_ids[1]]);
 IF (account_access(u.id)->>'sessionVersion')::int<>prior_version THEN RAISE EXCEPTION 'Unchanged permissions revoked sessions'; END IF;
 PERFORM change_managed_user_phone(u.id,'+12025550915');
 IF issue_sign_in_challenge('+12025550913',code)<>'ineligible'
    OR (SELECT phone_verified FROM managed_user_records() WHERE id=u.id) THEN RAISE EXCEPTION 'Phone change failed'; END IF;
 PERFORM update_managed_user_status(u.id,'inactive');
 IF account_access(u.id) IS NOT NULL OR issue_sign_in_challenge('+12025550915',code)<>'ineligible'
     OR NOT EXISTS(SELECT FROM managed_user_records() WHERE id=u.id AND status='inactive' AND roles=ARRAY['company_hr','dispatcher']) THEN
   RAISE EXCEPTION 'Deactivation failed or role history lost'; END IF;
 BEGIN
   PERFORM create_managed_user('Inactive duplicate','+12025550915',ARRAY['dispatcher'],ARRAY[]::uuid[]);
   RAISE EXCEPTION 'Inactive account phone was reused';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 PERFORM update_managed_user_status(u.id,'active');
 PERFORM issue_sign_in_challenge('+12025550915',code);
 claims:=verify_sign_in_challenge('+12025550915',code);
 IF claims IS NULL THEN RAISE EXCEPTION 'Reactivation failed'; END IF;
 PERFORM revoke_managed_user_sessions(u.id);
 IF (account_access(u.id)->>'sessionVersion')::int<=(claims->>'sessionVersion')::int THEN RAISE EXCEPTION 'Explicit session revocation failed'; END IF;
END
$$;
SELECT update_managed_user_status(:'second_root','inactive');

SELECT set_config('ev_ferry.account_id',:'dispatcher',true);
DO $$
BEGIN
 BEGIN
   PERFORM managed_user_records(); RAISE EXCEPTION 'Dispatcher accessed user directory';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END
$$;
SELECT publish_departure(:'run');
SELECT set_config('ev_ferry.account_id',:'passenger1',true);
SELECT request_booking(:'run',:'a',:'b') AS booking \gset
SELECT set_config('ev_ferry.account_id',:'root',true);
DO $$
DECLARE driver_account uuid; rider_account uuid;
BEGIN
 SELECT id INTO driver_account FROM managed_user_records() WHERE full_name='Test Driver';
 SELECT id INTO rider_account FROM managed_user_records() WHERE full_name='Test Rider One';
 BEGIN
   PERFORM update_managed_user_status(driver_account,'inactive'); RAISE EXCEPTION 'Assigned driver was deactivated';
 EXCEPTION WHEN check_violation THEN
   IF SQLERRM<>'Reassign active departures and weekly timetables before deactivating this driver account' THEN RAISE; END IF;
 END;
 BEGIN
   PERFORM update_managed_user_status(rider_account,'inactive'); RAISE EXCEPTION 'Booked rider was deactivated';
 EXCEPTION WHEN check_violation THEN
   IF SQLERRM<>'Resolve active bookings and rides before deactivating this rider account' THEN RAISE; END IF;
 END;
END
$$;
SELECT cancel_departure(:'run');
SELECT retire_weekly_timetable((SELECT id FROM weekly_timetable_records(NULL) WHERE route_version_id=:'pattern'));
SELECT update_managed_user_status(:'driver_account','inactive');
SELECT update_managed_user_status(:'passenger1','inactive');
DO $$
BEGIN
 IF EXISTS(SELECT FROM driver_management_records() WHERE full_name='Test Driver' AND available) THEN
   RAISE EXCEPTION 'Disabled driver appears available'; END IF;
 IF EXISTS(SELECT FROM managed_user_records() WHERE full_name IN ('Test Driver','Test Rider One') AND status<>'inactive') THEN
   RAISE EXCEPTION 'Resolved accounts did not deactivate'; END IF;
 BEGIN
   PERFORM update_driver((SELECT id FROM driver_management_records() WHERE full_name='Test Driver'),'{"available":true}'::jsonb);
   RAISE EXCEPTION 'Inactive driver was made available';
 EXCEPTION WHEN check_violation THEN NULL; END;
END
$$;
ROLLBACK;
