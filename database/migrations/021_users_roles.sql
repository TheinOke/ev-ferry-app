SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path=ev_ferry,pg_catalog;

ALTER TABLE accounts ADD COLUMN disabled_at timestamptz;

CREATE OR REPLACE FUNCTION actor_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
  SELECT id FROM accounts
  WHERE id=CASE WHEN pg_input_is_valid(current_setting('ev_ferry.account_id',true),'uuid')
    THEN current_setting('ev_ferry.account_id',true)::uuid END
    AND retired_at IS NULL AND disabled_at IS NULL
$$;

-- Keep role derivation shared between OTP sign-in and the account directory.
CREATE FUNCTION account_granted_roles(account uuid) RETURNS text[]
LANGUAGE sql STABLE SET search_path=pg_catalog,ev_ferry AS $$
  SELECT ARRAY(
    SELECT r.role::text FROM account_roles r WHERE r.account_id=account AND r.revoked_at IS NULL
    UNION ALL SELECT 'company_hr' WHERE EXISTS (SELECT FROM company_hr_memberships h JOIN companies c ON c.id=h.company_id
      WHERE h.account_id=account AND h.revoked_at IS NULL AND c.retired_at IS NULL)
    UNION ALL SELECT 'driver' WHERE EXISTS(SELECT FROM drivers d WHERE d.account_id=account AND d.retired_at IS NULL)
    UNION ALL SELECT 'rider' WHERE EXISTS(SELECT FROM riders r WHERE r.account_id=account AND r.retired_at IS NULL)
    ORDER BY 1)
$$;

CREATE OR REPLACE FUNCTION sign_in_access(phone_number phone_e164) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,ev_ferry AS $$
  SELECT jsonb_build_object('sub',a.id,'roles',roles.names,'companyAccess',
    jsonb_build_object('all','root_admin'=ANY(roles.names),'companyIds',hr.company_ids))
  FROM accounts a
  CROSS JOIN LATERAL (SELECT account_granted_roles(a.id) AS names) roles
  CROSS JOIN LATERAL (
    SELECT ARRAY(SELECT h.company_id FROM company_hr_memberships h JOIN companies c ON c.id=h.company_id
      WHERE h.account_id=a.id AND h.revoked_at IS NULL AND c.retired_at IS NULL ORDER BY h.company_id) AS company_ids
  ) hr
  WHERE a.phone=phone_number AND a.retired_at IS NULL AND a.disabled_at IS NULL AND cardinality(roles.names)>0
$$;

CREATE OR REPLACE FUNCTION account_access(account uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
  SELECT sign_in_access(phone)||jsonb_build_object('sessionVersion',session_version)
  FROM accounts WHERE id=account AND retired_at IS NULL AND disabled_at IS NULL
$$;

CREATE OR REPLACE FUNCTION can_request_sign_in(phone_number phone_e164) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
  SELECT sign_in_access(phone_number) IS NOT NULL OR (
    NOT EXISTS(SELECT FROM accounts WHERE phone=phone_number AND retired_at IS NULL AND disabled_at IS NOT NULL)
    AND EXISTS(SELECT FROM company_ferry_memberships m JOIN companies c ON c.id=m.company_id
      WHERE m.registered_phone=phone_number AND m.rider_id IS NULL AND m.cancelled_at IS NULL
        AND m.effective @> local_service_date() AND c.retired_at IS NULL))
$$;

CREATE FUNCTION invalidate_account_sessions(account uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
  UPDATE accounts SET session_version=session_version+1 WHERE id=account;
  DELETE FROM sign_in_challenges WHERE account_id=account;
END
$$;

-- Any staff permission change, including one made by existing provisioning tools, invalidates sessions.
CREATE FUNCTION invalidate_changed_permission() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.revoked_at IS NULL THEN PERFORM invalidate_account_sessions(NEW.account_id); END IF;
  ELSIF TG_OP='DELETE' THEN
    IF OLD.revoked_at IS NULL THEN PERFORM invalidate_account_sessions(OLD.account_id); END IF;
  ELSIF to_jsonb(OLD) IS DISTINCT FROM to_jsonb(NEW) AND (OLD.revoked_at IS NULL OR NEW.revoked_at IS NULL) THEN
    PERFORM invalidate_account_sessions(OLD.account_id);
    IF NEW.account_id<>OLD.account_id THEN PERFORM invalidate_account_sessions(NEW.account_id); END IF;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER account_roles_session_guard AFTER INSERT OR UPDATE OF role,account_id,revoked_at OR DELETE ON account_roles
FOR EACH ROW EXECUTE FUNCTION invalidate_changed_permission();
CREATE TRIGGER hr_membership_session_guard AFTER INSERT OR UPDATE OF company_id,account_id,revoked_at OR DELETE ON company_hr_memberships
FOR EACH ROW EXECUTE FUNCTION invalidate_changed_permission();

CREATE FUNCTION invalidate_company_access_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
DECLARE member record;
BEGIN
  FOR member IN SELECT DISTINCT account_id FROM company_hr_memberships
    WHERE company_id=NEW.id AND revoked_at IS NULL ORDER BY account_id LOOP
    PERFORM invalidate_account_sessions(member.account_id);
  END LOOP;
  RETURN NULL;
END
$$;
CREATE TRIGGER company_access_session_guard AFTER UPDATE OF retired_at ON companies
FOR EACH ROW WHEN ((OLD.retired_at IS NULL) IS DISTINCT FROM (NEW.retired_at IS NULL))
EXECUTE FUNCTION invalidate_company_access_change();

CREATE FUNCTION invalidate_profile_role_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    -- A freshly registered single-role account has no previous sessions to revoke.
    IF NEW.retired_at IS NULL AND cardinality(account_granted_roles(NEW.account_id))>1 THEN
      PERFORM invalidate_account_sessions(NEW.account_id);
    END IF;
  ELSIF TG_OP='DELETE' THEN
    IF OLD.retired_at IS NULL THEN PERFORM invalidate_account_sessions(OLD.account_id); END IF;
  ELSIF OLD.account_id IS DISTINCT FROM NEW.account_id OR
      ((OLD.retired_at IS NULL) IS DISTINCT FROM (NEW.retired_at IS NULL)) THEN
    PERFORM invalidate_account_sessions(OLD.account_id);
    IF OLD.account_id<>NEW.account_id THEN PERFORM invalidate_account_sessions(NEW.account_id); END IF;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER driver_role_session_guard AFTER INSERT OR UPDATE OF retired_at,account_id OR DELETE ON drivers
FOR EACH ROW EXECUTE FUNCTION invalidate_profile_role_change();
CREATE TRIGGER rider_role_session_guard AFTER INSERT OR UPDATE OF retired_at,account_id OR DELETE ON riders
FOR EACH ROW EXECUTE FUNCTION invalidate_profile_role_change();

CREATE FUNCTION another_active_root(account uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,ev_ferry AS $$
 SELECT EXISTS(SELECT FROM accounts a JOIN account_roles r ON r.account_id=a.id
   WHERE a.id<>account AND a.retired_at IS NULL AND a.disabled_at IS NULL AND a.phone IS NOT NULL
     AND r.role='root_admin' AND r.revoked_at IS NULL)
$$;

CREATE FUNCTION ensure_root_protected(account uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
  -- One transaction at a time may remove an active Root grant or deactivate an account.
  PERFORM pg_advisory_xact_lock(874110021);
  IF EXISTS(SELECT FROM account_roles WHERE account_id=account AND role='root_admin' AND revoked_at IS NULL) THEN
    IF actor_id()=account THEN PERFORM schedule_conflict('Root cannot deactivate their own account or remove their own Root access'); END IF;
    IF EXISTS(SELECT FROM accounts WHERE id=account AND disabled_at IS NULL AND retired_at IS NULL)
      AND NOT another_active_root(account) THEN PERFORM schedule_conflict('At least one active Root account must remain'); END IF;
  END IF;
END
$$;

CREATE FUNCTION guard_root_role_removal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
  IF OLD.role='root_admin' AND OLD.revoked_at IS NULL THEN
    IF TG_OP='DELETE' THEN PERFORM ensure_root_protected(OLD.account_id);
    ELSIF NEW.role<>OLD.role OR NEW.revoked_at IS NOT NULL OR NEW.account_id<>OLD.account_id THEN
      PERFORM ensure_root_protected(OLD.account_id);
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER root_role_removal_guard BEFORE UPDATE OF role,revoked_at,account_id OR DELETE ON account_roles
FOR EACH ROW EXECUTE FUNCTION guard_root_role_removal();

CREATE FUNCTION rider_active_bookings(rider uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,ev_ferry AS $$
 SELECT EXISTS(SELECT FROM bookings b JOIN departures d ON d.id=b.departure_id
   WHERE b.rider_id=rider AND d.status IN ('draft','published','running')
     AND (b.status='confirmed' OR (b.status='held' AND b.hold_expires_at>statement_timestamp()))
     AND NOT EXISTS(SELECT FROM rides r WHERE r.booking_id=b.id AND r.dropped_off_at IS NOT NULL))
 OR EXISTS(SELECT FROM rides r WHERE r.rider_id=rider AND r.dropped_off_at IS NULL)
$$;

CREATE FUNCTION user_operational_lock(account uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,ev_ferry AS $$
  SELECT EXISTS(SELECT FROM drivers d WHERE d.account_id=account AND d.retired_at IS NULL AND driver_retirement_locked(d.id))
    OR EXISTS(SELECT FROM riders r WHERE r.account_id=account AND r.retired_at IS NULL AND rider_active_bookings(r.id))
$$;

CREATE FUNCTION guard_account_deactivation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
  IF (OLD.disabled_at IS NULL AND NEW.disabled_at IS NOT NULL)
      OR (OLD.retired_at IS NULL AND NEW.retired_at IS NOT NULL) THEN
    PERFORM ensure_root_protected(OLD.id);
    IF EXISTS(SELECT FROM drivers d WHERE d.account_id=OLD.id AND d.retired_at IS NULL AND driver_retirement_locked(d.id)) THEN
      PERFORM schedule_conflict('Reassign active departures and weekly timetables before deactivating this driver account');
    END IF;
    IF EXISTS(SELECT FROM riders r WHERE r.account_id=OLD.id AND r.retired_at IS NULL AND rider_active_bookings(r.id)) THEN
      PERFORM schedule_conflict('Resolve active bookings and rides before deactivating this rider account');
    END IF;
    NEW.session_version:=OLD.session_version+1;
    DELETE FROM sign_in_challenges WHERE account_id=OLD.id;
  ELSIF OLD.disabled_at IS NOT NULL AND NEW.disabled_at IS NULL THEN
    NEW.session_version:=OLD.session_version+1;
    DELETE FROM sign_in_challenges WHERE account_id=OLD.id;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER account_deactivation_guard BEFORE UPDATE OF disabled_at,retired_at ON accounts
FOR EACH ROW EXECUTE FUNCTION guard_account_deactivation();

-- Serialize new assignments and bookings with changes to their accounts.
CREATE OR REPLACE FUNCTION require_available_driver(driver uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
  PERFORM FROM drivers d JOIN accounts a ON a.id=d.account_id
    WHERE d.id=driver AND d.available AND d.retired_at IS NULL AND a.retired_at IS NULL AND a.disabled_at IS NULL
    FOR SHARE OF d,a;
  IF NOT FOUND THEN RAISE EXCEPTION 'New assignments require an available, active driver'
    USING ERRCODE='23514',CONSTRAINT='assignment_requires_available_driver'; END IF;
END
$$;

CREATE FUNCTION require_active_rider(rider uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
  PERFORM FROM riders r JOIN accounts a ON a.id=r.account_id
    WHERE r.id=rider AND r.retired_at IS NULL AND a.retired_at IS NULL AND a.disabled_at IS NULL FOR SHARE OF a;
  IF NOT FOUND THEN PERFORM schedule_conflict('Rider account is inactive'); END IF;
END
$$;
CREATE FUNCTION guard_active_rider_booking() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
  IF NEW.status IN ('held','confirmed') THEN PERFORM require_active_rider(NEW.rider_id); END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER active_rider_booking_guard BEFORE INSERT OR UPDATE OF rider_id,status,departure_id ON bookings
FOR EACH ROW EXECUTE FUNCTION guard_active_rider_booking();
CREATE FUNCTION guard_active_rider_boarding() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
  PERFORM require_active_rider(NEW.rider_id); RETURN NEW;
END
$$;
CREATE TRIGGER active_rider_boarding_guard BEFORE INSERT ON rides
FOR EACH ROW EXECUTE FUNCTION guard_active_rider_boarding();

CREATE FUNCTION lock_user_account(account uuid) RETURNS accounts
LANGUAGE plpgsql SET search_path=pg_catalog,ev_ferry AS $$
DECLARE target accounts;
BEGIN
  -- The driver lock is acquired first, matching departure assignment and driver phone workflows.
  PERFORM FROM drivers WHERE account_id=account FOR UPDATE;
  SELECT * INTO target FROM accounts WHERE id=account FOR UPDATE;
  RETURN target;
END
$$;

CREATE FUNCTION change_account_identity_phone(account uuid,new_phone phone_e164) RETURNS boolean
LANGUAGE plpgsql SET search_path=pg_catalog,ev_ferry AS $$
DECLARE target accounts;
BEGIN
  IF new_phone IS NULL THEN RAISE EXCEPTION 'Phone required' USING ERRCODE='22023'; END IF;
  target:=lock_user_account(account);
  IF target.id IS NULL OR target.retired_at IS NOT NULL THEN RETURN false; END IF;
  IF target.phone=new_phone THEN RETURN true; END IF;
  IF EXISTS(SELECT FROM drivers d WHERE d.account_id=account AND d.retired_at IS NULL AND driver_has_departure(d.id,true)) THEN
    RAISE EXCEPTION 'Replace the driver on running departures before changing phone number'
      USING ERRCODE='23514',CONSTRAINT='driver_running_departure';
  END IF;
  UPDATE accounts SET phone=new_phone,phone_verified_at=NULL,session_version=session_version+1 WHERE id=account;
  DELETE FROM sign_in_challenges WHERE account_id=account;
  RETURN true;
END
$$;

CREATE OR REPLACE FUNCTION change_driver_phone(driver uuid,new_phone phone_e164) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
DECLARE target drivers;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO target FROM drivers WHERE id=driver AND retired_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT has_role('root_admin') AND (
    EXISTS(SELECT FROM account_roles WHERE account_id=target.account_id AND revoked_at IS NULL)
    OR EXISTS(SELECT FROM company_hr_memberships WHERE account_id=target.account_id AND revoked_at IS NULL)
    OR EXISTS(SELECT FROM riders WHERE account_id=target.account_id AND retired_at IS NULL)
  ) THEN RAISE insufficient_privilege; END IF;
  RETURN change_account_identity_phone(target.account_id,new_phone);
END
$$;

CREATE OR REPLACE FUNCTION driver_management_records() RETURNS TABLE (
  id uuid,account_id uuid,full_name text,phone text,license_number text,
  available boolean,retirement_locked boolean,running_assignment_locked boolean,phone_change_allowed boolean,retired_at timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
 IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
 RETURN QUERY SELECT d.id,d.account_id,d.full_name,d.phone,d.license_number,
   d.available AND a.disabled_at IS NULL AND a.retired_at IS NULL,d.retirement_locked,driver_has_departure(d.id,true),
   a.retired_at IS NULL AND (has_role('root_admin') OR NOT (
     EXISTS(SELECT FROM account_roles r WHERE r.account_id=d.account_id AND r.revoked_at IS NULL)
     OR EXISTS(SELECT FROM company_hr_memberships h WHERE h.account_id=d.account_id AND h.revoked_at IS NULL)
     OR EXISTS(SELECT FROM riders r WHERE r.account_id=d.account_id AND r.retired_at IS NULL)
   )),d.retired_at
 FROM driver_records() d JOIN accounts a ON a.id=d.account_id;
END
$$;

CREATE OR REPLACE FUNCTION update_driver(driver uuid,changes jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
DECLARE target drivers;
BEGIN
 IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO target FROM drivers WHERE id=driver AND retired_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF changes ? 'available' AND (changes->>'available')::boolean AND NOT EXISTS(
   SELECT FROM accounts WHERE id=target.account_id AND retired_at IS NULL AND disabled_at IS NULL) THEN
   RAISE EXCEPTION 'Reactivate the driver account before making it available'
     USING ERRCODE='23514',CONSTRAINT='driver_account_inactive';
 END IF;
 IF changes ? 'fullName' THEN UPDATE accounts SET display_name=changes->>'fullName' WHERE id=target.account_id; END IF;
 UPDATE drivers SET
   license_number=CASE WHEN changes ? 'licenseNumber' THEN changes->>'licenseNumber' ELSE license_number END,
   license_expiry_date=CASE WHEN changes ? 'licenseExpiryDate' THEN (changes->>'licenseExpiryDate')::date ELSE license_expiry_date END,
   available=CASE WHEN changes ? 'available' THEN (changes->>'available')::boolean ELSE available END
   WHERE id=driver;
 RETURN true;
END
$$;

-- Staff roles and HR memberships are a complete, atomic set; derived Driver/Rider roles are untouched.
CREATE FUNCTION validate_staff_access(staff_roles text[],company_ids uuid[],creating boolean) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
 IF staff_roles IS NULL OR company_ids IS NULL OR array_position(staff_roles,NULL) IS NOT NULL
   OR array_position(company_ids,NULL) IS NOT NULL
   OR NOT staff_roles <@ ARRAY['root_admin','dispatcher','company_hr']::text[]
   OR (creating AND cardinality(staff_roles)=0) THEN PERFORM schedule_conflict('Select valid staff roles'); END IF;
 IF ('company_hr'=ANY(staff_roles)) IS DISTINCT FROM (cardinality(company_ids)>0) THEN
   PERFORM schedule_conflict('Company HR requires at least one assigned company; other staff roles do not require companies');
 END IF;
 PERFORM FROM companies WHERE id=ANY(company_ids) AND retired_at IS NULL ORDER BY id FOR SHARE;
 IF EXISTS(SELECT FROM unnest(company_ids) c(id) WHERE NOT EXISTS(SELECT FROM companies WHERE id=c.id AND retired_at IS NULL)) THEN
   PERFORM schedule_conflict('Select active companies');
 END IF;
END
$$;

CREATE FUNCTION set_staff_access(account uuid,staff_roles text[],company_ids uuid[]) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
 UPDATE account_roles SET revoked_at=clock_timestamp() WHERE account_id=account AND revoked_at IS NULL
   AND NOT role::text=ANY(staff_roles);
 INSERT INTO account_roles(account_id,role)
   SELECT account,role::platform_role FROM unnest(staff_roles) role WHERE role IN ('root_admin','dispatcher')
   ON CONFLICT(account_id,role) WHERE revoked_at IS NULL DO NOTHING;
 UPDATE company_hr_memberships SET revoked_at=clock_timestamp() WHERE account_id=account AND revoked_at IS NULL
   AND NOT company_id=ANY(company_ids);
 INSERT INTO company_hr_memberships(account_id,company_id)
   SELECT account,company FROM unnest(company_ids) company
   ON CONFLICT(account_id,company_id) WHERE revoked_at IS NULL DO NOTHING;
END
$$;

CREATE FUNCTION create_managed_user(full_name text,user_phone phone_e164,staff_roles text[],company_ids uuid[]) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
DECLARE account uuid;
BEGIN
 IF NOT has_role('root_admin') THEN RAISE insufficient_privilege; END IF;
 IF full_name IS NULL OR btrim(full_name)='' OR user_phone IS NULL THEN RAISE EXCEPTION 'Name and phone required' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(874110021);
 PERFORM validate_staff_access(staff_roles,company_ids,true);
 INSERT INTO accounts(display_name,phone) VALUES(btrim(full_name),user_phone) RETURNING id INTO account;
 PERFORM set_staff_access(account,staff_roles,company_ids);
 RETURN account;
END
$$;

CREATE FUNCTION update_managed_user_name(account uuid,full_name text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
 IF NOT has_role('root_admin') THEN RAISE insufficient_privilege; END IF;
 UPDATE accounts SET display_name=btrim(full_name) WHERE id=account AND retired_at IS NULL;
 RETURN FOUND;
END
$$;
CREATE FUNCTION change_managed_user_phone(account uuid,new_phone phone_e164) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
 IF NOT has_role('root_admin') THEN RAISE insufficient_privilege; END IF;
 RETURN change_account_identity_phone(account,new_phone);
END
$$;
CREATE FUNCTION update_managed_user_access(account uuid,staff_roles text[],company_ids uuid[]) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
DECLARE target accounts;
BEGIN
 IF NOT has_role('root_admin') THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(874110021);
 SELECT * INTO target FROM accounts WHERE id=account AND retired_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM validate_staff_access(staff_roles,company_ids,false);
 IF NOT 'root_admin'=ANY(staff_roles) THEN PERFORM ensure_root_protected(account); END IF;
 PERFORM set_staff_access(account,staff_roles,company_ids);
 RETURN true;
END
$$;
CREATE FUNCTION update_managed_user_status(account uuid,new_status text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
DECLARE target accounts;
BEGIN
 IF NOT has_role('root_admin') THEN RAISE insufficient_privilege; END IF;
 IF new_status NOT IN ('active','inactive') THEN RAISE EXCEPTION 'Invalid account status' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(874110021);
 target:=lock_user_account(account);
 IF target.id IS NULL OR target.retired_at IS NOT NULL THEN RETURN false; END IF;
 IF new_status='inactive' AND target.disabled_at IS NULL THEN
   UPDATE accounts SET disabled_at=clock_timestamp() WHERE id=account;
 ELSIF new_status='active' AND target.disabled_at IS NOT NULL THEN
   UPDATE accounts SET disabled_at=NULL WHERE id=account;
 END IF;
 RETURN true;
END
$$;
CREATE FUNCTION revoke_managed_user_sessions(account uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
 IF NOT has_role('root_admin') THEN RAISE insufficient_privilege; END IF;
 PERFORM FROM accounts WHERE id=account FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM invalidate_account_sessions(account);
 RETURN true;
END
$$;

CREATE FUNCTION managed_user_records() RETURNS TABLE (
 id uuid,full_name text,phone text,phone_verified boolean,roles text[],staff_roles text[],
 company_ids uuid[],companies jsonb,all_companies boolean,status text,created_at timestamptz,
 disabled_at timestamptz,retired_at timestamptz,driver_id uuid,rider_id uuid,
 deactivation_locked boolean,phone_change_locked boolean,root_removal_locked boolean,self_account boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
 IF NOT has_role('root_admin') THEN RAISE insufficient_privilege; END IF;
 RETURN QUERY SELECT a.id,a.display_name,a.phone::text,a.phone_verified_at IS NOT NULL,role_data.names,
   ARRAY(SELECT role FROM unnest(role_data.names) role WHERE role IN ('root_admin','dispatcher','company_hr')),
   company_data.ids,company_data.details,'root_admin'=ANY(role_data.names),
   CASE WHEN a.retired_at IS NOT NULL THEN 'retired' WHEN a.disabled_at IS NOT NULL THEN 'inactive' ELSE 'active' END,
   a.created_at,a.disabled_at,a.retired_at,d.id,r.id,
   user_operational_lock(a.id) OR (a.id=actor_id() AND 'root_admin'=ANY(role_data.names)) OR
     ('root_admin'=ANY(role_data.names) AND a.disabled_at IS NULL AND a.retired_at IS NULL AND NOT another_active_root(a.id)),
   EXISTS(SELECT FROM drivers dr WHERE dr.account_id=a.id AND dr.retired_at IS NULL AND driver_has_departure(dr.id,true)),
   'root_admin'=ANY(role_data.names) AND (a.id=actor_id() OR
     (a.disabled_at IS NULL AND a.retired_at IS NULL AND NOT another_active_root(a.id))),a.id=actor_id()
 FROM accounts a
 LEFT JOIN drivers d ON d.account_id=a.id LEFT JOIN riders r ON r.account_id=a.id
 CROSS JOIN LATERAL (SELECT account_granted_roles(a.id) AS names) role_data
 CROSS JOIN LATERAL (SELECT coalesce(array_agg(c.id ORDER BY lower(c.name),c.id),'{}'::uuid[]) AS ids,
   coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name) ORDER BY lower(c.name),c.id),'[]'::jsonb) AS details
   FROM company_hr_memberships h JOIN companies c ON c.id=h.company_id
   WHERE h.account_id=a.id AND h.revoked_at IS NULL AND c.retired_at IS NULL) company_data;
END
$$;

GRANT EXECUTE ON FUNCTION managed_user_records(),create_managed_user(text,phone_e164,text[],uuid[]),
 update_managed_user_name(uuid,text),change_managed_user_phone(uuid,phone_e164),
 update_managed_user_access(uuid,text[],uuid[]),update_managed_user_status(uuid,text),
 revoke_managed_user_sessions(uuid) TO ev_ferry_runtime;
