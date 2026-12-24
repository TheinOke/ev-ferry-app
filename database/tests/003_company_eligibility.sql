BEGIN;
SET LOCAL search_path = ev_ferry, pg_catalog;
INSERT INTO accounts (display_name) VALUES ('Test HR') RETURNING id AS hr \gset
INSERT INTO accounts (display_name, phone, phone_verified_at)
VALUES ('Employee', '+959123456789', now()) RETURNING id AS employee \gset
INSERT INTO riders (account_id) VALUES (:'employee') RETURNING id AS rider \gset
INSERT INTO companies (code, name) VALUES ('company-a', 'Company A') RETURNING id AS company_a \gset
INSERT INTO companies (code, name) VALUES ('company-b', 'Company B') RETURNING id AS company_b \gset
INSERT INTO company_hr_memberships (company_id, account_id) VALUES (:'company_a', :'hr');

SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'hr', true);
SELECT register_ferry_member(:'company_a', '+959123456789', daterange('2020-01-01', NULL)) AS member \gset
SELECT set_off_peak_approval(:'member', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM companies) <> 1 OR (SELECT count(*) FROM company_ferry_memberships) <> 1 THEN
    RAISE EXCEPTION 'HR scope is incorrect';
  END IF;
  BEGIN
    PERFORM register_ferry_member(gen_random_uuid(), '+959123456780', daterange('2020-01-01', NULL));
    RAISE EXCEPTION 'Unauthorized HR enrollment';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$$;

SELECT set_config('ev_ferry.account_id', :'employee', true);
SELECT claim_ferry_membership() = :'member'::uuid AS linked \gset
\if :linked
\else
  DO $$BEGIN RAISE EXCEPTION 'Verified enrollment failed'; END$$;
\endif

RESET ROLE;
DO $$
BEGIN
  BEGIN
    INSERT INTO company_ferry_memberships (company_id, rider_id, registered_phone, effective, linked_at)
    SELECT c.id, m.rider_id, m.registered_phone, m.effective, now()
    FROM company_ferry_memberships m CROSS JOIN companies c WHERE c.code = 'company-b';
    RAISE EXCEPTION 'Overlapping company enrollments were accepted';
  EXCEPTION WHEN exclusion_violation THEN NULL;
  END;
END
$$;
ROLLBACK;
