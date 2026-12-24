SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path = ev_ferry, pg_catalog;

CREATE TABLE company_hr_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies,
  account_id uuid NOT NULL REFERENCES accounts,
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  CHECK (revoked_at IS NULL OR revoked_at >= granted_at)
);
CREATE UNIQUE INDEX company_hr_active ON company_hr_memberships (account_id, company_id)
  WHERE revoked_at IS NULL;

CREATE TABLE company_ferry_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies,
  rider_id uuid REFERENCES riders,
  registered_phone phone_e164 NOT NULL,
  effective daterange NOT NULL,
  linked_at timestamptz,
  off_peak_approved boolean NOT NULL DEFAULT false,
  approval_history jsonb NOT NULL DEFAULT '[]',
  cancelled_at timestamptz,
  CHECK (NOT isempty(effective) AND NOT lower_inf(effective)),
  CHECK ((rider_id IS NULL) = (linked_at IS NULL)),
  EXCLUDE USING gist (rider_id WITH =, effective WITH &&)
    WHERE (rider_id IS NOT NULL AND cancelled_at IS NULL),
  EXCLUDE USING gist ((registered_phone::text) WITH =, effective WITH &&)
    WHERE (rider_id IS NULL AND cancelled_at IS NULL),
  UNIQUE (id, rider_id)
);
CREATE INDEX ferry_membership_roster ON company_ferry_memberships (company_id, rider_id);
CREATE INDEX ferry_membership_phone_pending ON company_ferry_memberships (registered_phone)
  WHERE rider_id IS NULL AND cancelled_at IS NULL;

CREATE TABLE ferry_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  membership_id uuid NOT NULL REFERENCES company_ferry_memberships,
  service_window_id uuid NOT NULL,
  kind service_kind NOT NULL CHECK (kind IN ('morning', 'evening')),
  pickup_stop_id uuid NOT NULL REFERENCES stops,
  dropoff_stop_id uuid NOT NULL REFERENCES stops,
  effective daterange NOT NULL,
  cancelled_at timestamptz,
  CHECK (pickup_stop_id <> dropoff_stop_id),
  CHECK (NOT isempty(effective) AND NOT lower_inf(effective)),
  FOREIGN KEY (service_window_id, kind) REFERENCES service_windows (id, kind),
  UNIQUE (id, membership_id),
  EXCLUDE USING gist (membership_id WITH =, kind WITH =, effective WITH &&)
    WHERE (cancelled_at IS NULL)
);
CREATE INDEX ferry_assignments_window ON ferry_assignments (service_window_id) WHERE cancelled_at IS NULL;

CREATE FUNCTION local_service_date(at_time timestamptz DEFAULT now()) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$ SELECT (at_time AT TIME ZONE 'Asia/Yangon')::date $$;

CREATE FUNCTION can_read_company(company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
  SELECT has_role('root_admin') OR EXISTS (
    SELECT FROM company_hr_memberships
    WHERE company_id = company AND account_id = actor_id() AND revoked_at IS NULL
  )
$$;

CREATE FUNCTION can_manage_company(company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
  SELECT can_read_company(company) AND EXISTS (SELECT FROM companies WHERE id = company AND retired_at IS NULL)
$$;

CREATE FUNCTION own_rider() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$ SELECT id FROM riders WHERE account_id = actor_id() AND retired_at IS NULL $$;

CREATE FUNCTION can_read_membership(membership uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
  SELECT EXISTS (
    SELECT FROM company_ferry_memberships
    WHERE id = membership AND (can_read_company(company_id) OR rider_id = own_rider())
  )
$$;

CREATE FUNCTION register_ferry_member(company uuid, phone_number phone_e164, effective_dates daterange)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE result uuid;
BEGIN
  IF NOT can_manage_company(company) THEN RAISE insufficient_privilege; END IF;
  INSERT INTO company_ferry_memberships (company_id, registered_phone, effective)
  VALUES (company, phone_number, effective_dates) RETURNING id INTO result;
  RETURN result;
END
$$;

CREATE FUNCTION claim_ferry_membership() RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE member_id uuid; verified_phone phone_e164;
BEGIN
  IF own_rider() IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT phone INTO verified_phone FROM accounts WHERE id = actor_id() AND phone_verified_at IS NOT NULL;
  IF verified_phone IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT m.id INTO member_id FROM company_ferry_memberships m
  JOIN companies c ON c.id = m.company_id
  WHERE registered_phone = verified_phone AND m.rider_id IS NULL AND cancelled_at IS NULL
    AND effective @> local_service_date() AND c.retired_at IS NULL FOR UPDATE OF m;
  IF NOT FOUND THEN
    SELECT id INTO member_id FROM company_ferry_memberships
    WHERE rider_id = own_rider() AND effective @> local_service_date() AND cancelled_at IS NULL;
    RETURN member_id;
  END IF;
  UPDATE company_ferry_memberships SET rider_id = own_rider(), linked_at = now() WHERE id = member_id;
  RETURN member_id;
END
$$;

CREATE FUNCTION set_off_peak_approval(membership uuid, approved boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
BEGIN
  UPDATE company_ferry_memberships
  SET off_peak_approved = approved,
      approval_history = approval_history || jsonb_build_array(
        jsonb_build_object('approved', approved, 'actor', actor_id(), 'at', statement_timestamp()))
  WHERE id = membership AND can_manage_company(company_id) AND cancelled_at IS NULL;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
END
$$;

CREATE FUNCTION assign_ferry(membership uuid, service_window uuid, pickup uuid, dropoff uuid, dates daterange)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE result uuid; window_kind service_kind;
BEGIN
  IF NOT EXISTS (
    SELECT FROM company_ferry_memberships WHERE id = membership AND can_manage_company(company_id)
      AND cancelled_at IS NULL AND effective @> dates
  ) THEN RAISE insufficient_privilege; END IF;
  SELECT kind INTO STRICT window_kind FROM service_windows WHERE id = service_window AND retired_at IS NULL;
  IF NOT EXISTS (
    SELECT FROM route_patterns p
    JOIN route_stops a ON a.route_pattern_id = p.id
    JOIN route_stops b ON b.route_pattern_id = p.id AND b.position > a.position
    JOIN stops sa ON sa.id = a.stop_id AND sa.retired_at IS NULL
    JOIN stops sb ON sb.id = b.stop_id AND sb.retired_at IS NULL
    WHERE p.service_window_id = service_window AND p.retired_at IS NULL
      AND a.stop_id = pickup AND b.stop_id = dropoff
  ) THEN RAISE EXCEPTION 'Pickup must precede drop-off on an active route'; END IF;
  INSERT INTO ferry_assignments (membership_id, service_window_id, kind, pickup_stop_id, dropoff_stop_id, effective)
  VALUES (membership, service_window, window_kind, pickup, dropoff, dates) RETURNING id INTO result;
  RETURN result;
END
$$;

ALTER TABLE company_hr_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_ferry_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE ferry_assignments ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_hr_read ON company_hr_memberships FOR SELECT USING (account_id = actor_id() OR has_role('root_admin'));
CREATE POLICY company_ferry_read ON company_ferry_memberships FOR SELECT USING (can_read_company(company_id) OR rider_id = own_rider());
CREATE POLICY ferry_assignments_read ON ferry_assignments FOR SELECT USING (can_read_membership(membership_id));
ALTER POLICY companies_read ON companies USING (can_read_company(id));

GRANT SELECT ON company_hr_memberships, company_ferry_memberships, ferry_assignments TO ev_ferry_runtime;
GRANT EXECUTE ON FUNCTION can_read_company(uuid), can_manage_company(uuid), own_rider(),
  can_read_membership(uuid), register_ferry_member(uuid, phone_e164, daterange),
  claim_ferry_membership(), set_off_peak_approval(uuid, boolean),
  assign_ferry(uuid, uuid, uuid, uuid, daterange) TO ev_ferry_runtime;
