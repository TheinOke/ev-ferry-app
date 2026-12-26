SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path = ev_ferry, pg_catalog;

ALTER TABLE drivers ADD COLUMN license_number text, ADD COLUMN license_expiry_date date;
ALTER TABLE accounts ADD COLUMN session_version integer NOT NULL DEFAULT 0 CHECK (session_version >= 0);
CREATE INDEX weekly_departures_active_driver ON weekly_departures (default_driver_id) WHERE retired_at IS NULL;

CREATE FUNCTION driver_has_departure(driver uuid, running_only boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, ev_ferry AS $$
  SELECT EXISTS (
    SELECT FROM departure_assignments a JOIN departures d ON d.id = a.departure_id
    WHERE a.driver_id = driver AND a.superseded_at IS NULL
      AND (d.status = 'running' OR (NOT running_only AND d.status IN ('draft', 'published')))
  )
$$;

CREATE FUNCTION driver_retirement_locked(driver uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, ev_ferry AS $$
  SELECT driver_has_departure(driver) OR EXISTS (
    SELECT FROM weekly_departures WHERE default_driver_id = driver AND retired_at IS NULL
  )
$$;

CREATE FUNCTION guard_driver_changes() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
BEGIN
  IF OLD.available AND NOT NEW.available AND driver_has_departure(OLD.id, true) THEN
    RAISE EXCEPTION 'Replace the driver on running departures before changing availability'
      USING ERRCODE = '23514', CONSTRAINT = 'driver_running_departure';
  END IF;
  IF OLD.retired_at IS NULL AND NEW.retired_at IS NOT NULL AND driver_retirement_locked(OLD.id) THEN
    RAISE EXCEPTION 'Reassign active departures and weekly timetables before retiring this driver'
      USING ERRCODE = '23514', CONSTRAINT = 'driver_has_active_assignments';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER driver_change_guard BEFORE UPDATE OF available, retired_at ON drivers
FOR EACH ROW EXECUTE FUNCTION guard_driver_changes();

CREATE FUNCTION require_available_driver(driver uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
BEGIN
  PERFORM FROM drivers d JOIN accounts a ON a.id = d.account_id
    WHERE d.id = driver AND d.available AND d.retired_at IS NULL AND a.retired_at IS NULL FOR SHARE OF d;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'New assignments require an available, active driver'
      USING ERRCODE = '23514', CONSTRAINT = 'assignment_requires_available_driver';
  END IF;
END
$$;

CREATE FUNCTION guard_weekly_driver_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
BEGIN
  IF NEW.retired_at IS NULL THEN
    IF TG_OP = 'INSERT' THEN
      PERFORM require_available_driver(NEW.default_driver_id);
    ELSIF NEW.default_driver_id IS DISTINCT FROM OLD.default_driver_id OR OLD.retired_at IS NOT NULL THEN
      PERFORM require_available_driver(NEW.default_driver_id);
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER weekly_driver_assignment_guard BEFORE INSERT OR UPDATE OF default_driver_id, retired_at ON weekly_departures
FOR EACH ROW EXECUTE FUNCTION guard_weekly_driver_assignment();

CREATE FUNCTION guard_departure_driver_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
BEGIN
  IF NEW.superseded_at IS NULL THEN
    IF TG_OP = 'INSERT' THEN
      PERFORM require_available_driver(NEW.driver_id);
    ELSIF NEW.driver_id IS DISTINCT FROM OLD.driver_id OR NEW.departure_id IS DISTINCT FROM OLD.departure_id OR OLD.superseded_at IS NOT NULL THEN
      PERFORM require_available_driver(NEW.driver_id);
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER departure_driver_assignment_guard BEFORE INSERT OR UPDATE OF driver_id, departure_id, superseded_at ON departure_assignments
FOR EACH ROW EXECUTE FUNCTION guard_departure_driver_assignment();

CREATE FUNCTION guard_departure_driver_status() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
DECLARE assignment record;
BEGIN
  FOR assignment IN SELECT DISTINCT driver_id FROM departure_assignments
    WHERE departure_id = NEW.id AND superseded_at IS NULL ORDER BY driver_id LOOP
    PERFORM require_available_driver(assignment.driver_id);
  END LOOP;
  RETURN NEW;
END
$$;
CREATE TRIGGER departure_driver_status_guard BEFORE UPDATE OF status ON departures
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND
  (NEW.status = 'running' OR (OLD.status IN ('completed', 'cancelled') AND NEW.status IN ('draft', 'published'))))
EXECUTE FUNCTION guard_departure_driver_status();

-- Narrow management functions avoid granting dispatchers general account access.
CREATE FUNCTION driver_records() RETURNS TABLE (
  id uuid, account_id uuid, full_name text, phone text, license_number text,
  license_expiry_date text, available boolean, retirement_locked boolean, retired_at timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  RETURN QUERY SELECT d.id, d.account_id, a.display_name, a.phone::text,
    d.license_number, to_char(d.license_expiry_date, 'YYYY-MM-DD'), d.available,
    driver_retirement_locked(d.id), d.retired_at
    FROM drivers d JOIN accounts a ON a.id = d.account_id;
END
$$;

CREATE FUNCTION register_driver(full_name text, driver_phone phone_e164, licence text, expiry date, is_available boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
DECLARE account uuid; result uuid;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  IF driver_phone IS NULL THEN RAISE EXCEPTION 'Phone required' USING ERRCODE = '22023'; END IF;
  INSERT INTO accounts (display_name, phone) VALUES (full_name, driver_phone) RETURNING id INTO account;
  INSERT INTO drivers (account_id, license_number, license_expiry_date, available)
    VALUES (account, licence, expiry, is_available) RETURNING id INTO result;
  RETURN result;
END
$$;

CREATE FUNCTION update_driver(driver uuid, changes jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
DECLARE target drivers;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO target FROM drivers WHERE id = driver AND retired_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF changes ? 'fullName' THEN
    UPDATE accounts SET display_name = changes->>'fullName' WHERE id = target.account_id;
  END IF;
  UPDATE drivers SET
    license_number = CASE WHEN changes ? 'licenseNumber' THEN changes->>'licenseNumber' ELSE license_number END,
    license_expiry_date = CASE WHEN changes ? 'licenseExpiryDate' THEN (changes->>'licenseExpiryDate')::date ELSE license_expiry_date END,
    available = CASE WHEN changes ? 'available' THEN (changes->>'available')::boolean ELSE available END
    WHERE id = driver;
  RETURN true;
END
$$;

CREATE FUNCTION change_driver_phone(driver uuid, new_phone phone_e164) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
DECLARE target drivers; existing accounts;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  IF new_phone IS NULL THEN RAISE EXCEPTION 'Phone required' USING ERRCODE = '22023'; END IF;
  SELECT * INTO target FROM drivers WHERE id = driver AND retired_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO existing FROM accounts WHERE id = target.account_id AND retired_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT has_role('root_admin') AND (
    EXISTS (SELECT FROM account_roles WHERE account_id = target.account_id AND revoked_at IS NULL)
    OR EXISTS (SELECT FROM company_hr_memberships WHERE account_id = target.account_id AND revoked_at IS NULL)
    OR EXISTS (SELECT FROM riders WHERE account_id = target.account_id AND retired_at IS NULL)
  ) THEN RAISE insufficient_privilege; END IF;
  IF existing.phone = new_phone THEN RETURN true; END IF;
  IF driver_has_departure(driver, true) THEN
    RAISE EXCEPTION 'Replace the driver on running departures before changing phone number'
      USING ERRCODE = '23514', CONSTRAINT = 'driver_running_departure';
  END IF;
  UPDATE accounts SET phone = new_phone, phone_verified_at = NULL, session_version = session_version + 1
    WHERE id = target.account_id;
  DELETE FROM sign_in_challenges WHERE account_id = target.account_id;
  RETURN true;
END
$$;

GRANT EXECUTE ON FUNCTION driver_records(), register_driver(text, phone_e164, text, date, boolean),
  update_driver(uuid, jsonb), change_driver_phone(uuid, phone_e164) TO ev_ferry_runtime;

-- The version captured when verifying the OTP is signed into the access token.
CREATE OR REPLACE FUNCTION account_access(account uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
  SELECT sign_in_access(phone) || jsonb_build_object('sessionVersion', session_version)
  FROM accounts WHERE id = account AND retired_at IS NULL
$$;

CREATE OR REPLACE FUNCTION issue_sign_in_challenge(phone_number phone_e164, digest bytea) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
DECLARE account uuid;
BEGIN
  SELECT id INTO account FROM accounts WHERE phone = phone_number AND retired_at IS NULL FOR UPDATE;
  IF account IS NULL OR sign_in_access(phone_number) IS NULL THEN RETURN 'ineligible'; END IF;
  INSERT INTO sign_in_challenges AS current_challenge (phone, account_id, code_digest, expires_at)
  VALUES (phone_number, account, digest, clock_timestamp() + interval '5 minutes')
  ON CONFLICT (phone) DO UPDATE SET account_id = EXCLUDED.account_id, code_digest = EXCLUDED.code_digest,
    expires_at = clock_timestamp() + interval '5 minutes', attempts = 0, consumed_at = NULL
  WHERE current_challenge.expires_at <= clock_timestamp() OR current_challenge.consumed_at IS NOT NULL;
  IF FOUND THEN RETURN 'issued'; END IF;
  RETURN 'limited';
END
$$;

CREATE OR REPLACE FUNCTION verify_sign_in_challenge(phone_number phone_e164, digest bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
DECLARE account uuid; verified_account uuid; access jsonb;
BEGIN
  SELECT id INTO account FROM accounts WHERE phone = phone_number AND retired_at IS NULL FOR UPDATE;
  IF account IS NULL THEN RETURN NULL; END IF;
  UPDATE sign_in_challenges SET attempts = attempts + 1,
    consumed_at = CASE WHEN code_digest = digest THEN clock_timestamp() END
  WHERE phone = phone_number AND account_id = account AND expires_at > clock_timestamp()
    AND consumed_at IS NULL AND attempts < 5
  RETURNING CASE WHEN consumed_at IS NOT NULL THEN account_id END INTO verified_account;
  IF verified_account IS NULL THEN RETURN NULL; END IF;
  access := account_access(account);
  IF access IS NULL THEN RETURN NULL; END IF;
  UPDATE accounts SET phone_verified_at = clock_timestamp() WHERE id = account AND phone_verified_at IS NULL;
  RETURN access;
END
$$;
