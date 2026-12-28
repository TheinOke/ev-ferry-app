DO $$BEGIN IF current_database()<>'ev_ferry_support_http' THEN RAISE EXCEPTION 'Test database required'; END IF; END$$;
SET search_path=ev_ferry,pg_catalog;
SELECT provision_staff_account('Support HTTP Root','+12025550141','root_admin');
SELECT provision_staff_account('Support HTTP Dispatcher','+12025550142','dispatcher');
INSERT INTO companies(code,name) VALUES('SUPPORT-HTTP','Support HTTP Company') RETURNING id AS company \gset
SELECT provision_staff_account('Support HTTP HR','+12025550143','company_hr',:'company');
