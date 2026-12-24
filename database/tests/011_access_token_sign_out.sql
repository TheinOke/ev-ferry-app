BEGIN;
SET LOCAL search_path = ev_ferry, pg_catalog;
SET LOCAL ROLE ev_ferry_api;
DO $$
DECLARE account uuid := gen_random_uuid(); another_account uuid := gen_random_uuid();
BEGIN
  IF has_table_privilege('revoked_access_tokens', 'SELECT') OR is_access_token_revoked(account, 'test-token') THEN
    RAISE EXCEPTION 'Revocation storage access is incorrect';
  END IF;
  PERFORM revoke_access_token(account, 'test-token', clock_timestamp() + interval '5 minutes');
  PERFORM revoke_access_token(account, 'test-token', clock_timestamp() + interval '5 minutes');
  IF NOT is_access_token_revoked(account, 'test-token')
     OR is_access_token_revoked(account, 'another-token')
     OR is_access_token_revoked(another_account, 'test-token') THEN
    RAISE EXCEPTION 'Revocation must target only this account and token';
  END IF;
END
$$;
ROLLBACK;
