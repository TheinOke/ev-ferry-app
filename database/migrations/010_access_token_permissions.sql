SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path = ev_ferry, pg_catalog;

CREATE FUNCTION account_access(account uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
  SELECT sign_in_access(phone) FROM accounts WHERE id = account AND retired_at IS NULL
$$;

GRANT EXECUTE ON FUNCTION account_access(uuid) TO ev_ferry_runtime;
