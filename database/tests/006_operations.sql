BEGIN;
SET LOCAL search_path = ev_ferry, pg_catalog;
\ir fixtures/service.sql
\ir fixtures/bookable.sql

SELECT publish_departure(:'run');
SELECT materialize_departure(:'weekly', '2026-12-24') AS replacement \gset
SELECT publish_departure(:'replacement');
SELECT id AS ra FROM departure_stops WHERE departure_id = :'replacement' AND position = 1 \gset
SELECT id AS rc FROM departure_stops WHERE departure_id = :'replacement' AND position = 3 \gset
INSERT INTO buses (fleet_number, seat_capacity) VALUES ('small', 1);

SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'passenger1', true);
SELECT register_notification_device('test-device');
SELECT request_booking(:'run', :'b', :'c') AS booking \gset
RESET ROLE;
UPDATE bookings SET status = 'confirmed' WHERE id = :'booking';

SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'dispatcher', true);
SELECT skip_departure_stop(:'run', :'b');
SELECT offer_booking_change(:'booking', :'replacement', :'ra', :'rc', clock_timestamp() + interval '10 minutes') AS offer \gset
SELECT publish_sos('20000000-0000-0000-0000-000000000013', 'departure', 'Departure alert', NULL, :'run');
SELECT publish_sos('20000000-0000-0000-0000-000000000013', 'departure', 'Departure alert', NULL, :'run');
SELECT set_config('ev_ferry.account_id', :'passenger2', true);
DO $$
BEGIN
  IF EXISTS (SELECT FROM notifications) OR EXISTS (SELECT FROM service_alerts) OR EXISTS (SELECT FROM control_room_runs) THEN
    RAISE EXCEPTION 'Another rider can see an affected rider or dispatcher record';
  END IF;
END
$$;

SELECT set_config('ev_ferry.account_id', :'passenger1', true);
SELECT respond_to_booking_offer(:'offer', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM notifications) <> 3 OR (SELECT count(*) FROM service_alerts) <> 1 THEN
    RAISE EXCEPTION 'SOS, detour, and offer notification isolation failed';
  END IF;
END
$$;
RESET ROLE;

SET LOCAL ROLE ev_ferry_push_worker;
SELECT delivery_id, attempt FROM claim_push_deliveries() \gset
SELECT finish_push_delivery(:'delivery_id', :'attempt', false);
RESET ROLE;
UPDATE notification_deliveries SET retry_at = clock_timestamp() WHERE id = :'delivery_id';
SET LOCAL ROLE ev_ferry_push_worker;
SELECT delivery_id, attempt FROM claim_push_deliveries() \gset
SELECT finish_push_delivery(:'delivery_id', :'attempt', true, 'test-provider-receipt');
RESET ROLE;

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM booking_change_offers o JOIN bookings b ON b.id = o.booking_id
       WHERE o.status = 'accepted' AND b.departure_id = o.proposed_departure_id)
     OR NOT EXISTS (SELECT FROM notification_deliveries WHERE status = 'delivered' AND attempts = 2)
     OR NOT EXISTS (SELECT FROM admin_audit_events WHERE resource = 'service_alerts') THEN
    RAISE EXCEPTION 'Offer, push retry, or audit history failed';
  END IF;
END
$$;
ROLLBACK;
