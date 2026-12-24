SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path = ev_ferry, pg_catalog;

CREATE OR REPLACE FUNCTION issue_sign_in_challenge(phone_number phone_e164, digest bytea) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE account uuid := (sign_in_access(phone_number)->>'sub')::uuid;
BEGIN
  IF account IS NULL THEN RETURN 'ineligible'; END IF;
  INSERT INTO sign_in_challenges AS current_challenge (phone, account_id, code_digest, expires_at)
  VALUES (phone_number, account, digest, clock_timestamp() + interval '5 minutes')
  ON CONFLICT (phone) DO UPDATE SET account_id = EXCLUDED.account_id, code_digest = EXCLUDED.code_digest,
    expires_at = clock_timestamp() + interval '5 minutes', attempts = 0, consumed_at = NULL
  WHERE current_challenge.expires_at <= clock_timestamp() OR current_challenge.consumed_at IS NOT NULL;
  IF FOUND THEN RETURN 'issued'; END IF;
  RETURN 'limited';
END
$$;
