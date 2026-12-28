SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path=ev_ferry,pg_catalog;

CREATE OR REPLACE FUNCTION can_read_company(company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
  SELECT has_role('root_admin') OR EXISTS (
    SELECT FROM company_hr_memberships h JOIN companies c ON c.id=h.company_id
    WHERE h.company_id=company AND h.account_id=actor_id() AND h.revoked_at IS NULL AND c.retired_at IS NULL
  )
$$;

CREATE FUNCTION create_company(company_code text, company_name text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
DECLARE result uuid;
BEGIN
  IF NOT has_role('root_admin') THEN RAISE insufficient_privilege; END IF;
  IF nullif(btrim(company_code),'') IS NULL OR nullif(btrim(company_name),'') IS NULL THEN
    RAISE EXCEPTION 'Company code and name are required' USING ERRCODE='22023';
  END IF;
  INSERT INTO companies (code,name) VALUES (btrim(company_code),btrim(company_name)) RETURNING id INTO result;
  RETURN result;
END
$$;

CREATE FUNCTION update_company(company uuid, company_code text, company_name text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
  IF NOT has_role('root_admin') THEN RAISE insufficient_privilege; END IF;
  IF (company_code IS NULL AND company_name IS NULL) OR btrim(company_code)='' OR btrim(company_name)='' THEN
    RAISE EXCEPTION 'Provide nonempty company fields' USING ERRCODE='22023';
  END IF;
  UPDATE companies SET code=coalesce(btrim(company_code),code),name=coalesce(btrim(company_name),name)
  WHERE id=company AND retired_at IS NULL;
  RETURN FOUND;
END
$$;

CREATE FUNCTION company_service_blockers(company uuid) RETURNS jsonb
LANGUAGE sql VOLATILE SET search_path=pg_catalog,ev_ferry AS $$
  SELECT jsonb_build_object(
    'currentOrFutureMemberships',(SELECT count(*) FROM company_ferry_memberships m
      WHERE m.company_id=company AND m.cancelled_at IS NULL AND m.effective && daterange(local_service_date(),NULL,'[)')),
    'confirmedSponsoredBookings',(SELECT count(*) FROM bookings b
      JOIN company_ferry_memberships m ON m.id=b.sponsoring_membership_id
      JOIN departures d ON d.id=b.departure_id
      WHERE m.company_id=company AND b.status='confirmed' AND d.status IN ('draft','published','running')
        AND NOT EXISTS(SELECT FROM rides r WHERE r.booking_id=b.id)),
    'activeCoveredRides',(SELECT count(*) FROM rides r
      JOIN company_ferry_memberships m ON m.id=r.sponsoring_membership_id
      JOIN departures d ON d.id=r.departure_id
      WHERE m.company_id=company AND d.status='running' AND r.dropped_off_at IS NULL AND r.confirmed_offboard_at IS NULL)
  )
$$;

CREATE FUNCTION company_retirement_blockers(company uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
  IF NOT has_role('root_admin') THEN RAISE insufficient_privilege; END IF;
  RETURN company_service_blockers(company);
END
$$;

CREATE FUNCTION guard_company_retirement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
DECLARE blockers jsonb;
BEGIN
  blockers:=company_service_blockers(OLD.id);
  IF EXISTS(SELECT FROM jsonb_each_text(blockers) counts WHERE value::bigint>0) THEN
    RAISE EXCEPTION 'Resolve the company''s active ferry service before retirement.'
      USING ERRCODE='23514', CONSTRAINT='company_has_active_service', DETAIL=blockers::text;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER company_retirement_guard BEFORE UPDATE OF retired_at ON companies
FOR EACH ROW WHEN (OLD.retired_at IS NULL AND NEW.retired_at IS NOT NULL)
EXECUTE FUNCTION guard_company_retirement();

-- Share-lock the company before admitting newly active obligations. Retirement's row update
-- conflicts with this lock, and checks blockers after acquiring the row.
CREATE FUNCTION lock_active_company_for_service(company uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
  PERFORM FROM companies WHERE id=company AND retired_at IS NULL FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Company is retired or unavailable' USING ERRCODE='23514',CONSTRAINT='company_unavailable';
  END IF;
END
$$;

CREATE FUNCTION guard_company_service() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
DECLARE company uuid;
BEGIN
  IF TG_TABLE_NAME='company_ferry_memberships' THEN
    IF NEW.cancelled_at IS NULL AND NEW.effective && daterange(local_service_date(),NULL,'[)') THEN
      PERFORM lock_active_company_for_service(NEW.company_id);
    END IF;
  ELSIF TG_TABLE_NAME='ferry_assignments' THEN
    IF NEW.cancelled_at IS NULL AND NEW.effective && daterange(local_service_date(),NULL,'[)') THEN
      SELECT company_id INTO STRICT company FROM company_ferry_memberships WHERE id=NEW.membership_id;
      PERFORM lock_active_company_for_service(company);
    END IF;
  ELSIF TG_TABLE_NAME='bookings' THEN
    IF NEW.sponsoring_membership_id IS NOT NULL AND NEW.status IN ('held','confirmed') THEN
      SELECT company_id INTO STRICT company FROM company_ferry_memberships WHERE id=NEW.sponsoring_membership_id;
      PERFORM lock_active_company_for_service(company);
    END IF;
  ELSIF TG_TABLE_NAME='rides' THEN
    IF NEW.sponsoring_membership_id IS NOT NULL THEN
      SELECT company_id INTO STRICT company FROM company_ferry_memberships WHERE id=NEW.sponsoring_membership_id;
      PERFORM lock_active_company_for_service(company);
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER company_membership_service_guard BEFORE INSERT OR UPDATE OF company_id,effective,cancelled_at ON company_ferry_memberships
FOR EACH ROW EXECUTE FUNCTION guard_company_service();
CREATE TRIGGER company_assignment_service_guard BEFORE INSERT OR UPDATE OF membership_id,effective,cancelled_at ON ferry_assignments
FOR EACH ROW EXECUTE FUNCTION guard_company_service();
CREATE TRIGGER company_booking_service_guard BEFORE INSERT OR UPDATE OF sponsoring_membership_id,status,departure_id ON bookings
FOR EACH ROW EXECUTE FUNCTION guard_company_service();
CREATE TRIGGER company_ride_service_guard BEFORE INSERT ON rides
FOR EACH ROW EXECUTE FUNCTION guard_company_service();

GRANT EXECUTE ON FUNCTION create_company(text,text),update_company(uuid,text,text),
  company_retirement_blockers(uuid) TO ev_ferry_runtime;
