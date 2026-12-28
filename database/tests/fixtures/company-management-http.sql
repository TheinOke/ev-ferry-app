-- Run only against the disposable ev_ferry_test database.
DO $$BEGIN IF current_database()<>'ev_ferry_company_http' THEN RAISE EXCEPTION 'Test database required'; END IF; END$$;
SET search_path=ev_ferry,pg_catalog;
INSERT INTO accounts(id,display_name,phone) VALUES
 ('22000000-0000-4000-8000-000000000001','Company test root','+12025550121'),
 ('22000000-0000-4000-8000-000000000002','Company test HR','+12025550122'),
 ('22000000-0000-4000-8000-000000000003','Company test dispatcher','+12025550123')
ON CONFLICT (id) DO NOTHING;
INSERT INTO account_roles(account_id,role) VALUES
 ('22000000-0000-4000-8000-000000000001','root_admin'),
 ('22000000-0000-4000-8000-000000000003','dispatcher')
ON CONFLICT DO NOTHING;
INSERT INTO companies(id,code,name) VALUES
 ('22000000-0000-4000-8000-000000000011','TEST-COMPANY-HR','Test HR company'),
 ('22000000-0000-4000-8000-000000000012','TEST-COMPANY-OTHER','Test other company')
ON CONFLICT(id) DO NOTHING;
INSERT INTO company_hr_memberships(company_id,account_id) VALUES
 ('22000000-0000-4000-8000-000000000011','22000000-0000-4000-8000-000000000002')
ON CONFLICT DO NOTHING;
INSERT INTO company_ferry_memberships(id,company_id,registered_phone,effective)
VALUES ('22000000-0000-4000-8000-000000000021','22000000-0000-4000-8000-000000000011','+12025550124',daterange(local_service_date(),NULL))
ON CONFLICT(id) DO NOTHING;
INSERT INTO company_billing_agreements(id,company_id,effective,monthly_fee)
VALUES ('22000000-0000-4000-8000-000000000031','22000000-0000-4000-8000-000000000011',daterange(local_service_date(),NULL),500000)
ON CONFLICT(id) DO NOTHING;
