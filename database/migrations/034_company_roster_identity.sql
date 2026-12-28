SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path=ev_ferry,pg_catalog;

CREATE FUNCTION link_verified_company_memberships(account uuid) RETURNS integer LANGUAGE plpgsql
 SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE target accounts; passenger uuid; m company_ferry_memberships; linked_count integer:=0;
 BEGIN
 PERFORM lock_rider_identity();
 SELECT * INTO target FROM accounts WHERE id=account AND phone_verified_at IS NOT NULL AND disabled_at IS NULL AND retired_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN 0; END IF;
 SELECT id INTO passenger FROM riders WHERE account_id=account AND retired_at IS NULL;
 IF passenger IS NULL OR rider_booking_restricted(passenger) THEN RETURN 0; END IF;
 FOR m IN SELECT membership.* FROM company_ferry_memberships membership JOIN companies c ON c.id=membership.company_id
 WHERE membership.registered_phone=target.phone AND membership.rider_id IS NULL AND membership.cancelled_at IS NULL
   AND membership.effective && daterange(local_service_date(),NULL,'[)') AND c.retired_at IS NULL
 ORDER BY lower(membership.effective),membership.id FOR UPDATE OF membership
 LOOP
   IF NOT company_enrollment_conflicts(m.id,target.phone,passenger,m.effective) THEN
     UPDATE company_ferry_memberships SET rider_id=passenger,linked_at=clock_timestamp() WHERE id=m.id;
     linked_count:=linked_count+1;
   END IF;
 END LOOP;
 RETURN linked_count;
 END $$;
CREATE OR REPLACE FUNCTION claim_ferry_membership() RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE result uuid;
 BEGIN
 IF own_rider() IS NULL OR NOT EXISTS(SELECT FROM accounts WHERE id=actor_id() AND phone_verified_at IS NOT NULL)
 THEN RAISE insufficient_privilege; END IF;
 PERFORM link_verified_company_memberships(actor_id());
 SELECT m.id INTO result FROM company_ferry_memberships m JOIN companies c ON c.id=m.company_id
 WHERE m.rider_id=own_rider() AND m.cancelled_at IS NULL AND m.effective @> local_service_date() AND c.retired_at IS NULL;
 RETURN result;
 END $$;
CREATE FUNCTION own_company_enrollments() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE passenger uuid:=own_rider();
 BEGIN
 IF passenger IS NULL THEN RAISE insufficient_privilege; END IF;
 RETURN coalesce((SELECT jsonb_agg(company_membership_json(m) ORDER BY lower(m.effective),m.id)
 FROM company_ferry_memberships m JOIN companies c ON c.id=m.company_id WHERE m.rider_id=passenger
   AND roster_membership_current_or_future(m) AND c.retired_at IS NULL),'[]'::jsonb);
 END $$;
CREATE FUNCTION claim_own_company_enrollments() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE result integer;
 BEGIN
 IF own_rider() IS NULL OR NOT EXISTS(SELECT FROM accounts WHERE id=actor_id() AND phone_verified_at IS NOT NULL)
 THEN RAISE insufficient_privilege; END IF;
 result:=link_verified_company_memberships(actor_id());
 RETURN jsonb_build_object('linkedCount',result,'items',own_company_enrollments(),
 'pendingResolution',EXISTS(SELECT FROM company_ferry_memberships m JOIN accounts a ON a.phone=m.registered_phone
 JOIN companies c ON c.id=m.company_id WHERE a.id=actor_id() AND m.rider_id IS NULL
 AND roster_membership_current_or_future(m) AND c.retired_at IS NULL));
 END $$;

CREATE FUNCTION company_phone_change_actor_allowed(staff uuid,company uuid,target uuid) RETURNS boolean LANGUAGE sql STABLE
 SET search_path=pg_catalog,ev_ferry AS $$
 SELECT EXISTS(SELECT FROM accounts a JOIN companies c ON c.id=company
 WHERE a.id=staff AND a.disabled_at IS NULL AND a.retired_at IS NULL AND c.retired_at IS NULL
 AND (EXISTS(SELECT FROM account_roles ar WHERE ar.account_id=staff AND ar.role='root_admin' AND ar.revoked_at IS NULL)
 OR (NOT rider_identity_is_privileged(target) AND EXISTS(SELECT FROM company_hr_memberships h
 WHERE h.account_id=staff AND h.company_id=company AND h.revoked_at IS NULL))))
$$;
CREATE FUNCTION company_phone_destination_available(target accounts,number phone_e164) RETURNS boolean LANGUAGE sql STABLE
 SET search_path=pg_catalog,ev_ferry AS $$
 SELECT number IS NOT NULL AND target.phone IS NOT NULL AND number<>target.phone AND target.retired_at IS NULL AND target.disabled_at IS NULL
 AND NOT EXISTS(SELECT FROM accounts a WHERE a.phone=number AND a.retired_at IS NULL)
 AND NOT EXISTS(SELECT FROM company_ferry_memberships m JOIN companies c ON c.id=m.company_id
   WHERE m.rider_id IS NULL AND m.registered_phone IN(target.phone,number) AND roster_membership_current_or_future(m) AND c.retired_at IS NULL)
$$;
CREATE FUNCTION issue_company_phone_challenge(company uuid,membership uuid,challenge uuid,number phone_e164,digest bytea,previous uuid DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE m company_ferry_memberships; target accounts; ch rider_identity_challenges; old rider_identity_challenges;
 BEGIN
 PERFORM lock_roster_company(company);
 IF previous IS NOT NULL THEN
   SELECT * INTO old FROM rider_identity_challenges WHERE id=previous AND company_membership_id IS NOT NULL
    AND requested_by_account_id=actor_id() AND consumed_at IS NULL AND revoked_at IS NULL FOR UPDATE;
   IF NOT FOUND THEN RETURN NULL; END IF;
   membership:=old.company_membership_id; number:=old.phone;
 END IF;
 m:=lock_roster_member(company,membership);
 IF m.id IS NULL THEN RETURN NULL; END IF;
 IF NOT roster_membership_current_or_future(m) OR m.rider_id IS NULL THEN PERFORM schedule_conflict('Employee must be linked and currently or prospectively enrolled'); END IF;
 SELECT a.* INTO target FROM accounts a JOIN riders r ON r.account_id=a.id WHERE r.id=m.rider_id AND r.retired_at IS NULL;
 IF NOT FOUND OR NOT company_phone_change_actor_allowed(actor_id(),company,target.id) THEN RAISE insufficient_privilege; END IF;
 IF NOT company_phone_destination_available(target,number) THEN PERFORM schedule_conflict('The proposed phone number is unavailable'); END IF;
 IF EXISTS(SELECT FROM rider_identity_challenges c WHERE c.phone=number AND c.purpose='change_rider_phone'
 AND c.created_at>clock_timestamp()-interval '30 seconds') THEN RETURN jsonb_build_object('status','limited'); END IF;
 UPDATE rider_identity_challenges SET revoked_at=clock_timestamp() WHERE phone=number AND purpose='change_rider_phone'
 AND consumed_at IS NULL AND revoked_at IS NULL;
 INSERT INTO rider_identity_challenges(id,purpose,phone,rider_id,expected_account_phone,expected_session_version,requested_by_account_id,
 code_digest,expires_at,company_membership_id)
 VALUES(challenge,'change_rider_phone',number,m.rider_id,target.phone,target.session_version,actor_id(),digest,clock_timestamp()+interval '5 minutes',m.id)
 RETURNING * INTO ch;
 RETURN rider_challenge_summary(ch);
 END $$;
CREATE FUNCTION company_roster_challenge(company uuid,challenge uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE ch rider_identity_challenges;
 BEGIN
 IF NOT can_read_company(company) THEN RAISE insufficient_privilege; END IF;
 SELECT c.* INTO ch FROM rider_identity_challenges c JOIN company_ferry_memberships m ON m.id=c.company_membership_id
 WHERE c.id=challenge AND m.company_id=company AND roster_membership_current_or_future(m)
 AND (has_role('root_admin') OR c.requested_by_account_id=actor_id());
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN rider_challenge_summary(ch);
 END $$;
CREATE FUNCTION verify_company_phone_challenge(challenge uuid,digest bytea) RETURNS jsonb LANGUAGE plpgsql
 SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE ch rider_identity_challenges; m company_ferry_memberships; target accounts;
 BEGIN
 SELECT * INTO ch FROM rider_identity_challenges WHERE id=challenge AND company_membership_id IS NOT NULL AND purpose='change_rider_phone' FOR UPDATE;
 IF NOT FOUND OR ch.consumed_at IS NOT NULL OR ch.revoked_at IS NOT NULL OR ch.expires_at<=clock_timestamp() OR ch.attempts>=5 THEN RETURN NULL; END IF;
 UPDATE rider_identity_challenges SET attempts=attempts+1 WHERE id=challenge;
 IF ch.code_digest IS DISTINCT FROM digest THEN RETURN NULL; END IF;
 PERFORM FROM accounts WHERE id=ch.requested_by_account_id FOR SHARE;
 SELECT a.* INTO target FROM accounts a JOIN riders r ON r.account_id=a.id WHERE r.id=ch.rider_id;
 IF target.id IS NULL THEN RETURN NULL; END IF;
 target:=lock_user_account(target.id);
 SELECT * INTO m FROM company_ferry_memberships WHERE id=ch.company_membership_id FOR UPDATE;
 IF m.id IS NULL OR m.rider_id IS DISTINCT FROM ch.rider_id OR NOT roster_membership_current_or_future(m)
 OR NOT company_phone_change_actor_allowed(ch.requested_by_account_id,m.company_id,target.id)
 OR target.phone IS DISTINCT FROM ch.expected_account_phone OR target.session_version<>ch.expected_session_version
 OR NOT company_phone_destination_available(target,ch.phone) THEN
   UPDATE rider_identity_challenges SET revoked_at=clock_timestamp() WHERE id=challenge;
   RETURN jsonb_build_object('status','unavailable');
 END IF;
 PERFORM change_account_identity_phone(target.id,ch.phone);
 UPDATE accounts SET phone_verified_at=clock_timestamp() WHERE id=target.id;
 INSERT INTO rider_identity_events(rider_id,event_type,initiated_by_account_id,subject_account_id,challenge_id)
 VALUES(ch.rider_id,'phone_changed',ch.requested_by_account_id,target.id,challenge);
 INSERT INTO company_membership_events(membership_id,actor_account_id,event_type,change_summary,identity_challenge_id)
 VALUES(m.id,ch.requested_by_account_id,'linked_phone_changed',jsonb_build_object('phoneSuffix',right(ch.phone::text,4)),challenge);
 INSERT INTO admin_audit_events(actor_account_id,resource,operation,record_id)
 VALUES(ch.requested_by_account_id,'company_membership_events','INSERT',m.id::text);
 UPDATE rider_identity_challenges SET consumed_at=clock_timestamp(),result_rider_id=ch.rider_id WHERE id=challenge;
 RETURN jsonb_build_object('status','phone_changed','riderId',ch.rider_id);
 END $$;

-- Keep the existing OTP implementation, including regular Rider Support guards.
ALTER FUNCTION verify_rider_identity_challenge(uuid,rider_identity_purpose,bytea) RENAME TO verify_regular_rider_identity_challenge;
REVOKE EXECUTE ON FUNCTION verify_regular_rider_identity_challenge(uuid,rider_identity_purpose,bytea) FROM ev_ferry_runtime;
CREATE FUNCTION verify_rider_identity_challenge(challenge uuid,kind rider_identity_purpose,digest bytea) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE result jsonb; account uuid;
 BEGIN
 PERFORM lock_rider_identity();
 IF EXISTS(SELECT FROM rider_identity_challenges WHERE id=challenge AND company_membership_id IS NOT NULL) THEN
   IF kind<>'change_rider_phone' THEN RETURN NULL; END IF;
   RETURN verify_company_phone_challenge(challenge,digest);
 END IF;
 result:=verify_regular_rider_identity_challenge(challenge,kind,digest);
 IF kind='register_rider' AND result->>'riderId' IS NOT NULL THEN
   SELECT account_id INTO account FROM riders WHERE id=(result->>'riderId')::uuid;
   PERFORM link_verified_company_memberships(account);
 END IF;
 RETURN result;
 END $$;
GRANT EXECUTE ON FUNCTION own_company_enrollments(),claim_own_company_enrollments(),issue_company_phone_challenge(uuid,uuid,uuid,phone_e164,bytea,uuid),
 company_roster_challenge(uuid,uuid),verify_rider_identity_challenge(uuid,rider_identity_purpose,bytea) TO ev_ferry_runtime;
