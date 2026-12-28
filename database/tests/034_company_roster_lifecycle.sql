BEGIN;
SET LOCAL search_path=ev_ferry,pg_catalog;
\ir fixtures/service.sql
\ir fixtures/bookable.sql
INSERT INTO companies(code,name) VALUES('roster-life','Lifecycle Company') RETURNING id AS company \gset
SELECT provision_staff_account('Lifecycle HR','+12025550651','company_hr',:'company') AS hr \gset
UPDATE accounts SET phone='+12025550652',phone_verified_at=now() WHERE id=:'passenger1';
SELECT (date_trunc('week',local_service_date()::timestamp)+interval '9 days')::date AS run_date \gset
SELECT materialize_departure(:'weekly',:'run_date') AS future_run \gset
SELECT id AS a2 FROM departure_stops WHERE departure_id=:'future_run' AND position=1 \gset
SELECT id AS b2 FROM departure_stops WHERE departure_id=:'future_run' AND position=2 \gset
SELECT publish_departure(:'future_run');
INSERT INTO service_windows(line_id,kind,starts_at,ends_at) VALUES(:'line','morning','07:00','09:00') RETURNING id AS morning \gset
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'hr',true);
SELECT create_company_roster_member(:'company','Lifecycle Employee','+12025550652',local_service_date(),NULL)->>'membershipId' AS member \gset
SELECT set_off_peak_approval(:'member',true);
SELECT set_config('ev_ferry.account_id',:'passenger1',true);
SELECT claim_own_company_enrollments();
SELECT request_booking(:'future_run',:'a2',:'b2',true) AS booking \gset
RESET ROLE;
INSERT INTO ferry_assignments(membership_id,service_window_id,kind,pickup_stop_id,dropoff_stop_id,effective)
 VALUES(:'member',:'morning','morning',:'stop_a',:'stop_b',daterange(local_service_date(),NULL)) RETURNING id AS assignment \gset
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'hr',true);
SELECT jsonb_array_length(company_roster_end_preview(:'company',:'member',:'run_date')->'bookings')=1 AS blocker \gset
\if :blocker
\else
 DO $$BEGIN RAISE EXCEPTION 'End preview missed reservation'; END$$;
\endif
DO $$DECLARE m record; day date;
BEGIN
 SELECT * INTO m FROM company_ferry_memberships WHERE employee_name='Lifecycle Employee';
 day:=(date_trunc('week',local_service_date()::timestamp)+interval '9 days')::date;
 BEGIN
   PERFORM end_company_roster_member(m.company_id,m.id,day,'End blocked');
   RAISE EXCEPTION 'End ignored confirmed reservation';
 EXCEPTION WHEN check_violation THEN NULL; END;
END$$;
SELECT set_config('ev_ferry.account_id',:'dispatcher',true);
SELECT cancel_departure(:'future_run');
SELECT set_config('ev_ferry.account_id',:'hr',true);
SELECT end_company_roster_member(:'company',:'member',:'run_date','Resolved by dispatch');
RESET ROLE;
SELECT upper(effective)=:'run_date'::date AS trimmed FROM ferry_assignments WHERE id=:'assignment' \gset
\if :trimmed
\else
 DO $$BEGIN RAISE EXCEPTION 'Future assignment was not trimmed'; END$$;
\endif
SELECT sponsoring_membership_id=:'member'::uuid AND status='cancelled' AS preserved FROM bookings WHERE id=:'booking' \gset
\if :preserved
\else
 DO $$BEGIN RAISE EXCEPTION 'Original sponsored booking did not remain recorded'; END$$;
\endif
ROLLBACK;
