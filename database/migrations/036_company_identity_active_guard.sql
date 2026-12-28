SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path=ev_ferry,pg_catalog;
-- A linked identity may be retired while its verification is pending.
CREATE OR REPLACE FUNCTION verify_company_phone_challenge(challenge uuid,digest bytea) RETURNS jsonb LANGUAGE plpgsql
 SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE ch rider_identity_challenges; m company_ferry_memberships; target accounts;
 BEGIN
 SELECT * INTO ch FROM rider_identity_challenges WHERE id=challenge AND company_membership_id IS NOT NULL AND purpose='change_rider_phone' FOR UPDATE;
 IF NOT FOUND OR ch.consumed_at IS NOT NULL OR ch.revoked_at IS NOT NULL OR ch.expires_at<=clock_timestamp() OR ch.attempts>=5 THEN RETURN NULL; END IF;
 UPDATE rider_identity_challenges SET attempts=attempts+1 WHERE id=challenge;
 IF ch.code_digest IS DISTINCT FROM digest THEN RETURN NULL; END IF;
 PERFORM FROM accounts WHERE id=ch.requested_by_account_id FOR SHARE;
 SELECT a.* INTO target FROM accounts a JOIN riders r ON r.account_id=a.id WHERE r.id=ch.rider_id AND r.retired_at IS NULL;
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
