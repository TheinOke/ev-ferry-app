SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path=ev_ferry,pg_catalog;

CREATE OR REPLACE FUNCTION rider_profile_json(passenger uuid) RETURNS jsonb LANGUAGE sql VOLATILE
 SET search_path=pg_catalog,ev_ferry AS $$
 SELECT jsonb_build_object('id',r.id,'accountId',a.id,'fullName',a.display_name,'phone',a.phone,
 'phoneVerified',a.phone_verified_at IS NOT NULL,'registeredAt',r.created_at,
 'accountStatus',CASE WHEN a.disabled_at IS NOT NULL THEN 'inactive' ELSE 'active' END,
 'bookingAccess',CASE WHEN a.disabled_at IS NOT NULL THEN 'inactive' WHEN b.id IS NOT NULL THEN 'restricted' ELSE 'allowed' END,
 'activeRestriction',CASE WHEN b.id IS NOT NULL THEN jsonb_build_object('id',b.id,'reason',b.reason,'startsAt',b.starts_at,'expiresAt',b.expires_at) END)
 FROM riders r JOIN accounts a ON a.id=r.account_id
 LEFT JOIN LATERAL (SELECT * FROM rider_restrictions rr WHERE rr.rider_id=r.id AND rr.starts_at<=clock_timestamp()
 AND rr.lifted_at IS NULL AND (rr.expires_at IS NULL OR rr.expires_at>clock_timestamp()) LIMIT 1) b ON true
 WHERE r.id=passenger AND r.retired_at IS NULL AND a.retired_at IS NULL
$$;

CREATE OR REPLACE FUNCTION claim_ferry_membership() RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE member_id uuid; verified_phone phone_e164;
BEGIN
  PERFORM lock_rider_identity();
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

CREATE OR REPLACE FUNCTION issue_rider_identity_challenge(challenge uuid,kind rider_identity_purpose,number phone_e164,
 full_name text,passenger uuid,digest bytea,previous uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE target accounts; initiator uuid:=actor_id(); old rider_identity_challenges; result rider_identity_challenges; prior_rider uuid; target_account uuid;
 BEGIN
 PERFORM lock_rider_identity();
 IF previous IS NOT NULL THEN
   SELECT * INTO old FROM rider_identity_challenges WHERE id=previous AND purpose=kind FOR UPDATE;
   IF NOT FOUND OR old.consumed_at IS NOT NULL OR old.revoked_at IS NOT NULL
      OR old.requested_by_account_id IS DISTINCT FROM initiator THEN RETURN NULL; END IF;
   number:=old.phone; full_name:=old.display_name; passenger:=old.rider_id;
 END IF;
 IF initiator IS NOT NULL AND NOT customer_service_role() THEN RAISE insufficient_privilege; END IF;
 IF kind='register_rider' THEN
   IF passenger IS NOT NULL OR number IS NULL OR full_name IS NULL OR btrim(full_name)='' THEN RAISE invalid_parameter_value; END IF;
   SELECT r.id INTO prior_rider FROM riders r JOIN accounts a ON a.id=r.account_id WHERE a.phone=number AND a.retired_at IS NULL;
   IF initiator IS NOT NULL AND phone_company_enrolled(number,prior_rider) THEN RETURN NULL; END IF;
 ELSE
   IF initiator IS NULL THEN RAISE insufficient_privilege; END IF;
   target_account:=lock_regular_rider(passenger);
   SELECT a.* INTO target FROM accounts a WHERE a.id=target_account;
   IF NOT FOUND THEN RETURN NULL; END IF;
   IF rider_identity_is_privileged(target.id) AND NOT has_role('root_admin') THEN RAISE insufficient_privilege; END IF;
   IF number IS NULL OR target.phone IS NULL OR target.phone=number OR target.disabled_at IS NOT NULL THEN RAISE invalid_parameter_value; END IF;
   IF EXISTS(SELECT FROM accounts a WHERE a.phone=number AND a.retired_at IS NULL)
   OR phone_company_enrolled(number,NULL) THEN PERFORM schedule_conflict('The proposed phone number is unavailable'); END IF;
   IF EXISTS(SELECT FROM company_ferry_memberships m JOIN companies c ON c.id=m.company_id
     WHERE m.rider_id IS NULL AND m.registered_phone IN (target.phone,number) AND m.cancelled_at IS NULL
       AND c.retired_at IS NULL AND m.effective && daterange(local_service_date(),NULL,'[)')) THEN
     PERFORM schedule_conflict('Resolve pending company enrollment before changing this phone'); END IF;
 END IF;
 IF EXISTS(SELECT FROM rider_identity_challenges c WHERE c.phone=number AND c.purpose=kind
    AND c.created_at>clock_timestamp()-interval '30 seconds') THEN
   RETURN jsonb_build_object('status','limited');
 END IF;
 UPDATE rider_identity_challenges SET revoked_at=clock_timestamp() WHERE phone=number AND purpose=kind
 AND consumed_at IS NULL AND revoked_at IS NULL;
 IF previous IS NOT NULL THEN UPDATE rider_identity_challenges SET revoked_at=clock_timestamp() WHERE id=previous AND revoked_at IS NULL; END IF;
 INSERT INTO rider_identity_challenges(id,purpose,phone,display_name,rider_id,expected_account_phone,
 expected_session_version,requested_by_account_id,code_digest,expires_at)
 VALUES(challenge,kind,number,CASE WHEN kind='register_rider' THEN btrim(full_name) END,passenger,
 target.phone,target.session_version,initiator,digest,clock_timestamp()+interval '5 minutes') RETURNING * INTO result;
 RETURN rider_challenge_summary(result);
 END $$;

CREATE OR REPLACE FUNCTION verify_rider_identity_challenge(challenge uuid,kind rider_identity_purpose,digest bytea) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE ch rider_identity_challenges; target accounts; passenger uuid; enrollment uuid; outcome text; created_profile boolean:=false;
 BEGIN
 PERFORM lock_rider_identity();
 SELECT * INTO ch FROM rider_identity_challenges WHERE id=challenge AND purpose=kind FOR UPDATE;
 IF NOT FOUND OR ch.consumed_at IS NOT NULL OR ch.revoked_at IS NOT NULL OR ch.expires_at<=clock_timestamp() OR ch.attempts>=5 THEN RETURN NULL; END IF;
 UPDATE rider_identity_challenges SET attempts=attempts+1 WHERE id=challenge;
 IF ch.code_digest IS DISTINCT FROM digest THEN RETURN NULL; END IF;
 IF ch.requested_by_account_id IS NOT NULL THEN
   PERFORM FROM accounts WHERE id=ch.requested_by_account_id FOR SHARE;
 END IF;
 IF ch.requested_by_account_id IS NOT NULL AND NOT active_staff_role(ch.requested_by_account_id) THEN
   UPDATE rider_identity_challenges SET revoked_at=clock_timestamp() WHERE id=challenge; RETURN NULL;
 END IF;
 IF kind='register_rider' THEN
   SELECT * INTO target FROM accounts WHERE phone=ch.phone AND retired_at IS NULL FOR UPDATE;
   IF target.id IS NOT NULL THEN
     SELECT id INTO passenger FROM riders WHERE account_id=target.id AND retired_at IS NULL;
     IF target.disabled_at IS NOT NULL OR EXISTS(SELECT FROM riders WHERE account_id=target.id AND retired_at IS NOT NULL) THEN
       UPDATE rider_identity_challenges SET revoked_at=clock_timestamp() WHERE id=challenge;
       RETURN jsonb_build_object('status','unavailable');
     END IF;
   END IF;
   IF ch.requested_by_account_id IS NOT NULL AND phone_company_enrolled(ch.phone,passenger) THEN
     UPDATE rider_identity_challenges SET revoked_at=clock_timestamp() WHERE id=challenge; RETURN jsonb_build_object('status','unavailable');
   END IF;
   IF target.id IS NULL THEN
     INSERT INTO accounts(display_name,phone,phone_verified_at) VALUES(ch.display_name,ch.phone,clock_timestamp())
       ON CONFLICT(phone) WHERE retired_at IS NULL DO NOTHING RETURNING * INTO target;
     IF target.id IS NULL THEN
       SELECT * INTO target FROM accounts WHERE phone=ch.phone AND retired_at IS NULL FOR UPDATE;
       IF target.disabled_at IS NOT NULL THEN RETURN jsonb_build_object('status','unavailable'); END IF;
     END IF;
   END IF;
   UPDATE accounts SET phone_verified_at=coalesce(phone_verified_at,clock_timestamp()) WHERE id=target.id;
   INSERT INTO riders(account_id) VALUES(target.id) ON CONFLICT(account_id) DO NOTHING RETURNING id INTO passenger;
   created_profile:=FOUND;
   IF NOT created_profile THEN SELECT id INTO passenger FROM riders WHERE account_id=target.id AND retired_at IS NULL; END IF;
   IF passenger IS NULL THEN RETURN jsonb_build_object('status','unavailable'); END IF;
   INSERT INTO rider_wallets(rider_id) VALUES(passenger) ON CONFLICT(rider_id) DO NOTHING;
   IF phone_company_enrolled(ch.phone,passenger) THEN
     SELECT m.id INTO enrollment FROM company_ferry_memberships m JOIN companies c ON c.id=m.company_id
      WHERE m.registered_phone=ch.phone AND m.rider_id IS NULL AND m.cancelled_at IS NULL
       AND m.effective @> local_service_date() AND c.retired_at IS NULL FOR UPDATE OF m;
     IF enrollment IS NOT NULL THEN UPDATE company_ferry_memberships SET rider_id=passenger,linked_at=clock_timestamp() WHERE id=enrollment; END IF;
     outcome:='company_enrollment';
   ELSE outcome:=CASE WHEN created_profile THEN 'registered' ELSE 'already_registered' END; END IF;
   IF created_profile THEN INSERT INTO rider_identity_events(rider_id,event_type,initiated_by_account_id,subject_account_id,challenge_id)
   VALUES(passenger,'registered',ch.requested_by_account_id,target.id,challenge); END IF;
 ELSE
   passenger:=ch.rider_id;
   SELECT a.* INTO target FROM accounts a JOIN riders r ON r.account_id=a.id WHERE r.id=passenger;
   IF target.id IS NULL THEN RETURN NULL; END IF;
   target:=lock_user_account(target.id);
   IF NOT regular_rider_eligible(passenger) OR target.disabled_at IS NOT NULL OR target.phone IS DISTINCT FROM ch.expected_account_phone
    OR target.session_version<>ch.expected_session_version OR EXISTS(SELECT FROM accounts WHERE phone=ch.phone AND retired_at IS NULL)
    OR EXISTS(SELECT FROM company_ferry_memberships m JOIN companies c ON c.id=m.company_id WHERE m.rider_id IS NULL
       AND m.registered_phone IN (target.phone,ch.phone) AND m.cancelled_at IS NULL AND c.retired_at IS NULL
       AND m.effective && daterange(local_service_date(),NULL,'[)'))
    OR (rider_identity_is_privileged(target.id) AND NOT EXISTS(SELECT FROM account_roles WHERE account_id=ch.requested_by_account_id
          AND role='root_admin' AND revoked_at IS NULL)) THEN
      UPDATE rider_identity_challenges SET revoked_at=clock_timestamp() WHERE id=challenge; RETURN jsonb_build_object('status','unavailable');
   END IF;
   PERFORM change_account_identity_phone(target.id,ch.phone);
   UPDATE accounts SET phone_verified_at=clock_timestamp() WHERE id=target.id;
   INSERT INTO rider_identity_events(rider_id,event_type,initiated_by_account_id,subject_account_id,challenge_id)
     VALUES(passenger,'phone_changed',ch.requested_by_account_id,target.id,challenge);
   outcome:='phone_changed';
 END IF;
 UPDATE rider_identity_challenges SET consumed_at=clock_timestamp(),result_rider_id=passenger WHERE id=challenge;
 IF ch.requested_by_account_id IS NOT NULL AND (created_profile OR kind='change_rider_phone') THEN
   INSERT INTO admin_audit_events(actor_account_id,resource,operation,record_id)
    VALUES(ch.requested_by_account_id,'rider_identity_events',CASE WHEN created_profile THEN 'INSERT' ELSE 'UPDATE' END,passenger::text);
 END IF;
 RETURN jsonb_build_object('riderId',passenger,'status',outcome);
 END $$;
