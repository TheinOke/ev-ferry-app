SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path = ev_ferry, pg_catalog;

CREATE TABLE sign_in_challenges (
  phone phone_e164 PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  code_digest bytea NOT NULL CHECK (octet_length(code_digest) = 32),
  expires_at timestamptz NOT NULL,
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  consumed_at timestamptz
);

CREATE FUNCTION sign_in_access(phone_number phone_e164) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, ev_ferry
AS $$
  SELECT jsonb_build_object('sub', a.id, 'roles', roles.names, 'companyAccess',
    jsonb_build_object('all', 'root_admin' = ANY(roles.names), 'companyIds', hr.company_ids))
  FROM accounts a
  CROSS JOIN LATERAL (
    SELECT ARRAY(SELECT h.company_id FROM company_hr_memberships h JOIN companies c ON c.id = h.company_id
                 WHERE h.account_id = a.id AND h.revoked_at IS NULL AND c.retired_at IS NULL
                 ORDER BY h.company_id) AS company_ids
  ) hr
  CROSS JOIN LATERAL (
    SELECT ARRAY(
      SELECT r.role::text FROM account_roles r WHERE r.account_id = a.id AND r.revoked_at IS NULL
      UNION ALL SELECT 'company_hr' WHERE cardinality(hr.company_ids) > 0
      UNION ALL SELECT 'rider' WHERE EXISTS (SELECT FROM riders r WHERE r.account_id = a.id AND r.retired_at IS NULL)
      UNION ALL SELECT 'driver' WHERE EXISTS (SELECT FROM drivers d WHERE d.account_id = a.id AND d.retired_at IS NULL)
      ORDER BY 1
    ) AS names
  ) roles
  WHERE a.phone = phone_number AND a.retired_at IS NULL AND cardinality(roles.names) > 0
$$;

CREATE FUNCTION issue_sign_in_challenge(phone_number phone_e164, digest bytea) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE account uuid := (sign_in_access(phone_number)->>'sub')::uuid;
BEGIN
  IF account IS NULL THEN RETURN 'ineligible'; END IF;
  INSERT INTO sign_in_challenges AS current_challenge (phone, account_id, code_digest, expires_at)
  VALUES (phone_number, account, digest, clock_timestamp() + interval '5 minutes')
  ON CONFLICT (phone) DO UPDATE SET account_id = EXCLUDED.account_id, code_digest = EXCLUDED.code_digest,
    expires_at = clock_timestamp() + interval '5 minutes', attempts = 0, consumed_at = NULL
  WHERE current_challenge.expires_at <= clock_timestamp();
  IF FOUND THEN RETURN 'issued'; END IF;
  RETURN 'limited';
END
$$;

CREATE FUNCTION verify_sign_in_challenge(phone_number phone_e164, digest bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE verified_account uuid; access jsonb;
BEGIN
  UPDATE sign_in_challenges SET attempts = attempts + 1,
    consumed_at = CASE WHEN code_digest = digest THEN clock_timestamp() END
  WHERE phone = phone_number AND expires_at > clock_timestamp() AND consumed_at IS NULL AND attempts < 5
  RETURNING CASE WHEN consumed_at IS NOT NULL THEN account_id END INTO verified_account;
  IF verified_account IS NULL THEN RETURN NULL; END IF;

  access := sign_in_access(phone_number);
  IF access->>'sub' = verified_account::text THEN RETURN access; END IF;
  RETURN NULL;
END
$$;

GRANT EXECUTE ON FUNCTION issue_sign_in_challenge(phone_e164, bytea),
  verify_sign_in_challenge(phone_e164, bytea) TO ev_ferry_runtime;
