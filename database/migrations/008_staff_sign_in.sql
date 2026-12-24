SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path = ev_ferry, pg_catalog;

-- Run as the database owner to provision staff before they can sign in.
CREATE FUNCTION provision_staff_account(staff_name text, staff_phone phone_e164,
                                        staff_role text, staff_company uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE staff_account uuid;
BEGIN
  IF staff_phone IS NULL OR staff_name IS NULL OR btrim(staff_name) = '' THEN
    RAISE EXCEPTION 'A staff name and phone number are required' USING ERRCODE = '22023';
  END IF;
  CASE staff_role
    WHEN 'root_admin', 'dispatcher' THEN
      IF staff_company IS NOT NULL THEN
        RAISE EXCEPTION 'Platform staff roles do not take a company' USING ERRCODE = '22023';
      END IF;
    WHEN 'company_hr' THEN
      PERFORM FROM companies WHERE id = staff_company AND retired_at IS NULL FOR SHARE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Company HR requires an active company' USING ERRCODE = '22023';
      END IF;
    ELSE
      RAISE EXCEPTION 'Unknown staff role' USING ERRCODE = '22023';
  END CASE;

  INSERT INTO accounts (display_name, phone) VALUES (btrim(staff_name), staff_phone)
  ON CONFLICT (phone) WHERE retired_at IS NULL DO NOTHING RETURNING id INTO staff_account;
  IF staff_account IS NULL THEN
    SELECT id INTO STRICT staff_account FROM accounts WHERE phone = staff_phone AND retired_at IS NULL FOR SHARE;
  END IF;

  IF staff_role = 'company_hr' THEN
    INSERT INTO company_hr_memberships (account_id, company_id) VALUES (staff_account, staff_company)
    ON CONFLICT (account_id, company_id) WHERE revoked_at IS NULL DO NOTHING;
  ELSE
    INSERT INTO account_roles (account_id, role) VALUES (staff_account, staff_role::platform_role)
    ON CONFLICT (account_id, role) WHERE revoked_at IS NULL DO NOTHING;
  END IF;
  RETURN staff_account;
END
$$;

-- The unauthenticated caller can check only eligibility for the supplied phone.
CREATE FUNCTION can_request_sign_in(phone_number phone_e164) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
  SELECT EXISTS (
    SELECT FROM accounts a WHERE a.phone = phone_number AND a.retired_at IS NULL
      AND (EXISTS (SELECT FROM account_roles r WHERE r.account_id = a.id AND r.revoked_at IS NULL)
        OR EXISTS (SELECT FROM company_hr_memberships h JOIN companies c ON c.id = h.company_id
                   WHERE h.account_id = a.id AND h.revoked_at IS NULL AND c.retired_at IS NULL)
        OR EXISTS (SELECT FROM riders r WHERE r.account_id = a.id AND r.retired_at IS NULL)
        OR EXISTS (SELECT FROM drivers d WHERE d.account_id = a.id AND d.retired_at IS NULL))
  ) OR EXISTS (
    SELECT FROM company_ferry_memberships m JOIN companies c ON c.id = m.company_id
    WHERE m.registered_phone = phone_number AND m.rider_id IS NULL AND m.cancelled_at IS NULL
      AND m.effective @> local_service_date() AND c.retired_at IS NULL
  )
$$;

ALTER TABLE buses ENABLE ROW LEVEL SECURITY;
CREATE POLICY buses_read ON buses FOR SELECT USING (is_dispatch());
GRANT SELECT ON buses TO ev_ferry_runtime;

DO $$
DECLARE asset text;
BEGIN
  FOREACH asset IN ARRAY ARRAY['buses', 'drivers', 'lines', 'stops', 'service_windows', 'route_patterns'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', asset);
    IF asset NOT IN ('buses', 'drivers') THEN
      EXECUTE format('CREATE POLICY timetable_read ON %I FOR SELECT USING (true)', asset);
    END IF;
    EXECUTE format('CREATE POLICY dispatch_create ON %I FOR INSERT WITH CHECK (is_dispatch())', asset);
    EXECUTE format('CREATE POLICY dispatch_edit ON %I FOR UPDATE USING (is_dispatch() AND retired_at IS NULL)', asset);
  END LOOP;
END
$$;

GRANT INSERT (fleet_number, seat_capacity, available), UPDATE (fleet_number, seat_capacity, available) ON buses TO ev_ferry_runtime;
GRANT INSERT (account_id, available), UPDATE (available) ON drivers TO ev_ferry_runtime;
GRANT INSERT (code, name), UPDATE (code, name) ON lines TO ev_ferry_runtime;
GRANT INSERT (name, latitude, longitude), UPDATE (name, latitude, longitude) ON stops TO ev_ferry_runtime;
GRANT INSERT (line_id, kind, starts_at, ends_at), UPDATE (starts_at, ends_at) ON service_windows TO ev_ferry_runtime;
GRANT INSERT (service_window_id, version) ON route_patterns TO ev_ferry_runtime;

ALTER TABLE route_stops ENABLE ROW LEVEL SECURITY;
CREATE POLICY route_stops_read ON route_stops FOR SELECT USING (true);
CREATE POLICY route_stops_edit ON route_stops FOR ALL
  USING (is_dispatch() AND EXISTS (SELECT FROM route_patterns p WHERE p.id = route_pattern_id AND p.retired_at IS NULL)
    AND NOT EXISTS (SELECT FROM departures d WHERE d.route_pattern_id = route_stops.route_pattern_id));
GRANT INSERT (route_pattern_id, stop_id, position), UPDATE (stop_id, position), DELETE ON route_stops TO ev_ferry_runtime;

CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON service_windows
FOR EACH ROW EXECUTE FUNCTION audit_operator_change();
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON route_stops
FOR EACH ROW EXECUTE FUNCTION audit_operator_change();

CREATE FUNCTION cancel_ferry_membership(membership uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
BEGIN
  UPDATE company_ferry_memberships SET cancelled_at = statement_timestamp()
  WHERE id = membership AND cancelled_at IS NULL AND can_manage_company(company_id);
  RETURN FOUND;
END
$$;

CREATE FUNCTION cancel_ferry_assignment(assignment uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
BEGIN
  UPDATE ferry_assignments f SET cancelled_at = statement_timestamp()
  FROM company_ferry_memberships m
  WHERE f.id = assignment AND f.membership_id = m.id AND f.cancelled_at IS NULL
    AND can_manage_company(m.company_id);
  RETURN FOUND;
END
$$;

CREATE FUNCTION company_ride_history(company uuid, report_period text)
RETURNS TABLE (ride_id uuid, rider_id uuid, departure_id uuid, boarded_at timestamptz,
               pickup_stop text, dropped_off_at timestamptz, dropoff_stop text)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE local_start timestamp;
BEGIN
  IF NOT can_read_company(company) THEN RAISE insufficient_privilege; END IF;
  local_start := CASE report_period
    WHEN 'today' THEN local_service_date()::timestamp
    WHEN 'week' THEN date_trunc('week', local_service_date()::timestamp)
    WHEN 'month' THEN date_trunc('month', local_service_date()::timestamp)
  END;
  IF local_start IS NULL THEN
    RAISE EXCEPTION 'Report period must be today, week, or month' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT r.id, r.rider_id, r.departure_id, r.boarded_at, pickup.name, r.dropped_off_at, dropoff.name
    FROM rides r JOIN company_ferry_memberships m ON m.id = r.sponsoring_membership_id
    JOIN departure_stops pickup_event ON pickup_event.id = r.pickup_stop_id
    JOIN stops pickup ON pickup.id = pickup_event.stop_id
    LEFT JOIN departure_stops dropoff_event ON dropoff_event.id = r.actual_dropoff_stop_id
    LEFT JOIN stops dropoff ON dropoff.id = dropoff_event.stop_id
    WHERE m.company_id = company AND r.boarded_at >= (local_start AT TIME ZONE 'Asia/Yangon')
      AND r.boarded_at <= statement_timestamp()
    ORDER BY r.boarded_at DESC, r.id;
END
$$;

GRANT EXECUTE ON FUNCTION can_request_sign_in(phone_e164), cancel_ferry_membership(uuid),
  cancel_ferry_assignment(uuid), company_ride_history(uuid, text), local_service_date(timestamptz) TO ev_ferry_runtime;
