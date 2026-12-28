BEGIN;
SET LOCAL search_path=ev_ferry,pg_catalog;
INSERT INTO accounts(display_name) VALUES('Audit Root') RETURNING id AS root \gset
INSERT INTO account_roles(account_id,role) VALUES(:'root','root_admin');
INSERT INTO accounts(display_name) VALUES('Audit Dispatcher') RETURNING id AS dispatcher \gset
INSERT INTO account_roles(account_id,role) VALUES(:'dispatcher','dispatcher');
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'root',true);
SELECT create_company('AUDIT-TEST','Audit test company') AS company \gset
SELECT update_company(:'company','AUDIT-TEST','Audit test renamed');
DO $$
BEGIN
  IF (SELECT count(*) FROM admin_audit_events WHERE resource='companies')<>2 THEN
    RAISE EXCEPTION 'Expected committed-within-transaction company events';
  END IF;
  IF has_table_privilege(current_user,'ev_ferry.admin_audit_events','INSERT')
     OR has_table_privilege(current_user,'ev_ferry.admin_audit_events','UPDATE')
     OR has_table_privilege(current_user,'ev_ferry.admin_audit_events','DELETE')
     OR has_table_privilege(current_user,'ev_ferry.admin_audit_events','TRUNCATE') THEN
    RAISE EXCEPTION 'Runtime has an audit-table write privilege';
  END IF;
  BEGIN
    PERFORM create_company('AUDIT-TEST','Duplicate');
    RAISE EXCEPTION 'Duplicate accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  IF (SELECT count(*) FROM admin_audit_events WHERE resource='companies')<>2 THEN
    RAISE EXCEPTION 'Failed write created an audit event';
  END IF;
END
$$;
SELECT set_config('ev_ferry.account_id',:'dispatcher',true);
DO $$BEGIN
  IF EXISTS(SELECT FROM admin_audit_events) THEN RAISE EXCEPTION 'Dispatcher sees audit entries'; END IF;
END$$;
RESET ROLE;
INSERT INTO admin_audit_events(actor_account_id,resource,operation,record_id,occurred_at)
SELECT :'root','query_test','INSERT',n::text,'2027-01-01 00:00+00'::timestamptz+n*interval '1 minute'
FROM generate_series(1,5000) n;
ANALYZE admin_audit_events;
EXPLAIN (ANALYZE,BUFFERS,COSTS OFF)
SELECT id FROM admin_audit_events ORDER BY occurred_at DESC,id DESC LIMIT 25;
ROLLBACK;
