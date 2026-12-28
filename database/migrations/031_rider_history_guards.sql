SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path=ev_ferry,pg_catalog;

-- Recheck the actor after acquiring the common identity lock. The account
-- share lock serializes permission revocation with the authorized operation.
CREATE OR REPLACE FUNCTION lock_regular_rider(passenger uuid) RETURNS uuid LANGUAGE plpgsql
 SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE target uuid;
 BEGIN
 IF NOT customer_service_role() THEN RAISE insufficient_privilege; END IF;
 PERFORM lock_rider_identity();
 PERFORM FROM accounts WHERE id=actor_id() FOR SHARE;
 IF NOT customer_service_role() THEN RAISE insufficient_privilege; END IF;
 SELECT a.id INTO target FROM riders r JOIN accounts a ON a.id=r.account_id WHERE r.id=passenger FOR UPDATE OF a;
 IF NOT regular_rider_eligible(passenger) THEN RETURN NULL; END IF;
 RETURN target;
 END $$;

CREATE FUNCTION guard_rider_restriction_history() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Restriction history is retained'; END IF;
 IF OLD.lifted_at IS NOT NULL OR NEW.lifted_at IS NULL OR
  ROW(NEW.id,NEW.rider_id,NEW.reason,NEW.starts_at,NEW.expires_at,NEW.created_by_account_id)
  IS DISTINCT FROM ROW(OLD.id,OLD.rider_id,OLD.reason,OLD.starts_at,OLD.expires_at,OLD.created_by_account_id)
 THEN RAISE EXCEPTION 'Restriction history can only be resolved once'; END IF;
 RETURN NEW;
 END $$;
CREATE TRIGGER rider_restriction_history_guard BEFORE UPDATE OR DELETE ON rider_restrictions
 FOR EACH ROW EXECUTE FUNCTION guard_rider_restriction_history();
CREATE FUNCTION forbid_rider_identity_revision() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog
 AS $$ BEGIN RAISE EXCEPTION 'Rider identity history is append-only'; END $$;
CREATE TRIGGER rider_identity_history_guard BEFORE UPDATE OR DELETE ON rider_identity_events
 FOR EACH ROW EXECUTE FUNCTION forbid_rider_identity_revision();
