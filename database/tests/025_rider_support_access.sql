BEGIN;
SET LOCAL search_path=ev_ferry,pg_catalog;
SELECT provision_staff_account('Support Test Root','+12025550925','root_admin') AS root \gset
SELECT provision_staff_account('Support Test Dispatcher','+12025550926','dispatcher') AS dispatcher \gset
INSERT INTO companies(code,name) VALUES('support-test','Support Test Company') RETURNING id AS company \gset
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'root',true);
SELECT create_managed_user('Support Test Staff','+12025550927',ARRAY['rider_support'],ARRAY[]::uuid[]) AS support \gset
DO $$
DECLARE u record; claims jsonb; code bytea:=decode(repeat('ab',32),'hex');
BEGIN
  SELECT * INTO STRICT u FROM managed_user_records() WHERE full_name='Support Test Staff';
  IF u.roles<>ARRAY['rider_support'] OR u.staff_roles<>ARRAY['rider_support']
     OR cardinality(u.company_ids)<>0 THEN RAISE EXCEPTION 'Incorrect support grant'; END IF;
  PERFORM issue_sign_in_challenge('+12025550927',code);
  claims:=verify_sign_in_challenge('+12025550927',code);
  IF claims IS NULL OR claims->'roles'<>'["rider_support"]'::jsonb THEN
    RAISE EXCEPTION 'Support OTP sign-in failed';
  END IF;
  IF NOT EXISTS(SELECT FROM admin_audit_events WHERE resource='account_roles' AND record_id=u.id::text AND operation='INSERT') THEN
    RAISE EXCEPTION 'Support role grant was not audited';
  END IF;
END$$;
SELECT set_config('ev_ferry.account_id',:'support',true);
DO $$BEGIN
  IF NOT has_role('rider_support') OR has_role('root_admin') OR has_role('dispatcher')
     OR EXISTS(SELECT FROM companies) OR EXISTS(SELECT FROM admin_audit_events) THEN
    RAISE EXCEPTION 'Unexpected support privileges';
  END IF;
  BEGIN
    PERFORM managed_user_records(); RAISE EXCEPTION 'Support accessed user directory';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM update_managed_user_access(actor_id(),ARRAY['root_admin'],ARRAY[]::uuid[]);
    RAISE EXCEPTION 'Support elevated its own role';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM create_company('support-unauthorized','Unauthorized');
    RAISE EXCEPTION 'Support created a company';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END$$;
SELECT set_config('ev_ferry.account_id',:'root',true);
SELECT (account_access(:'support')->>'sessionVersion')::int AS previous_version \gset
SELECT update_managed_user_access(:'support',ARRAY['rider_support','company_hr'],ARRAY[:'company']::uuid[]);
SELECT update_managed_user_access(:'support',ARRAY['company_hr'],ARRAY[:'company']::uuid[]);
DO $$
DECLARE u record;
BEGIN
  SELECT * INTO STRICT u FROM managed_user_records() WHERE full_name='Support Test Staff';
  IF u.staff_roles<>ARRAY['company_hr'] OR cardinality(u.company_ids)<>1
     OR NOT EXISTS(SELECT FROM account_roles WHERE account_id=u.id AND role='rider_support' AND revoked_at IS NOT NULL)
     OR NOT EXISTS(SELECT FROM admin_audit_events WHERE resource='account_roles' AND record_id=u.id::text AND operation='UPDATE') THEN
     RAISE EXCEPTION 'Support revocation, history or retained HR grant failed';
  END IF;
END$$;
SELECT (account_access(:'support')->>'sessionVersion')::int > :previous_version AS sessions_invalidated \gset
\if :sessions_invalidated
\else
  DO $$BEGIN RAISE EXCEPTION 'Support sessions remained valid'; END$$;
\endif
ROLLBACK;
