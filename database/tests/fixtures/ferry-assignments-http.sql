DO $$BEGIN IF current_database()<>'ev_ferry_assignments_http' THEN RAISE EXCEPTION 'Test database required'; END IF; END$$;
BEGIN;
SET LOCAL search_path=ev_ferry,pg_catalog;
\ir ferry-assignment-service.sql
INSERT INTO companies(id,code,name) VALUES
 ('38000000-0000-4000-8000-000000000011','ASSIGN-HTTP-A','Assignment HTTP Company A'),
 ('38000000-0000-4000-8000-000000000012','ASSIGN-HTTP-B','Assignment HTTP Company B');
SELECT provision_staff_account('Assignment HTTP Root','+12025550521','root_admin');
SELECT provision_staff_account('Assignment HTTP HR A','+12025550522','company_hr','38000000-0000-4000-8000-000000000011');
SELECT provision_staff_account('Assignment HTTP HR B','+12025550523','company_hr','38000000-0000-4000-8000-000000000012');
SELECT provision_staff_account('Assignment HTTP Dispatcher','+12025550524','dispatcher');
SELECT provision_staff_account('Assignment HTTP Support','+12025550525','rider_support');
INSERT INTO accounts(display_name,phone,phone_verified_at) VALUES('Assignment API Rider','+12025550526',now()) RETURNING id AS account \gset
INSERT INTO riders(account_id) VALUES(:'account') RETURNING id AS rider \gset
INSERT INTO company_ferry_memberships(id,company_id,rider_id,registered_phone,employee_name,effective,linked_at)
 VALUES('38000000-0000-4000-8000-000000000021','38000000-0000-4000-8000-000000000011',:'rider','+12025550526','Assignment API Employee',daterange(local_service_date(),NULL),now());
INSERT INTO company_ferry_memberships(id,company_id,registered_phone,employee_name,effective)
 VALUES('38000000-0000-4000-8000-000000000022','38000000-0000-4000-8000-000000000011','+12025550527','Browser Assignment Employee',daterange(local_service_date(),NULL));
COMMIT;
