BEGIN;
SET LOCAL search_path=ev_ferry,pg_catalog;
INSERT INTO companies(code,name) VALUES('identity-guard-a','Identity Guard A') RETURNING id AS company \gset
SELECT provision_staff_account('Identity Guard HR','+12025550681','company_hr',:'company') AS hr \gset
SELECT provision_staff_account('Identity Guard Root','+12025550682','root_admin') AS root \gset
INSERT INTO accounts(display_name,phone,phone_verified_at) VALUES('Employee A','+12025550683',now()) RETURNING id AS account \gset
INSERT INTO riders(account_id) VALUES(:'account') RETURNING id AS rider \gset
INSERT INTO company_ferry_memberships(company_id,rider_id,registered_phone,effective,linked_at,employee_name)
 VALUES(:'company',:'rider','+12025550683',daterange(local_service_date(),NULL),now(),'Employee A') RETURNING id AS member \gset
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'hr',true);
SELECT gen_random_uuid() AS first \gset
SELECT issue_company_phone_challenge(:'company',:'member',:'first','+12025550684',decode(repeat('ab',32),'hex'));
RESET ROLE;
UPDATE company_hr_memberships SET revoked_at=clock_timestamp() WHERE account_id=:'hr';
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id','',true);
SELECT verify_rider_identity_challenge(:'first','change_rider_phone',decode(repeat('ab',32),'hex'))->>'status'='unavailable' AS revoked \gset
\if :revoked
\else
 DO $$BEGIN RAISE EXCEPTION 'Revoked HR completed a phone change'; END$$;
\endif
SELECT set_config('ev_ferry.account_id',:'root',true);
SELECT gen_random_uuid() AS second \gset
SELECT issue_company_phone_challenge(:'company',:'member',:'second','+12025550685',decode(repeat('cd',32),'hex'));
RESET ROLE;
UPDATE riders SET retired_at=clock_timestamp() WHERE id=:'rider';
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id','',true);
SELECT verify_rider_identity_challenge(:'second','change_rider_phone',decode(repeat('cd',32),'hex')) IS NULL AS retired \gset
\if :retired
\else
 DO $$BEGIN RAISE EXCEPTION 'Retired rider completed a phone change'; END$$;
\endif
RESET ROLE;
SELECT phone='+12025550683' AS unchanged FROM accounts WHERE id=:'account' \gset
\if :unchanged
\else
 DO $$BEGIN RAISE EXCEPTION 'Rejected verification changed the phone'; END$$;
\endif
ROLLBACK;
