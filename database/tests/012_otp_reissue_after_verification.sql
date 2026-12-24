BEGIN;
SET LOCAL search_path = ev_ferry, pg_catalog;
SELECT provision_staff_account('OTP Reissue Test', '+12025550123', 'dispatcher');

SET LOCAL ROLE ev_ferry_api;
DO $$
DECLARE
  first_code bytea := decode(repeat('ab', 32), 'hex');
  second_code bytea := decode(repeat('cd', 32), 'hex');
BEGIN
  IF issue_sign_in_challenge('+12025550123', first_code) <> 'issued' THEN
    RAISE EXCEPTION 'First OTP request was not issued';
  END IF;
  IF issue_sign_in_challenge('+12025550123', second_code) <> 'limited' THEN
    RAISE EXCEPTION 'An unused OTP was replaced before expiry';
  END IF;
  IF verify_sign_in_challenge('+12025550123', first_code) IS NULL THEN
    RAISE EXCEPTION 'First OTP could not be verified';
  END IF;
  IF issue_sign_in_challenge('+12025550123', second_code) <> 'issued' THEN
    RAISE EXCEPTION 'A consumed OTP must be replaceable immediately';
  END IF;
  IF verify_sign_in_challenge('+12025550123', first_code) IS NOT NULL THEN
    RAISE EXCEPTION 'The previous OTP was still valid';
  END IF;
  IF issue_sign_in_challenge('+12025550123', first_code) <> 'limited' THEN
    RAISE EXCEPTION 'A new unused OTP must retain its expiry restriction';
  END IF;
  IF verify_sign_in_challenge('+12025550123', second_code) IS NULL THEN
    RAISE EXCEPTION 'The replacement OTP could not be verified';
  END IF;
END
$$;
ROLLBACK;
