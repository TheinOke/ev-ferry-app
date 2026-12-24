SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path = ev_ferry, pg_catalog;

CREATE TABLE revoked_access_tokens (
  account_id uuid NOT NULL,
  token_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (account_id, token_id)
);
CREATE INDEX revoked_access_tokens_expiry ON revoked_access_tokens (expires_at);

CREATE FUNCTION is_access_token_revoked(account uuid, token text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
  SELECT EXISTS (SELECT FROM revoked_access_tokens WHERE account_id = account AND token_id = token)
$$;

CREATE FUNCTION revoke_access_token(account uuid, token text, expiry timestamptz) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
BEGIN
  DELETE FROM revoked_access_tokens WHERE expires_at <= clock_timestamp();
  IF expiry > clock_timestamp() THEN
    INSERT INTO revoked_access_tokens (account_id, token_id, expires_at) VALUES (account, token, expiry)
    ON CONFLICT DO NOTHING;
  END IF;
END
$$;

GRANT EXECUTE ON FUNCTION is_access_token_revoked(uuid, text), revoke_access_token(uuid, text, timestamptz) TO ev_ferry_runtime;
