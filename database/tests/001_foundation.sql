BEGIN;
SET LOCAL search_path = ev_ferry, pg_catalog;
INSERT INTO accounts (id, display_name, phone) VALUES
  ('10000000-0000-0000-0000-000000000001', 'Rider A', '+959100000001'),
  ('10000000-0000-0000-0000-000000000002', 'Rider B', '+959100000002');
INSERT INTO riders (account_id) SELECT id FROM accounts;
INSERT INTO companies (code, name) VALUES ('test', 'Test Company');
INSERT INTO account_roles (account_id, role) VALUES
  ('10000000-0000-0000-0000-000000000002', 'root_admin');

SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', '10000000-0000-0000-0000-000000000001', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM accounts) <> 1 OR (SELECT count(*) FROM riders) <> 1
      OR EXISTS (SELECT FROM companies) OR EXISTS (SELECT FROM account_roles) THEN
    RAISE EXCEPTION 'Foundation row isolation failed';
  END IF;
  IF pg_has_role(current_user, 'ev_ferry_owner', 'MEMBER')
      OR has_schema_privilege(current_user, 'ev_ferry', 'CREATE')
      OR has_table_privilege(current_user, 'ev_ferry.accounts', 'INSERT') THEN
    RAISE EXCEPTION 'Runtime can modify protected schema or identities';
  END IF;
END
$$;
SELECT set_config('ev_ferry.account_id', '10000000-0000-0000-0000-000000000002', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM companies) <> 1 OR (SELECT count(*) FROM accounts) <> 2 THEN
    RAISE EXCEPTION 'Application administrator scope failed';
  END IF;
END
$$;
ROLLBACK;

SET ROLE ev_ferry_api;
DO $$
BEGIN
  IF ev_ferry.actor_id() IS NOT NULL OR EXISTS (SELECT FROM ev_ferry.accounts) THEN
    RAISE EXCEPTION 'Actor context persisted past the transaction';
  END IF;
END
$$;
RESET ROLE;
