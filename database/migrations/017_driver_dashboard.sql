SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path = ev_ferry, pg_catalog;

-- Expose assignment state to the dashboard while keeping account permissions narrow.
CREATE FUNCTION driver_management_records() RETURNS TABLE (
  id uuid, account_id uuid, full_name text, phone text, license_number text,
  available boolean, retirement_locked boolean, running_assignment_locked boolean,
  phone_change_allowed boolean, retired_at timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  RETURN QUERY SELECT d.id, d.account_id, d.full_name, d.phone, d.license_number,
    d.available, d.retirement_locked, driver_has_departure(d.id, true),
    a.retired_at IS NULL AND (has_role('root_admin') OR NOT (
      EXISTS (SELECT FROM account_roles r WHERE r.account_id = d.account_id AND r.revoked_at IS NULL)
      OR EXISTS (SELECT FROM company_hr_memberships h WHERE h.account_id = d.account_id AND h.revoked_at IS NULL)
      OR EXISTS (SELECT FROM riders r WHERE r.account_id = d.account_id AND r.retired_at IS NULL)
    )), d.retired_at
    FROM driver_records() d JOIN accounts a ON a.id = d.account_id;
END
$$;

GRANT EXECUTE ON FUNCTION driver_management_records() TO ev_ferry_runtime;
