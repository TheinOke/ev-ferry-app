DO $$BEGIN IF current_database()<>'ev_ferry_riders_http' THEN RAISE EXCEPTION 'Test database required'; END IF; END$$;
SET search_path=ev_ferry,pg_catalog;
SELECT provision_staff_account('Rider HTTP Root','+12025550701','root_admin');
SELECT provision_staff_account('Rider HTTP Support','+12025550702','rider_support');
SELECT provision_staff_account('Rider HTTP Dispatcher','+12025550703','dispatcher');
INSERT INTO companies(code,name) VALUES('riders-http','Rider HTTP Company') RETURNING id AS company \gset
SELECT provision_staff_account('Rider HTTP HR','+12025550704','company_hr',:'company');
INSERT INTO accounts(display_name,phone,phone_verified_at) VALUES('Browser Regular Rider','+12025550705',now()) RETURNING id AS regular \gset
INSERT INTO riders(account_id) VALUES(:'regular');
INSERT INTO accounts(display_name,phone,phone_verified_at) VALUES('Hidden Company Rider','+12025550706',now()) RETURNING id AS employee \gset
INSERT INTO riders(account_id) VALUES(:'employee') RETURNING id AS rider \gset
INSERT INTO company_ferry_memberships(company_id,rider_id,registered_phone,effective,linked_at)
VALUES(:'company',:'rider','+12025550706',daterange(local_service_date(),NULL),now());
