DO $$
BEGIN
  IF current_setting('server_version_num')::integer NOT BETWEEN 170000 AND 179999 THEN
    RAISE EXCEPTION 'EV Ferry migrations target PostgreSQL 17';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ev_ferry_owner') THEN
    CREATE ROLE ev_ferry_owner NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ev_ferry_runtime') THEN
    CREATE ROLE ev_ferry_runtime NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ev_ferry_api') THEN
    CREATE ROLE ev_ferry_api LOGIN;
  END IF;
END
$$;

GRANT ev_ferry_runtime TO ev_ferry_api;
CREATE SCHEMA ev_ferry AUTHORIZATION ev_ferry_owner;
REVOKE ALL ON SCHEMA ev_ferry FROM PUBLIC;
GRANT USAGE ON SCHEMA ev_ferry TO ev_ferry_runtime;

SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path = ev_ferry, pg_catalog;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

CREATE DOMAIN phone_e164 AS text CHECK (VALUE ~ '^\+[1-9][0-9]{7,14}$');
CREATE DOMAIN mmk_amount AS bigint CHECK (VALUE >= 0);
CREATE TYPE platform_role AS ENUM ('root_admin', 'dispatcher');

CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text NOT NULL CHECK (btrim(display_name) <> ''),
  phone phone_e164,
  phone_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  retired_at timestamptz,
  CHECK (phone_verified_at IS NULL OR phone IS NOT NULL)
);
CREATE UNIQUE INDEX accounts_live_phone ON accounts (phone) WHERE retired_at IS NULL;

CREATE TABLE account_roles (
  account_id uuid NOT NULL REFERENCES accounts,
  role platform_role NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  PRIMARY KEY (account_id, role, granted_at),
  CHECK (revoked_at IS NULL OR revoked_at >= granted_at)
);
CREATE UNIQUE INDEX account_roles_active ON account_roles (account_id, role) WHERE revoked_at IS NULL;

CREATE TABLE companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (btrim(code) <> ''),
  name text NOT NULL CHECK (btrim(name) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  retired_at timestamptz
);
CREATE UNIQUE INDEX companies_active_code ON companies (lower(code)) WHERE retired_at IS NULL;

CREATE TABLE riders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL UNIQUE REFERENCES accounts,
  created_at timestamptz NOT NULL DEFAULT now(),
  retired_at timestamptz
);

-- The API sets this value transaction-locally only after authenticating the caller.
CREATE FUNCTION actor_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
  SELECT id FROM accounts
  WHERE id = CASE WHEN pg_input_is_valid(current_setting('ev_ferry.account_id', true), 'uuid')
                  THEN current_setting('ev_ferry.account_id', true)::uuid END
    AND retired_at IS NULL
$$;

CREATE FUNCTION has_role(required_role platform_role) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
  SELECT EXISTS (
    SELECT FROM account_roles
    WHERE account_id = actor_id() AND role = required_role AND revoked_at IS NULL
  )
$$;

ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE riders ENABLE ROW LEVEL SECURITY;

CREATE POLICY accounts_read ON accounts FOR SELECT
  USING (id = actor_id() OR has_role('root_admin'));
CREATE POLICY account_roles_read ON account_roles FOR SELECT
  USING (account_id = actor_id() OR has_role('root_admin'));
CREATE POLICY companies_read ON companies FOR SELECT USING (has_role('root_admin'));
CREATE POLICY riders_read ON riders FOR SELECT
  USING (account_id = actor_id() OR has_role('root_admin'));

GRANT EXECUTE ON FUNCTION actor_id(), has_role(platform_role) TO ev_ferry_runtime;
GRANT SELECT ON accounts, account_roles, companies, riders TO ev_ferry_runtime;
