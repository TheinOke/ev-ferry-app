DO $$BEGIN IF current_database()<>'ev_ferry_roster_http' THEN RAISE EXCEPTION 'Test database required'; END IF; END$$;
SET search_path=ev_ferry,pg_catalog;
INSERT INTO companies(id,code,name) VALUES
 ('34000000-0000-4000-8000-000000000001','ROSTER-HTTP-A','Roster HTTP Company A'),
 ('34000000-0000-4000-8000-000000000002','ROSTER-HTTP-B','Roster HTTP Company B'),
 ('34000000-0000-4000-8000-000000000003','ROSTER-HTTP-OLD','Roster HTTP Retired');
UPDATE companies SET retired_at=now() WHERE code='ROSTER-HTTP-OLD';
SELECT provision_staff_account('Roster HTTP Root','+12025550621','root_admin');
SELECT provision_staff_account('Roster HTTP HR A','+12025550622','company_hr','34000000-0000-4000-8000-000000000001');
SELECT provision_staff_account('Roster HTTP HR B','+12025550623','company_hr','34000000-0000-4000-8000-000000000002');
SELECT provision_staff_account('Roster HTTP Support','+12025550624','rider_support');
SELECT provision_staff_account('Roster HTTP Dispatcher','+12025550625','dispatcher');
INSERT INTO accounts(display_name,phone,phone_verified_at) VALUES('Existing Regular Rider','+12025550626',now()) RETURNING id AS account \gset
INSERT INTO riders(account_id) VALUES(:'account');
