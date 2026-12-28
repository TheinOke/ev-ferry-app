BEGIN;
SET LOCAL search_path=ev_ferry,pg_catalog;
SELECT provision_staff_account('History Support','+12025550891','rider_support') AS support \gset
INSERT INTO accounts(display_name,phone,phone_verified_at) VALUES('History Rider','+12025550892',now()) RETURNING id AS account \gset
INSERT INTO riders(account_id) VALUES(:'account') RETURNING id AS rider \gset
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'support',true);
SELECT update_regular_rider(:'rider','History Updated');
SELECT restrict_regular_rider(:'rider',NULL,'Restriction history');
SELECT customer_service_rider(:'rider')->'activeRestriction'->>'id' AS restriction \gset
SELECT lift_regular_rider_restriction(:'rider',:'restriction','Resolved');
RESET ROLE;
DO $$BEGIN
 BEGIN
   DELETE FROM rider_restrictions WHERE reason='Restriction history';
   RAISE EXCEPTION 'Restriction history was deleted';
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM<>'Restriction history is retained' THEN RAISE; END IF;
 END;
 BEGIN
   UPDATE rider_restrictions SET reason='Overwritten' WHERE reason='Restriction history';
   RAISE EXCEPTION 'Restriction reason was overwritten';
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM<>'Restriction history can only be resolved once' THEN RAISE; END IF;
 END;
 BEGIN
   DELETE FROM rider_identity_events WHERE rider_id IN (SELECT r.id FROM riders r JOIN accounts a ON a.id=r.account_id WHERE a.phone='+12025550892');
   RAISE EXCEPTION 'Identity history was deleted';
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM<>'Rider identity history is append-only' THEN RAISE; END IF;
 END;
END$$;
ROLLBACK;
