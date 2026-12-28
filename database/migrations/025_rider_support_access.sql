SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path=ev_ferry,pg_catalog;

CREATE OR REPLACE FUNCTION validate_staff_access(staff_roles text[],company_ids uuid[],creating boolean) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
 IF staff_roles IS NULL OR company_ids IS NULL OR array_position(staff_roles,NULL) IS NOT NULL
   OR array_position(company_ids,NULL) IS NOT NULL
   OR NOT staff_roles <@ ARRAY['root_admin','dispatcher','company_hr','rider_support']::text[]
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

CREATE OR REPLACE FUNCTION set_staff_access(account uuid,staff_roles text[],company_ids uuid[]) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
 UPDATE account_roles SET revoked_at=clock_timestamp() WHERE account_id=account AND revoked_at IS NULL
   AND NOT role::text=ANY(staff_roles);
 INSERT INTO account_roles(account_id,role)
   SELECT account,role::platform_role FROM unnest(staff_roles) role WHERE role IN ('root_admin','dispatcher','rider_support')
   ON CONFLICT(account_id,role) WHERE revoked_at IS NULL DO NOTHING;
 UPDATE company_hr_memberships SET revoked_at=clock_timestamp() WHERE account_id=account AND revoked_at IS NULL
   AND NOT company_id=ANY(company_ids);
 INSERT INTO company_hr_memberships(account_id,company_id)
   SELECT account,company FROM unnest(company_ids) company
   ON CONFLICT(account_id,company_id) WHERE revoked_at IS NULL DO NOTHING;
END
$$;

CREATE OR REPLACE FUNCTION managed_user_records() RETURNS TABLE (
 id uuid,full_name text,phone text,phone_verified boolean,roles text[],staff_roles text[],
 company_ids uuid[],companies jsonb,all_companies boolean,status text,created_at timestamptz,
 disabled_at timestamptz,retired_at timestamptz,driver_id uuid,rider_id uuid,
 deactivation_locked boolean,phone_change_locked boolean,root_removal_locked boolean,self_account boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
 IF NOT has_role('root_admin') THEN RAISE insufficient_privilege; END IF;
 RETURN QUERY SELECT a.id,a.display_name,a.phone::text,a.phone_verified_at IS NOT NULL,role_data.names,
   ARRAY(SELECT role FROM unnest(role_data.names) role WHERE role IN ('root_admin','dispatcher','company_hr','rider_support')),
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

CREATE OR REPLACE FUNCTION provision_staff_account(staff_name text, staff_phone phone_e164,
                                        staff_role text, staff_company uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE staff_account uuid;
BEGIN
  IF staff_phone IS NULL OR staff_name IS NULL OR btrim(staff_name) = '' THEN
    RAISE EXCEPTION 'A staff name and phone number are required' USING ERRCODE = '22023';
  END IF;
  CASE staff_role
    WHEN 'root_admin', 'dispatcher', 'rider_support' THEN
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
