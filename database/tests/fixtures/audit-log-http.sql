DO $$BEGIN IF current_database()<>'ev_ferry_audit_http' THEN RAISE EXCEPTION 'Test database required'; END IF; END$$;
SET search_path=ev_ferry,pg_catalog;
INSERT INTO accounts(id,display_name,phone) VALUES
 ('23000000-0000-4000-8000-000000000001','Audit test root','+12025550131'),
 ('23000000-0000-4000-8000-000000000002','Audit test dispatcher','+12025550132'),
 ('23000000-0000-4000-8000-000000000003','Audit test HR','+12025550133');
INSERT INTO account_roles(account_id,role) VALUES
 ('23000000-0000-4000-8000-000000000001','root_admin'),
 ('23000000-0000-4000-8000-000000000002','dispatcher');
INSERT INTO companies(id,code,name) VALUES ('23000000-0000-4000-8000-000000000011','AUDIT-TEST-HR','Audit test company');
INSERT INTO company_hr_memberships(company_id,account_id) VALUES
 ('23000000-0000-4000-8000-000000000011','23000000-0000-4000-8000-000000000003');
INSERT INTO admin_audit_events(id,actor_account_id,resource,operation,record_id,occurred_at) VALUES
 ('23000000-0000-4000-8000-000000000021','23000000-0000-4000-8000-000000000001','companies','UPDATE','audit-boundary-one','2027-02-01 17:30:00+00'),
 ('23000000-0000-4000-8000-000000000022','23000000-0000-4000-8000-000000000002','companies','INSERT','audit-boundary-two','2027-02-02 17:29:59+00'),
 ('23000000-0000-4000-8000-000000000023','23000000-0000-4000-8000-000000000002','companies','UPDATE','audit-boundary-three','2027-02-02 17:30:00+00');
