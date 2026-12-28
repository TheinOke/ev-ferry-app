SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path=ev_ferry,pg_catalog;

CREATE FUNCTION customer_service_rider_challenge(challenge uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE ch rider_identity_challenges; passenger uuid;
 BEGIN
 IF NOT customer_service_role() THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO ch FROM rider_identity_challenges WHERE id=challenge AND requested_by_account_id IS NOT NULL
   AND (has_role('root_admin') OR requested_by_account_id=actor_id());
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF ch.purpose='change_rider_phone' THEN
   IF NOT regular_rider_eligible(ch.rider_id) THEN RETURN NULL; END IF;
 ELSE
   SELECT r.id INTO passenger FROM riders r JOIN accounts a ON a.id=r.account_id WHERE a.phone=ch.phone AND a.retired_at IS NULL;
   IF phone_company_enrolled(ch.phone,coalesce(ch.result_rider_id,passenger)) THEN RETURN NULL; END IF;
 END IF;
 RETURN rider_challenge_summary(ch);
 END $$;
GRANT EXECUTE ON FUNCTION customer_service_rider_challenge(uuid) TO ev_ferry_runtime;
