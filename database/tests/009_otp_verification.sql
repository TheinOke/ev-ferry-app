BEGIN;
SET LOCAL search_path = ev_ferry, pg_catalog;
INSERT INTO companies (code, name) VALUES ('otp-company', 'OTP Company') RETURNING id AS company \gset
SELECT provision_staff_account('OTP HR', '+12025550120', 'company_hr', :'company') AS hr \gset
SELECT provision_staff_account('OTP Root', '+12025550121', 'root_admin');
SELECT provision_staff_account('OTP Dispatcher', '+12025550122', 'dispatcher');

SET LOCAL ROLE ev_ferry_api;
DO $$
DECLARE
  good bytea := decode(repeat('ab', 32), 'hex');
  wrong bytea := decode(repeat('cd', 32), 'hex');
  claims jsonb;
BEGIN
  IF has_table_privilege('sign_in_challenges', 'SELECT') THEN
    RAISE EXCEPTION 'The API can read the OTP storage directly';
  END IF;
  IF issue_sign_in_challenge('+12025550120', good) <> 'issued'
     OR issue_sign_in_challenge('+12025550120', wrong) <> 'limited'
     OR verify_sign_in_challenge('+12025550199', good) IS NOT NULL
     OR verify_sign_in_challenge('+12025550120', wrong) IS NOT NULL THEN
    RAISE EXCEPTION 'OTP issuance or phone and code validation failed';
  END IF;
  claims := verify_sign_in_challenge('+12025550120', good);
  IF claims IS NULL OR claims->'roles' <> '["company_hr"]'::jsonb
     OR jsonb_array_length(claims->'companyAccess'->'companyIds') <> 1
     OR (claims->'companyAccess'->>'all')::boolean THEN
    RAISE EXCEPTION 'Expected company-scoped HR claims';
  END IF;
  IF verify_sign_in_challenge('+12025550120', good) IS NOT NULL THEN
    RAISE EXCEPTION 'OTP was usable twice';
  END IF;

  PERFORM issue_sign_in_challenge('+12025550121', good);
  claims := verify_sign_in_challenge('+12025550121', good);
  IF claims IS NULL OR claims->'roles' <> '["root_admin"]'::jsonb
     OR NOT (claims->'companyAccess'->>'all')::boolean THEN
    RAISE EXCEPTION 'Expected root claims with global company access';
  END IF;

  PERFORM issue_sign_in_challenge('+12025550122', good);
  FOR i IN 1..5 LOOP
    PERFORM verify_sign_in_challenge('+12025550122', wrong);
  END LOOP;
  IF verify_sign_in_challenge('+12025550122', good) IS NOT NULL THEN
    RAISE EXCEPTION 'OTP attempt limit was bypassed';
  END IF;
END
$$;

RESET ROLE;
UPDATE sign_in_challenges SET expires_at = clock_timestamp() - interval '1 second' WHERE phone = '+12025550122';
UPDATE company_hr_memberships SET revoked_at = now() WHERE account_id = :'hr';
SET LOCAL ROLE ev_ferry_api;
DO $$
DECLARE good bytea := decode(repeat('ab', 32), 'hex');
BEGIN
  IF verify_sign_in_challenge('+12025550122', good) IS NOT NULL
     OR issue_sign_in_challenge('+12025550122', good) <> 'issued'
     OR issue_sign_in_challenge('+12025550120', good) <> 'ineligible' THEN
    RAISE EXCEPTION 'OTP expiry, renewal, or revoked membership behavior is incorrect';
  END IF;
END
$$;
ROLLBACK;
