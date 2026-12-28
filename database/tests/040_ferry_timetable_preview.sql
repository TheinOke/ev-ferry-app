BEGIN;
SET LOCAL search_path=ev_ferry,pg_catalog;
\ir fixtures/ferry-assignment-service.sql
INSERT INTO companies(code,name) VALUES('planned-preview','Planned Preview Company') RETURNING id AS company \gset
SELECT provision_staff_account('Planned Preview HR','+12025550590','company_hr',:'company') AS hr \gset
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'hr',true);
SELECT jsonb_array_length(company_assignment_planned_departures(:'company',:'morning',:'stop_a',:'stop_b',local_service_date()))=0 AS published_excluded \gset
\if :published_excluded
\else
 DO $$BEGIN RAISE EXCEPTION 'Published timetable duplicated as planned'; END$$;
\endif
SELECT jsonb_array_length(company_assignment_planned_departures(:'company',:'morning',:'stop_a',:'stop_b',local_service_date()+1))=1 AS planned \gset
\if :planned
\else
 DO $$BEGIN RAISE EXCEPTION 'Future compatible weekly timetable missing'; END$$;
\endif
SELECT jsonb_array_length(company_assignment_planned_departures(:'company',:'morning',:'stop_b',:'stop_a',local_service_date()+1))=0 AS reversed_excluded \gset
\if :reversed_excluded
\else
 DO $$BEGIN RAISE EXCEPTION 'Reverse timetable stop pair was accepted'; END$$;
\endif
ROLLBACK;
