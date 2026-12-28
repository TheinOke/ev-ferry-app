SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path=ev_ferry,pg_catalog;

CREATE TABLE rider_restrictions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), rider_id uuid NOT NULL REFERENCES riders,
 reason text NOT NULL CHECK (btrim(reason)<>''), starts_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz, created_by_account_id uuid NOT NULL REFERENCES accounts,
 lifted_at timestamptz, lifted_by_account_id uuid REFERENCES accounts, lift_reason text,
 CHECK (expires_at IS NULL OR expires_at>starts_at),
 CHECK (lifted_at IS NULL OR lifted_at>=starts_at),
 CHECK ((lifted_at IS NULL AND lifted_by_account_id IS NULL AND lift_reason IS NULL)
     OR (lifted_at IS NOT NULL AND lifted_by_account_id IS NOT NULL AND btrim(lift_reason)<>'' AND lift_reason IS NOT NULL)),
 EXCLUDE USING gist (rider_id WITH =, tstzrange(starts_at,least(expires_at,lifted_at),'[)') WITH &&)
);
CREATE INDEX rider_restrictions_history ON rider_restrictions(rider_id,starts_at DESC,id);
CREATE TYPE rider_identity_purpose AS ENUM ('register_rider','change_rider_phone');
CREATE TABLE rider_identity_challenges (
 id uuid PRIMARY KEY, purpose rider_identity_purpose NOT NULL, phone phone_e164 NOT NULL,
 display_name text, rider_id uuid REFERENCES riders, expected_account_phone phone_e164,
 expected_session_version integer, requested_by_account_id uuid REFERENCES accounts,
 code_digest bytea NOT NULL CHECK(octet_length(code_digest)=32),
 attempts smallint NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), expires_at timestamptz NOT NULL,
 consumed_at timestamptz, revoked_at timestamptz, result_rider_id uuid REFERENCES riders,
 CHECK(expires_at>created_at),
 CHECK((purpose='register_rider' AND display_name IS NOT NULL AND btrim(display_name)<>'' AND rider_id IS NULL)
 OR (purpose='change_rider_phone' AND rider_id IS NOT NULL AND expected_account_phone IS NOT NULL AND expected_session_version IS NOT NULL))
);
CREATE INDEX rider_challenges_phone ON rider_identity_challenges(phone,purpose,created_at DESC);
CREATE INDEX rider_challenges_rider ON rider_identity_challenges(rider_id,created_at DESC);
CREATE TABLE rider_identity_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), rider_id uuid NOT NULL REFERENCES riders,
 event_type text NOT NULL CHECK(event_type IN ('registered','profile_updated','phone_changed')),
 initiated_by_account_id uuid REFERENCES accounts, subject_account_id uuid NOT NULL REFERENCES accounts,
 challenge_id uuid UNIQUE REFERENCES rider_identity_challenges, occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX rider_identity_events_history ON rider_identity_events(rider_id,occurred_at DESC,id DESC);
ALTER TABLE rider_restrictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE rider_identity_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE rider_identity_events ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER rider_restriction_audit AFTER INSERT OR UPDATE ON rider_restrictions
 FOR EACH ROW EXECUTE FUNCTION audit_operator_change();

-- Serialize customer identity/enrollment mutations, then lock the affected account.
-- Booking operations take their existing departure lock followed by an account share lock.
CREATE FUNCTION lock_rider_identity() RETURNS void LANGUAGE sql SET search_path=pg_catalog,ev_ferry
 AS $$ SELECT pg_advisory_xact_lock(874110026) $$;
CREATE FUNCTION customer_service_role() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$ SELECT has_role('root_admin') OR has_role('rider_support') $$;
CREATE FUNCTION phone_company_enrolled(number phone_e164, passenger uuid DEFAULT NULL) RETURNS boolean
 LANGUAGE sql STABLE SET search_path=pg_catalog,ev_ferry AS $$
 SELECT EXISTS(SELECT FROM company_ferry_memberships m JOIN companies c ON c.id=m.company_id
  WHERE m.cancelled_at IS NULL AND c.retired_at IS NULL AND m.effective @> local_service_date()
  AND (m.rider_id=passenger OR (m.rider_id IS NULL AND m.registered_phone=number)))
$$;
CREATE FUNCTION regular_rider_eligible(passenger uuid) RETURNS boolean LANGUAGE sql STABLE
 SET search_path=pg_catalog,ev_ferry AS $$
 SELECT EXISTS(SELECT FROM riders r JOIN accounts a ON a.id=r.account_id
 WHERE r.id=passenger AND r.retired_at IS NULL AND a.retired_at IS NULL
 AND NOT phone_company_enrolled(a.phone,r.id))
$$;
CREATE FUNCTION rider_booking_restricted(passenger uuid) RETURNS boolean LANGUAGE sql VOLATILE
 SET search_path=pg_catalog,ev_ferry AS $$
 SELECT EXISTS(SELECT FROM rider_restrictions WHERE rider_id=passenger
 AND starts_at<=clock_timestamp() AND lifted_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp()))
$$;
CREATE FUNCTION rider_profile_json(passenger uuid) RETURNS jsonb LANGUAGE sql STABLE
 SET search_path=pg_catalog,ev_ferry AS $$
 SELECT jsonb_build_object('id',r.id,'accountId',a.id,'fullName',a.display_name,'phone',a.phone,
 'phoneVerified',a.phone_verified_at IS NOT NULL,'registeredAt',r.created_at,
 'accountStatus',CASE WHEN a.disabled_at IS NOT NULL THEN 'inactive' ELSE 'active' END,
 'bookingAccess',CASE WHEN a.disabled_at IS NOT NULL THEN 'inactive' WHEN b.id IS NOT NULL THEN 'restricted' ELSE 'allowed' END,
 'activeRestriction',CASE WHEN b.id IS NOT NULL THEN jsonb_build_object('id',b.id,'reason',b.reason,'startsAt',b.starts_at,'expiresAt',b.expires_at) END)
 FROM riders r JOIN accounts a ON a.id=r.account_id
 LEFT JOIN LATERAL (SELECT * FROM rider_restrictions rr WHERE rr.rider_id=r.id AND rr.starts_at<=statement_timestamp()
 AND rr.lifted_at IS NULL AND (rr.expires_at IS NULL OR rr.expires_at>statement_timestamp()) LIMIT 1) b ON true
 WHERE r.id=passenger AND r.retired_at IS NULL AND a.retired_at IS NULL
$$;
CREATE FUNCTION customer_service_rider_records() RETURNS TABLE (id uuid,profile jsonb)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF NOT customer_service_role() THEN RAISE insufficient_privilege; END IF;
 RETURN QUERY SELECT r.id,rider_profile_json(r.id) FROM riders r WHERE regular_rider_eligible(r.id);
 END $$;
CREATE FUNCTION customer_service_rider(passenger uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF NOT customer_service_role() THEN RAISE insufficient_privilege; END IF;
 IF NOT regular_rider_eligible(passenger) THEN RETURN NULL; END IF;
 RETURN rider_profile_json(passenger);
 END $$;
CREATE FUNCTION my_rider_record() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry
 AS $$ SELECT rider_profile_json(own_rider()) $$;

CREATE FUNCTION lock_regular_rider(passenger uuid) RETURNS uuid LANGUAGE plpgsql
 SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE target uuid;
 BEGIN
 IF NOT customer_service_role() THEN RAISE insufficient_privilege; END IF;
 PERFORM lock_rider_identity();
 SELECT a.id INTO target FROM riders r JOIN accounts a ON a.id=r.account_id WHERE r.id=passenger FOR UPDATE OF a;
 IF NOT regular_rider_eligible(passenger) THEN RETURN NULL; END IF;
 RETURN target;
 END $$;
CREATE FUNCTION update_regular_rider(passenger uuid,full_name text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE target uuid;
 BEGIN
 target:=lock_regular_rider(passenger);
 IF target IS NULL THEN RETURN NULL; END IF;
 IF full_name IS NULL OR btrim(full_name)='' THEN RAISE invalid_parameter_value; END IF;
 IF NOT has_role('root_admin') AND EXISTS(SELECT FROM account_roles WHERE account_id=target AND revoked_at IS NULL) THEN
  RAISE insufficient_privilege;
 END IF;
 UPDATE accounts SET display_name=btrim(full_name) WHERE id=target AND display_name<>btrim(full_name);
 IF FOUND THEN INSERT INTO rider_identity_events(rider_id,event_type,initiated_by_account_id,subject_account_id)
 VALUES(passenger,'profile_updated',actor_id(),target); END IF;
 RETURN rider_profile_json(passenger);
 END $$;
CREATE FUNCTION regular_rider_restrictions(passenger uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF NOT customer_service_role() THEN RAISE insufficient_privilege; END IF;
 IF NOT regular_rider_eligible(passenger) THEN RETURN NULL; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',rr.id,'reason',rr.reason,'startsAt',rr.starts_at,
 'expiresAt',rr.expires_at,'liftedAt',rr.lifted_at,'liftReason',rr.lift_reason,'createdBy',a.display_name,
 'liftedBy',b.display_name,'status',CASE WHEN rr.lifted_at IS NOT NULL THEN 'lifted'
 WHEN rr.expires_at<=statement_timestamp() THEN 'expired' ELSE 'active' END) ORDER BY rr.starts_at DESC,rr.id)
 FROM rider_restrictions rr JOIN accounts a ON a.id=rr.created_by_account_id
 LEFT JOIN accounts b ON b.id=rr.lifted_by_account_id WHERE rr.rider_id=passenger),'[]'::jsonb);
 END $$;
CREATE FUNCTION restrict_regular_rider(passenger uuid,ends_at timestamptz,why text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE target uuid; number phone_e164;
 BEGIN
 target:=lock_regular_rider(passenger);
 IF target IS NULL THEN RETURN NULL; END IF;
 IF why IS NULL OR btrim(why)='' OR (ends_at IS NOT NULL AND ends_at<=clock_timestamp()) THEN RAISE invalid_parameter_value; END IF;
 IF rider_booking_restricted(passenger) THEN PERFORM schedule_conflict('Rider already has an active restriction'); END IF;
 SELECT phone INTO number FROM accounts WHERE id=target;
 IF EXISTS(SELECT FROM company_ferry_memberships m JOIN companies c ON c.id=m.company_id
 WHERE m.cancelled_at IS NULL AND c.retired_at IS NULL AND lower(m.effective)>local_service_date()
 AND (m.rider_id=passenger OR (m.rider_id IS NULL AND m.registered_phone=number))
 AND (ends_at IS NULL OR ends_at>(lower(m.effective)::timestamp AT TIME ZONE 'Asia/Yangon'))) THEN
 PERFORM schedule_conflict('Restriction overlaps a scheduled company enrollment'); END IF;
 INSERT INTO rider_restrictions(rider_id,reason,expires_at,created_by_account_id) VALUES(passenger,btrim(why),ends_at,actor_id());
 RETURN rider_profile_json(passenger);
 END $$;
CREATE FUNCTION lift_regular_rider_restriction(passenger uuid,restriction uuid,why text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF lock_regular_rider(passenger) IS NULL THEN RETURN NULL; END IF;
 IF why IS NULL OR btrim(why)='' THEN RAISE invalid_parameter_value; END IF;
 UPDATE rider_restrictions SET lifted_at=clock_timestamp(),lifted_by_account_id=actor_id(),lift_reason=btrim(why)
 WHERE id=restriction AND rider_id=passenger AND lifted_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp());
 IF NOT FOUND THEN PERFORM schedule_conflict('Restriction is no longer active'); END IF;
 RETURN rider_profile_json(passenger);
 END $$;

CREATE FUNCTION guard_rider_enrollment_restriction() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE passenger uuid;
 BEGIN
 IF NEW.cancelled_at IS NOT NULL OR NOT (NEW.effective && daterange(local_service_date(),NULL,'[)')) THEN RETURN NEW; END IF;
 PERFORM lock_rider_identity();
 FOR passenger IN SELECT r.id FROM riders r JOIN accounts a ON a.id=r.account_id
 WHERE r.retired_at IS NULL AND a.retired_at IS NULL AND (r.id=NEW.rider_id OR a.phone=NEW.registered_phone)
 ORDER BY r.id FOR UPDATE OF a
 LOOP
 IF rider_booking_restricted(passenger) THEN PERFORM schedule_conflict('Resolve the rider booking restriction before company enrollment'); END IF;
 END LOOP;
 RETURN NEW;
 END $$;
CREATE TRIGGER rider_enrollment_restriction_guard BEFORE INSERT OR UPDATE OF rider_id,registered_phone,effective,cancelled_at
 ON company_ferry_memberships FOR EACH ROW EXECUTE FUNCTION guard_rider_enrollment_restriction();
CREATE FUNCTION require_rider_booking_access(passenger uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 PERFORM require_active_rider(passenger);
 IF rider_booking_restricted(passenger) THEN PERFORM schedule_conflict('Rider booking access is restricted'); END IF;
 END $$;
CREATE FUNCTION guard_new_rider_booking() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN IF NEW.status IN ('held','confirmed') THEN PERFORM require_rider_booking_access(NEW.rider_id); END IF; RETURN NEW; END $$;
CREATE TRIGGER rider_restriction_booking_guard BEFORE INSERT ON bookings FOR EACH ROW EXECUTE FUNCTION guard_new_rider_booking();

GRANT EXECUTE ON FUNCTION customer_service_rider_records(),customer_service_rider(uuid),my_rider_record(),
 update_regular_rider(uuid,text),regular_rider_restrictions(uuid),restrict_regular_rider(uuid,timestamptz,text),
 lift_regular_rider_restriction(uuid,uuid,text) TO ev_ferry_runtime;
