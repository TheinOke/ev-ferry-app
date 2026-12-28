BEGIN;
SET LOCAL search_path=ev_ferry,pg_catalog;
INSERT INTO accounts(display_name) VALUES ('Company root') RETURNING id AS root \gset
INSERT INTO account_roles(account_id,role) VALUES (:'root','root_admin');
INSERT INTO accounts(display_name) VALUES ('Company HR') RETURNING id AS hr \gset
INSERT INTO accounts(display_name) VALUES ('Other HR') RETURNING id AS other_hr \gset
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'root',true);
SELECT create_company('  Test-Corp  ','Test Company') AS company_id \gset
SELECT create_company('Other-Corp','Other Company') AS other_id \gset
SELECT update_company(:'company_id',NULL,'Edited Company');
DO $$
BEGIN
  BEGIN
    PERFORM create_company('test-corp','Duplicate');
    RAISE EXCEPTION 'Duplicate company code accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
END
$$;
RESET ROLE;
INSERT INTO company_hr_memberships(company_id,account_id) VALUES (:'company_id',:'hr'),(:'other_id',:'other_hr');
INSERT INTO company_ferry_memberships(company_id,registered_phone,effective)
VALUES (:'company_id','+959100000001',daterange(local_service_date(),NULL));
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'root',true);
SELECT set_config('ev_ferry.test_company', :'company_id',true);
DO $$
BEGIN
  BEGIN
    PERFORM retire_service_record('companies',current_setting('ev_ferry.test_company')::uuid);
    RAISE EXCEPTION 'Company with pending registration retired';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END
$$;
SELECT set_config('ev_ferry.account_id', :'hr',true);
DO $$
BEGIN
  IF (SELECT count(*) FROM companies)<>1 THEN RAISE EXCEPTION 'Company RLS isolation failed'; END IF;
  BEGIN
    PERFORM create_company('Forbidden','Forbidden');
    RAISE EXCEPTION 'HR created a company';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$$;
RESET ROLE;
UPDATE company_ferry_memberships SET cancelled_at=clock_timestamp() WHERE company_id=:'company_id';
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'root',true);
SELECT retire_service_record('companies',:'company_id');
SELECT set_config('ev_ferry.account_id', :'hr',true);
DO $$
BEGIN
  IF EXISTS(SELECT FROM companies) THEN RAISE EXCEPTION 'HR sees retired company'; END IF;
END
$$;
RESET ROLE;
DO $$
BEGIN
  IF (SELECT count(*) FROM admin_audit_events WHERE resource='companies')<>4 THEN
    RAISE EXCEPTION 'Company audit events missing';
  END IF;
  IF (SELECT count(*) FROM company_ferry_memberships)<>1 OR (SELECT count(*) FROM company_hr_memberships)<>2 THEN
    RAISE EXCEPTION 'Retirement lost history';
  END IF;
END
$$;
ROLLBACK;
