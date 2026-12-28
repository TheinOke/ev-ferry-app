BEGIN;
SET LOCAL search_path=ev_ferry,pg_catalog;
\ir fixtures/ferry-assignment-service.sql
INSERT INTO companies(code,name) VALUES('assignment-a','Assignment Company A') RETURNING id AS company \gset
INSERT INTO companies(code,name) VALUES('assignment-b','Assignment Company B') RETURNING id AS foreign_company \gset
SELECT provision_staff_account('Assignment HR A','+12025550501','company_hr',:'company') AS hr \gset
SELECT provision_staff_account('Assignment HR B','+12025550502','company_hr',:'foreign_company') AS foreign_hr \gset
INSERT INTO accounts(display_name,phone,phone_verified_at) VALUES('Assigned Rider','+12025550503',now()) RETURNING id AS passenger \gset
INSERT INTO riders(account_id) VALUES(:'passenger') RETURNING id AS rider \gset
INSERT INTO company_ferry_memberships(company_id,rider_id,registered_phone,employee_name,effective,linked_at)
 VALUES(:'company',:'rider','+12025550503','Assigned Rider',daterange(local_service_date(),local_service_date()+30,'[)'),now()) RETURNING id AS member \gset
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'hr',true);
SELECT create_company_roster_member(:'company','Pending Employee','+12025550504',local_service_date(),NULL)->>'membershipId' AS pending \gset
SELECT create_company_ferry_assignment(:'company',:'member',:'morning',:'stop_a',:'stop_b',local_service_date(),NULL)->>'assignmentId' AS am \gset
SELECT create_company_ferry_assignment(:'company',:'member',:'evening',:'stop_c',:'stop_a',local_service_date(),NULL)->>'assignmentId' AS pm \gset
SELECT create_company_ferry_assignment(:'company',:'pending',:'morning',:'stop_a',:'stop_c',local_service_date(),NULL)->>'assignmentId' AS pending_am \gset
SELECT company_assignment_detail(:'company',:'am')->>'lastServiceDay'=(local_service_date()+29)::text AS bounded \gset
\if :bounded
\else
 DO $$BEGIN RAISE EXCEPTION 'Finite enrollment did not bound assignment'; END$$;
\endif
DO $$DECLARE c uuid; f ferry_assignments; other record; opts jsonb;
BEGIN
 SELECT id INTO c FROM companies WHERE code='assignment-a';
 SELECT * INTO f FROM ferry_assignments WHERE kind='morning' AND membership_id IN(SELECT id FROM company_ferry_memberships WHERE employee_name='Assigned Rider');
 SELECT * INTO other FROM service_windows WHERE kind='off_peak' LIMIT 1;
 BEGIN
  PERFORM create_company_ferry_assignment(c,f.membership_id,f.service_window_id,f.pickup_stop_id,
      (SELECT id FROM stops WHERE name='C' LIMIT 1),local_service_date(),NULL);
  RAISE EXCEPTION 'Overlap accepted';
 EXCEPTION WHEN exclusion_violation THEN NULL; END;
 BEGIN
  PERFORM create_company_ferry_assignment(c,f.membership_id,f.service_window_id,f.dropoff_stop_id,f.pickup_stop_id,local_service_date(),NULL);
  RAISE EXCEPTION 'Reverse stops accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  PERFORM create_company_ferry_assignment(c,f.membership_id,other.id,f.pickup_stop_id,f.dropoff_stop_id,local_service_date(),NULL);
  RAISE EXCEPTION 'Off-peak assignment accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 opts:=company_assignment_options(c,'morning');
 IF jsonb_array_length(opts)<>1 OR jsonb_array_length(opts->0->'versions'->0->'stops')<>3 THEN RAISE EXCEPTION 'Invalid route selector'; END IF;
 IF (SELECT count(*) FROM company_assignment_records(c,local_service_date()))<>2 THEN RAISE EXCEPTION 'Directory missing membership'; END IF;
END$$;
SELECT jsonb_array_length(company_assignment_departures(:'company',:'morning',:'stop_a',:'stop_b',local_service_date()))=1 AS compatible \gset
\if :compatible
\else
 DO $$BEGIN RAISE EXCEPTION 'Published compatible run missing'; END$$;
\endif
SELECT set_config('ev_ferry.account_id',:'foreign_hr',true);
SELECT company_assignment_detail(:'foreign_company',:'am') IS NULL AS confined \gset
\if :confined
\else
 DO $$BEGIN RAISE EXCEPTION 'Cross-company assignment exposed'; END$$;
\endif
SELECT set_config('ev_ferry.account_id',:'passenger',true);
SELECT jsonb_array_length(own_ferry_assignments())=2 AS own_ok \gset
\if :own_ok
\else
 DO $$BEGIN RAISE EXCEPTION 'Own assignment scope wrong'; END$$;
\endif
SELECT set_config('ev_ferry.account_id',:'driver_account',true);
SELECT confirm_run_stop(:'morning_run',:'pickup_run');
SELECT board_rider(:'morning_run',:'pickup_run',:'rider',NULL,'38000000-0000-4000-8000-000000000001') AS ride \gset
SELECT set_config('ev_ferry.account_id',:'hr',true);
DO $$DECLARE f ferry_assignments; c uuid;
BEGIN
 SELECT id INTO c FROM companies WHERE code='assignment-a';
 SELECT * INTO f FROM ferry_assignments WHERE kind='morning' AND membership_id IN(SELECT id FROM company_ferry_memberships WHERE employee_name='Assigned Rider');
 BEGIN
   PERFORM end_company_ferry_assignment(c,f.id,local_service_date(),'Used today');
   RAISE EXCEPTION 'Used assignment ended retroactively';
 EXCEPTION WHEN check_violation THEN NULL; END;
END$$;
SELECT replace_company_ferry_assignment(:'company',:'am',:'morning',:'stop_a',:'stop_c',local_service_date()+1,NULL,'Change drop-off')->>'assignmentId' AS replacement \gset
SELECT company_assignment_detail(:'company',:'am')->>'lastServiceDay'=local_service_date()::text AS old_period \gset
\if :old_period
\else
 DO $$BEGIN RAISE EXCEPTION 'Replacement did not retain old service day'; END$$;
\endif
SELECT cancel_company_ferry_assignment(:'company',:'pending_am','Pending assignment cancelled');
SELECT set_config('ev_ferry.account_id',:'driver_account',true);
SELECT confirm_run_stop(:'morning_run',:'pickup_run',true);
SELECT confirm_run_stop(:'morning_run',:'dropoff_run');
SELECT rider_exit(:'ride',:'dropoff_run','38000000-0000-4000-8000-000000000002');
RESET ROLE;
SELECT ferry_assignment_id=:'am'::uuid AND dropped_off_at IS NOT NULL AS retained FROM rides WHERE id=:'ride' \gset
\if :retained
\else
 DO $$BEGIN RAISE EXCEPTION 'Historical ride was changed'; END$$;
\endif
DO $$BEGIN
 IF NOT EXISTS(SELECT FROM ferry_assignment_events WHERE event_type='replaced') OR
 NOT EXISTS(SELECT FROM ferry_assignment_events WHERE event_type='created' AND related_assignment_id IS NOT NULL)
 THEN RAISE EXCEPTION 'Replacement history not saved'; END IF;
END$$;
ROLLBACK;
