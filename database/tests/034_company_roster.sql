BEGIN;
SET LOCAL search_path=ev_ferry,pg_catalog;
\ir fixtures/service.sql
\ir fixtures/bookable.sql
INSERT INTO companies(code,name) VALUES('roster-a','Roster A') RETURNING id AS company_a \gset
INSERT INTO companies(code,name) VALUES('roster-b','Roster B') RETURNING id AS company_b \gset
SELECT provision_staff_account('Roster Root','+12025550601','root_admin') AS root \gset
SELECT provision_staff_account('Roster HR A','+12025550602','company_hr',:'company_a') AS hr_a \gset
SELECT provision_staff_account('Roster HR B','+12025550603','company_hr',:'company_b') AS hr_b \gset
SELECT provision_staff_account('Roster Support','+12025550604','rider_support') AS support \gset
UPDATE accounts SET phone='+12025550605',phone_verified_at=now() WHERE id=:'passenger1';
UPDATE accounts SET phone='+12025550606',phone_verified_at=now() WHERE id=:'passenger2';
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'support',true);
SELECT restrict_regular_rider(:'rider1',NULL,'Test roster restriction')->'activeRestriction'->>'id' AS restriction \gset
SELECT set_config('ev_ferry.account_id',:'hr_a',true);
DO $$DECLARE company uuid;
BEGIN
 SELECT id INTO company FROM companies WHERE code='roster-a';
 BEGIN
  PERFORM create_company_roster_member(company,'Restricted employee','+12025550605',local_service_date(),NULL);
  RAISE EXCEPTION 'Restriction was bypassed';
 EXCEPTION WHEN check_violation THEN NULL; END;
END$$;
SELECT set_config('ev_ferry.account_id',:'support',true);
SELECT lift_regular_rider_restriction(:'rider1',:'restriction','Resolved');
SELECT set_config('ev_ferry.account_id',:'hr_a',true);
SELECT create_company_roster_member(:'company_a','Employee One','+12025550605',local_service_date(),local_service_date()+5)->>'membershipId' AS member \gset
SELECT create_company_roster_member(:'company_a','Employee One','+12025550605',local_service_date(),local_service_date()+5)->>'membershipId'=:'member' AS duplicate_safe \gset
\if :duplicate_safe
\else
 DO $$BEGIN RAISE EXCEPTION 'Duplicate enrollment created'; END$$;
\endif
SELECT update_company_roster_member(:'company_a',:'member','Roster Name',local_service_date(),local_service_date()+5);
SELECT set_config('ev_ferry.account_id',:'passenger1',true);
SELECT claim_own_company_enrollments();
SELECT set_config('ev_ferry.account_id',:'hr_b',true);
DO $$DECLARE company uuid;
BEGIN
 SELECT id INTO company FROM companies WHERE code='roster-b';
 BEGIN
   PERFORM create_company_roster_member(company,'Duplicate linked phone','+12025550605',local_service_date(),NULL);
   RAISE EXCEPTION 'Overlapping linked and pending enrollment accepted';
 EXCEPTION WHEN exclusion_violation THEN NULL; END;
 BEGIN
   PERFORM company_roster_records((SELECT id FROM company_hr_memberships WHERE false));
   RAISE EXCEPTION 'Foreign scope accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;
SELECT company_roster_member(:'company_b',:'member') IS NULL AS isolated \gset
\if :isolated
\else
 DO $$BEGIN RAISE EXCEPTION 'Cross-company membership exposed'; END$$;
\endif
SELECT create_company_roster_member(:'company_b','Future Employee','+12025550605',local_service_date()+6,NULL)->>'membershipId' AS future \gset
SELECT set_config('ev_ferry.account_id',:'passenger1',true);
SELECT claim_own_company_enrollments();
SELECT set_config('ev_ferry.account_id',:'hr_a',true);
SELECT company_roster_member(:'company_a',:'member')->>'onboardingStatus'='linked' AS linked \gset
\if :linked
\else
 DO $$BEGIN RAISE EXCEPTION 'Existing rider was not linked'; END$$;
\endif
SELECT gen_random_uuid() AS change \gset
SELECT issue_company_phone_challenge(:'company_a',:'member',:'change','+12025550607',decode(repeat('ab',32),'hex'));
SELECT set_config('ev_ferry.account_id','',true);
SELECT verify_rider_identity_challenge(:'change','change_rider_phone',decode(repeat('ab',32),'hex'));
SELECT set_config('ev_ferry.account_id',:'hr_a',true);
SELECT company_roster_member(:'company_a',:'member')->>'phone'='+12025550607' AS changed \gset
\if :changed
\else
 DO $$BEGIN RAISE EXCEPTION 'Verified company phone change failed'; END$$;
\endif
SELECT end_company_roster_member(:'company_a',:'member',local_service_date()+1,'Employee leaving');
SELECT company_roster_history(:'company_a',:'member');
SELECT create_company_roster_member(:'company_a','New employee','+12025550608',local_service_date(),NULL)->>'membershipId' AS pending \gset
SELECT correct_pending_roster_phone(:'company_a',:'pending','+12025550609','Correct number');
SELECT set_config('ev_ferry.account_id','',true);
SELECT gen_random_uuid() AS registration \gset
SELECT issue_rider_identity_challenge(:'registration','register_rider','+12025550609','New employee',NULL,decode(repeat('cd',32),'hex'));
SELECT verify_rider_identity_challenge(:'registration','register_rider',decode(repeat('cd',32),'hex'))->>'riderId' AS new_rider \gset
SELECT set_config('ev_ferry.account_id',:'hr_a',true);
SELECT company_roster_member(:'company_a',:'pending')->>'riderId'=:'new_rider' AS new_linked \gset
\if :new_linked
\else
 DO $$BEGIN RAISE EXCEPTION 'Shared registration did not link member'; END$$;
\endif
SELECT create_company_roster_member(:'company_a','Unused','+12025550610',local_service_date()+1,NULL)->>'membershipId' AS unused \gset
SELECT cancel_company_roster_member(:'company_a',:'unused','Registration withdrawn');
RESET ROLE;
DO $$BEGIN
 IF NOT EXISTS(SELECT FROM company_membership_events WHERE event_type='linked_phone_changed')
 OR NOT EXISTS(SELECT FROM company_membership_events WHERE event_type='ended' AND reason='Employee leaving')
 OR NOT EXISTS(SELECT FROM company_membership_events WHERE event_type='cancelled' AND reason='Registration withdrawn')
 THEN RAISE EXCEPTION 'Expected roster history is missing'; END IF;
END$$;
ROLLBACK;
