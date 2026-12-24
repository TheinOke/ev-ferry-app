DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ev_ferry_push_worker') THEN
    CREATE ROLE ev_ferry_push_worker NOLOGIN;
  END IF;
END
$$;
GRANT USAGE ON SCHEMA ev_ferry TO ev_ferry_push_worker;
SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path = ev_ferry, pg_catalog;

CREATE TYPE operations_case_kind AS ENUM ('missing_exit', 'capacity_shortfall');
CREATE TYPE alert_scope AS ENUM ('system', 'line', 'departure');
CREATE TYPE delivery_status AS ENUM ('pending', 'sending', 'delivered', 'failed');

CREATE TABLE operations_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  departure_id uuid NOT NULL REFERENCES departures,
  ride_id uuid,
  reviewer_account_id uuid REFERENCES accounts,
  kind operations_case_kind NOT NULL,
  details text NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolved_at timestamptz,
  resolution text,
  CHECK ((kind = 'missing_exit') = (ride_id IS NOT NULL)),
  CHECK ((resolved_at IS NULL AND resolution IS NULL)
         OR (resolved_at IS NOT NULL AND resolution IS NOT NULL AND reviewer_account_id IS NOT NULL)),
  FOREIGN KEY (ride_id, departure_id) REFERENCES rides (id, departure_id)
);
CREATE UNIQUE INDEX cases_single_missing_exit ON operations_cases (ride_id) WHERE kind = 'missing_exit' AND resolved_at IS NULL;
CREATE INDEX cases_queue ON operations_cases (opened_at) WHERE resolved_at IS NULL;

CREATE TABLE service_alerts (
  id uuid PRIMARY KEY,
  published_by_account_id uuid NOT NULL REFERENCES accounts,
  scope alert_scope NOT NULL,
  line_id uuid REFERENCES lines,
  departure_id uuid REFERENCES departures,
  message text NOT NULL CHECK (btrim(message) <> ''),
  published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  withdrawn_at timestamptz,
  CHECK ((scope = 'system' AND num_nonnulls(line_id, departure_id) = 0)
    OR (scope = 'line' AND line_id IS NOT NULL AND departure_id IS NULL)
    OR (scope = 'departure' AND departure_id IS NOT NULL AND line_id IS NULL))
);
CREATE INDEX service_alerts_active_line ON service_alerts (line_id, published_at DESC) WHERE withdrawn_at IS NULL;
CREATE INDEX service_alerts_active_run ON service_alerts (departure_id, published_at DESC) WHERE withdrawn_at IS NULL;
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_account_id uuid NOT NULL REFERENCES accounts,
  service_alert_id uuid REFERENCES service_alerts,
  departure_stop_id uuid REFERENCES departure_stops,
  booking_change_offer_id uuid REFERENCES booking_change_offers,
  message text NOT NULL CHECK (btrim(message) <> ''),
  published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  read_at timestamptz,
  CHECK (num_nonnulls(service_alert_id, departure_stop_id, booking_change_offer_id) = 1),
  UNIQUE (id, recipient_account_id)
);
CREATE UNIQUE INDEX notification_one_alert ON notifications (recipient_account_id, service_alert_id) WHERE service_alert_id IS NOT NULL;
CREATE UNIQUE INDEX notification_one_skip ON notifications (recipient_account_id, departure_stop_id) WHERE departure_stop_id IS NOT NULL;
CREATE UNIQUE INDEX notification_one_offer ON notifications (recipient_account_id, booking_change_offer_id) WHERE booking_change_offer_id IS NOT NULL;
CREATE INDEX notification_inbox ON notifications (recipient_account_id, published_at DESC);

CREATE TABLE notification_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts,
  push_token text NOT NULL CHECK (btrim(push_token) <> ''),
  registered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  retired_at timestamptz,
  UNIQUE (id, account_id)
);
CREATE UNIQUE INDEX notification_devices_live_token ON notification_devices (push_token) WHERE retired_at IS NULL;
CREATE INDEX notification_devices_account ON notification_devices (account_id) WHERE retired_at IS NULL;
CREATE TABLE notification_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id uuid NOT NULL,
  device_id uuid NOT NULL,
  recipient_account_id uuid NOT NULL,
  status delivery_status NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  retry_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  provider_reference text,
  delivered_at timestamptz,
  FOREIGN KEY (notification_id, recipient_account_id) REFERENCES notifications (id, recipient_account_id),
  FOREIGN KEY (device_id, recipient_account_id) REFERENCES notification_devices (id, account_id),
  UNIQUE (notification_id, device_id)
);
CREATE INDEX notification_deliveries_queue ON notification_deliveries (retry_at, id)
  WHERE status IN ('pending', 'sending');

CREATE TABLE admin_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_account_id uuid NOT NULL REFERENCES accounts,
  resource text NOT NULL,
  operation text NOT NULL,
  record_id text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX admin_audit_resource ON admin_audit_events (resource, record_id, occurred_at DESC);

CREATE FUNCTION audit_operator_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE actor uuid := actor_id(); row_id text;
BEGIN
  IF actor IS NOT NULL THEN
    row_id := coalesce(to_jsonb(NEW)->>'id', to_jsonb(NEW)->>'account_id',
                       to_jsonb(OLD)->>'id', to_jsonb(OLD)->>'account_id');
    INSERT INTO admin_audit_events (actor_account_id, resource, operation, record_id)
    VALUES (actor, TG_TABLE_NAME, TG_OP, row_id);
  END IF;
  RETURN NULL;
END
$$;
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['accounts','account_roles','companies','company_hr_memberships',
    'company_ferry_memberships','ferry_assignments','buses','drivers','lines','stops','weekly_departures',
    'route_patterns','departures','departure_stops','departure_assignments','booking_change_offers',
    'operations_cases','service_alerts','charge_disputes','company_invoice_payments'] LOOP
    EXECUTE format(
      'CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON ev_ferry.%I FOR EACH ROW EXECUTE FUNCTION ev_ferry.audit_operator_change()',
      relation);
  END LOOP;
END
$$;

CREATE FUNCTION register_notification_device(token text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE actor uuid := actor_id(); result uuid;
BEGIN
  IF actor IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT id INTO result FROM notification_devices WHERE push_token = token AND account_id = actor AND retired_at IS NULL;
  IF FOUND THEN RETURN result; END IF;
  UPDATE notification_devices SET retired_at = clock_timestamp() WHERE push_token = token AND retired_at IS NULL;
  INSERT INTO notification_devices (account_id, push_token) VALUES (actor, token) RETURNING id INTO result;
  RETURN result;
END
$$;

CREATE FUNCTION publish_sos(request_id uuid, audience alert_scope, alert_message text,
                            line uuid DEFAULT NULL, run uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  INSERT INTO service_alerts (id, published_by_account_id, scope, line_id, departure_id, message)
  VALUES (request_id, actor_id(), audience, line, run, alert_message) ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN
    IF NOT EXISTS (SELECT FROM service_alerts WHERE id = request_id AND published_by_account_id = actor_id()
      AND scope = audience AND line_id IS NOT DISTINCT FROM line AND departure_id IS NOT DISTINCT FROM run
      AND message = alert_message) THEN RAISE EXCEPTION 'SOS request id was reused'; END IF;
    RETURN request_id;
  END IF;
  WITH affected_runs AS (
    SELECT d.id, d.service_date, p.service_window_id
    FROM departures d JOIN route_patterns p ON p.id = d.route_pattern_id
    JOIN service_windows w ON w.id = p.service_window_id
    WHERE (audience = 'departure' AND d.id = run)
       OR (audience = 'line' AND w.line_id = line AND d.status IN ('published', 'running')
           AND d.service_date >= local_service_date())
  ), recipients AS (
    SELECT r.id FROM riders r WHERE audience = 'system'
    UNION SELECT b.rider_id FROM bookings b JOIN affected_runs d ON d.id = b.departure_id
          WHERE b.status = 'confirmed'
    UNION SELECT r.rider_id FROM rides r JOIN affected_runs d ON d.id = r.departure_id WHERE r.dropped_off_at IS NULL
    UNION SELECT m.rider_id FROM affected_runs d JOIN ferry_assignments f ON f.service_window_id = d.service_window_id
          JOIN company_ferry_memberships m ON m.id = f.membership_id JOIN companies c ON c.id = m.company_id
          WHERE f.cancelled_at IS NULL AND m.cancelled_at IS NULL AND c.retired_at IS NULL
            AND f.effective @> d.service_date AND m.effective @> d.service_date
    UNION SELECT m.rider_id FROM ferry_assignments f JOIN service_windows w ON w.id = f.service_window_id
          JOIN company_ferry_memberships m ON m.id = f.membership_id JOIN companies c ON c.id = m.company_id
          WHERE audience = 'line' AND w.line_id = line AND f.cancelled_at IS NULL AND m.cancelled_at IS NULL
            AND f.effective @> local_service_date() AND m.effective @> local_service_date() AND c.retired_at IS NULL
  ), inbox AS (
    INSERT INTO notifications (recipient_account_id, service_alert_id, message)
    SELECT r.account_id, request_id, alert_message FROM recipients z JOIN riders r ON r.id = z.id
    JOIN accounts a ON a.id = r.account_id WHERE r.retired_at IS NULL AND a.retired_at IS NULL
    RETURNING id, recipient_account_id
  )
  INSERT INTO notification_deliveries (notification_id, device_id, recipient_account_id)
  SELECT i.id, d.id, i.recipient_account_id FROM inbox i
  JOIN notification_devices d ON d.account_id = i.recipient_account_id AND d.retired_at IS NULL;
  RETURN request_id;
END
$$;

CREATE FUNCTION claim_push_deliveries(batch_size integer DEFAULT 25)
RETURNS TABLE (delivery_id uuid, push_token text, message text, attempt integer)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
  WITH claimed AS (
    SELECT q.id FROM notification_deliveries q JOIN notification_devices d ON d.id = q.device_id
    WHERE q.status IN ('pending', 'sending') AND q.retry_at <= clock_timestamp() AND d.retired_at IS NULL
    ORDER BY q.retry_at, q.id LIMIT greatest(1, least(batch_size, 100)) FOR UPDATE OF q SKIP LOCKED
  ), leased AS (
    UPDATE notification_deliveries q
    SET status = 'sending', attempts = attempts + 1, retry_at = clock_timestamp() + interval '2 minutes'
    FROM claimed WHERE q.id = claimed.id RETURNING q.*
  )
  SELECT l.id, d.push_token, n.message, l.attempts FROM leased l
  JOIN notification_devices d ON d.id = l.device_id JOIN notifications n ON n.id = l.notification_id
$$;

CREATE FUNCTION finish_push_delivery(delivery uuid, attempt integer, succeeded boolean, reference text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
BEGIN
  UPDATE notification_deliveries SET
    status = CASE WHEN succeeded THEN 'delivered'::delivery_status
                  WHEN attempts >= 5 THEN 'failed'::delivery_status ELSE 'pending'::delivery_status END,
    retry_at = clock_timestamp() + interval '1 minute', provider_reference = reference,
    delivered_at = CASE WHEN succeeded THEN clock_timestamp() END
  WHERE id = delivery AND attempts = attempt AND status = 'sending';
  RETURN FOUND;
END
$$;

CREATE FUNCTION skip_departure_stop(run uuid, stop uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE trip departures;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  trip := lock_departure(run);
  IF trip.status NOT IN ('draft', 'published', 'running') OR
     (SELECT count(*) FROM departure_stops WHERE departure_id = run AND skipped_at IS NULL) <= 2 THEN
    RAISE EXCEPTION 'Cannot skip this stop';
  END IF;
  UPDATE departure_stops SET skipped_at = clock_timestamp() WHERE id = stop AND departure_id = run
    AND arrived_at IS NULL AND skipped_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stop already visited, skipped, or belongs to another run'; END IF;
  UPDATE booking_change_offers SET status = 'withdrawn', responded_at = clock_timestamp()
  WHERE status = 'pending' AND stop IN (proposed_pickup_stop_id, proposed_dropoff_stop_id);
  INSERT INTO notifications (recipient_account_id, departure_stop_id, message)
  SELECT DISTINCT r.account_id, stop, 'Your pickup or drop-off stop is skipped. Check your booking for updates.'
  FROM bookings b JOIN riders r ON r.id = b.rider_id
  WHERE b.departure_id = run AND b.status = 'confirmed' AND stop IN (b.pickup_departure_stop_id, b.dropoff_departure_stop_id)
  ON CONFLICT DO NOTHING;
END
$$;

CREATE FUNCTION offer_booking_change(booking uuid, replacement_run uuid, pickup uuid, dropoff uuid, expires timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE b bookings; original_run uuid; target departures; a departure_stops; z departure_stops; pool_id uuid; result uuid;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  SELECT departure_id INTO STRICT original_run FROM bookings WHERE id = booking;
  PERFORM id FROM departures WHERE id IN (original_run, replacement_run) ORDER BY id FOR UPDATE;
  SELECT * INTO STRICT b FROM bookings WHERE id = booking FOR UPDATE;
  SELECT * INTO STRICT target FROM departures WHERE id = replacement_run;
  SELECT * INTO STRICT a FROM departure_stops WHERE id = pickup AND departure_id = replacement_run;
  SELECT * INTO STRICT z FROM departure_stops WHERE id = dropoff AND departure_id = replacement_run;
  IF b.departure_id <> original_run OR b.status <> 'confirmed' OR expires <= clock_timestamp()
     OR target.status NOT IN ('published', 'running') OR a.skipped_at IS NOT NULL
     OR a.departed_at IS NOT NULL OR z.skipped_at IS NOT NULL OR a.position >= z.position
     OR EXISTS (SELECT FROM rides WHERE booking_id = booking)
     OR (b.sponsoring_membership_id IS NOT NULL AND trip_seat_pool(replacement_run, true) <> 'shared') THEN
    RAISE EXCEPTION 'Booking or replacement unavailable';
  END IF;
  SELECT id INTO STRICT pool_id FROM departure_seat_allocations
  WHERE departure_id = replacement_run AND pool = trip_seat_pool(replacement_run, b.sponsoring_membership_id IS NOT NULL);
  IF NOT coalesce(has_segment_capacity(pool_id, a.position, z.position, b.id), false) THEN
    RAISE EXCEPTION 'No capacity on the requested segment';
  END IF;
  UPDATE booking_change_offers SET status = 'expired', responded_at = clock_timestamp()
  WHERE booking_id = booking AND status = 'pending' AND expires_at <= clock_timestamp();
  INSERT INTO booking_change_offers (booking_id, original_departure_id, original_pickup_stop_id, original_dropoff_stop_id,
    proposed_departure_id, proposed_pickup_stop_id, proposed_dropoff_stop_id, proposed_seat_allocation_id,
    offered_by_account_id, expires_at)
  VALUES (booking, original_run, b.pickup_departure_stop_id, b.dropoff_departure_stop_id,
    replacement_run, pickup, dropoff, pool_id, actor_id(), expires) RETURNING id INTO result;
  INSERT INTO notifications (recipient_account_id, booking_change_offer_id, message)
  SELECT account_id, result, 'Dispatch offered a replacement trip. Open the booking to accept or decline.'
  FROM riders WHERE id = b.rider_id;
  RETURN result;
END
$$;

CREATE FUNCTION respond_to_booking_offer(offer uuid, accept boolean) RETURNS offer_status
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE o booking_change_offers; b bookings; result offer_status;
BEGIN
  SELECT * INTO STRICT o FROM booking_change_offers WHERE id = offer;
  PERFORM id FROM departures WHERE id IN (o.original_departure_id, o.proposed_departure_id) ORDER BY id FOR UPDATE;
  SELECT * INTO STRICT b FROM bookings WHERE id = o.booking_id AND rider_id = own_rider() FOR UPDATE;
  SELECT * INTO STRICT o FROM booking_change_offers WHERE id = offer FOR UPDATE;
  IF o.status <> 'pending' THEN RETURN o.status; END IF;
  IF o.expires_at <= clock_timestamp() THEN result := 'expired';
  ELSIF NOT accept THEN result := 'declined';
  ELSIF b.departure_id <> o.original_departure_id OR b.status NOT IN ('confirmed', 'no_show')
        OR EXISTS (SELECT FROM rides WHERE booking_id = b.id)
        OR NOT EXISTS (SELECT FROM departures WHERE id = o.proposed_departure_id AND status IN ('published', 'running'))
        OR EXISTS (SELECT FROM departure_stops WHERE id IN (o.proposed_pickup_stop_id, o.proposed_dropoff_stop_id)
          AND (skipped_at IS NOT NULL OR departed_at IS NOT NULL)) THEN result := 'withdrawn';
  ELSE
    UPDATE bookings SET departure_id = o.proposed_departure_id, seat_allocation_id = o.proposed_seat_allocation_id,
      pickup_departure_stop_id = o.proposed_pickup_stop_id, dropoff_departure_stop_id = o.proposed_dropoff_stop_id,
      status = 'confirmed'
    WHERE id = b.id;
    result := 'accepted';
  END IF;
  UPDATE booking_change_offers SET status = result, responded_at = clock_timestamp() WHERE id = offer;
  RETURN result;
END
$$;

CREATE FUNCTION finish_departure(run uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE trip departures;
BEGIN
  trip := lock_departure(run);
  IF NOT is_dispatch() AND assigned_driver(run) IS NULL THEN RAISE insufficient_privilege; END IF;
  IF trip.status <> 'running' OR EXISTS (
    SELECT FROM departure_stops WHERE departure_id = run AND skipped_at IS NULL AND departed_at IS NULL
  ) THEN RAISE EXCEPTION 'The run still has open stops'; END IF;
  INSERT INTO operations_cases (departure_id, ride_id, kind, details)
  SELECT run, id, 'missing_exit', 'No exit scan at run completion' FROM rides
  WHERE departure_id = run AND dropped_off_at IS NULL ON CONFLICT DO NOTHING;
  UPDATE departures SET status = 'completed' WHERE id = run;
END
$$;

CREATE FUNCTION flag_capacity_shortfall(run uuid, details text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE result uuid;
BEGIN
  PERFORM lock_departure(run);
  IF assigned_driver(run) IS NULL AND NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  INSERT INTO operations_cases (departure_id, kind, details)
  VALUES (run, 'capacity_shortfall', details) RETURNING id INTO result;
  RETURN result;
END
$$;

CREATE FUNCTION resolve_operations_case(review uuid, note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  UPDATE operations_cases SET reviewer_account_id = actor_id(), resolution = note, resolved_at = clock_timestamp()
  WHERE id = review AND resolved_at IS NULL AND kind = 'capacity_shortfall';
  IF NOT FOUND THEN RAISE EXCEPTION 'Open capacity case not found'; END IF;
END
$$;

CREATE FUNCTION correct_ride_exit(ride uuid, stop uuid, note text, request_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE trip rides; charge overrun_charges; wallet uuid; debit wallet_entries;
  revised mmk_amount; paid bigint;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO STRICT trip FROM rides WHERE id = ride;
  PERFORM lock_departure(trip.departure_id);
  IF EXISTS (SELECT FROM ride_events WHERE id = request_id AND ride_id = ride AND kind = 'correction'
             AND departure_stop_id = stop AND actor_account_id = actor_id()) THEN RETURN; END IF;
  IF NOT EXISTS (SELECT FROM departure_stops a JOIN departure_stops b ON b.id = trip.pickup_stop_id
     WHERE a.id = stop AND a.departure_id = trip.departure_id AND a.position > b.position
       AND a.skipped_at IS NULL AND a.arrived_at IS NOT NULL) THEN RAISE EXCEPTION 'Invalid confirmed exit'; END IF;
  SELECT id INTO wallet FROM rider_wallets WHERE rider_id = trip.rider_id FOR UPDATE;
  UPDATE rides SET actual_dropoff_stop_id = stop, dropped_off_at = coalesce(dropped_off_at, clock_timestamp()) WHERE id = ride;
  INSERT INTO ride_events (id, ride_id, departure_id, departure_stop_id, actor_account_id, kind)
  VALUES (request_id, ride, trip.departure_id, stop, actor_id(), 'correction');
  UPDATE operations_cases SET reviewer_account_id = actor_id(), resolution = note, resolved_at = clock_timestamp()
  WHERE ride_id = ride AND kind = 'missing_exit' AND resolved_at IS NULL;
  SELECT * INTO charge FROM overrun_charges WHERE ride_id = ride FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  revised := coalesce(price_overrun(trip, stop), 0);
  SELECT coalesce(-sum(amount), 0) INTO paid FROM wallet_entries WHERE overrun_charge_id = charge.id;
  IF paid > revised THEN
    SELECT * INTO STRICT debit FROM wallet_entries WHERE overrun_charge_id = charge.id AND kind = 'overrun'
    ORDER BY posted_at DESC LIMIT 1;
    INSERT INTO wallet_entries (wallet_id, booking_id, kind, amount, overrun_charge_id, reverses_entry_id)
    VALUES (wallet, debit.booking_id, 'overrun_credit', paid - revised, charge.id, debit.id);
  END IF;
  UPDATE overrun_charges SET amount = revised, status = CASE
    WHEN revised = 0 THEN 'waived'::overrun_status
    WHEN paid >= revised THEN 'collected'::overrun_status ELSE 'pending'::overrun_status END
  WHERE id = charge.id;
  UPDATE charge_disputes SET reviewer_account_id = actor_id(), resolved_at = clock_timestamp(), decision = note
  WHERE overrun_charge_id = charge.id AND resolved_at IS NULL;
END
$$;

CREATE FUNCTION replace_departure_assignment(run uuid, bus uuid, driver uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE trip departures; capacity integer; result uuid; regular_pool departure_seat_allocations;
  available_seats integer; first_stop integer; last_stop integer;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  trip := lock_departure(run);
  IF trip.status NOT IN ('draft', 'published', 'running') THEN RAISE EXCEPTION 'Inactive departure'; END IF;
  SELECT seat_capacity INTO STRICT capacity FROM buses WHERE id = bus AND available AND retired_at IS NULL;
  IF NOT EXISTS (SELECT FROM drivers d JOIN accounts a ON a.id = d.account_id
                 WHERE d.id = driver AND d.available AND d.retired_at IS NULL AND a.retired_at IS NULL) THEN
    RAISE EXCEPTION 'Replacement driver is unavailable';
  END IF;
  SELECT * INTO regular_pool FROM departure_seat_allocations WHERE departure_id = run AND pool IN ('shared', 'regular');
  IF FOUND THEN
    SELECT capacity - coalesce(sum(seat_limit), 0) INTO available_seats
    FROM departure_seat_allocations WHERE departure_id = run AND id <> regular_pool.id;
    IF available_seats < 0 THEN RAISE EXCEPTION 'Replacement cannot cover reserved ferry seats'; END IF;
    IF available_seats < regular_pool.seat_limit THEN
      SELECT min(position), max(position) INTO first_stop, last_stop FROM departure_stops WHERE departure_id = run;
      UPDATE departure_seat_allocations SET seat_limit = available_seats + 1 WHERE id = regular_pool.id;
      IF NOT coalesce(has_segment_capacity(regular_pool.id, first_stop, last_stop), false) THEN
        RAISE EXCEPTION 'Resolve the replacement seat shortfall first';
      END IF;
      UPDATE departure_seat_allocations SET seat_limit = available_seats WHERE id = regular_pool.id;
    END IF;
  END IF;
  UPDATE departure_assignments SET superseded_at = clock_timestamp() WHERE departure_id = run AND superseded_at IS NULL;
  INSERT INTO departure_assignments (departure_id, bus_id, driver_id, operating_period, recorded_by_account_id)
  VALUES (run, bus, driver, tstzrange(trip.scheduled_start_at, trip.scheduled_end_at, '[)'), actor_id())
  RETURNING id INTO result;
  RETURN result;
END
$$;

CREATE FUNCTION reschedule_departure(run uuid, starts timestamptz) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE trip departures; shift interval;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  trip := lock_departure(run);
  IF trip.status NOT IN ('draft', 'published') OR local_service_date(starts) <> local_service_date(trip.scheduled_start_at) THEN
    RAISE EXCEPTION 'Reschedule an unstarted trip on its original service day';
  END IF;
  shift := starts - trip.scheduled_start_at;
  UPDATE departures SET scheduled_start_at = starts, scheduled_end_at = scheduled_end_at + shift WHERE id = run;
  UPDATE departure_stops SET scheduled_at = scheduled_at + shift WHERE departure_id = run;
  UPDATE departure_assignments
  SET operating_period = tstzrange(lower(operating_period) + shift, upper(operating_period) + shift, '[)')
  WHERE departure_id = run AND superseded_at IS NULL;
END
$$;

ALTER TABLE operations_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_audit_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY case_read ON operations_cases FOR SELECT USING (is_dispatch());
CREATE POLICY alert_read ON service_alerts FOR SELECT USING (is_dispatch() OR EXISTS (
  SELECT FROM notifications n WHERE n.service_alert_id = service_alerts.id AND n.recipient_account_id = actor_id()
));
CREATE POLICY notification_read ON notifications FOR SELECT USING (recipient_account_id = actor_id());
CREATE POLICY notification_mark_read ON notifications FOR UPDATE
  USING (recipient_account_id = actor_id()) WITH CHECK (recipient_account_id = actor_id());
CREATE POLICY audit_read ON admin_audit_events FOR SELECT USING (has_role('root_admin'));
CREATE TRIGGER admin_audit_append_only BEFORE UPDATE OR DELETE ON admin_audit_events
FOR EACH ROW EXECUTE FUNCTION forbid_financial_revision();

CREATE VIEW control_room_runs WITH (security_invoker = true) AS
SELECT d.id, d.service_date, d.status, d.scheduled_start_at, d.scheduled_end_at, w.line_id, w.kind,
       a.bus_id, a.driver_id
FROM departures d JOIN route_patterns p ON p.id = d.route_pattern_id
JOIN service_windows w ON w.id = p.service_window_id
LEFT JOIN departure_assignments a ON a.departure_id = d.id AND a.superseded_at IS NULL
  AND a.operating_period @> d.scheduled_start_at
WHERE is_dispatch();

CREATE VIEW control_room_review WITH (security_invoker = true) AS
SELECT id, kind::text AS kind, opened_at FROM operations_cases WHERE resolved_at IS NULL AND is_dispatch()
UNION ALL
SELECT id, 'charge_dispute', opened_at FROM charge_disputes WHERE resolved_at IS NULL AND is_dispatch();

GRANT SELECT ON operations_cases, service_alerts, notifications, admin_audit_events,
  control_room_runs, control_room_review TO ev_ferry_runtime;
GRANT UPDATE (read_at) ON notifications TO ev_ferry_runtime;
GRANT EXECUTE ON FUNCTION register_notification_device(text), publish_sos(uuid, alert_scope, text, uuid, uuid),
  skip_departure_stop(uuid, uuid), offer_booking_change(uuid, uuid, uuid, uuid, timestamptz),
  respond_to_booking_offer(uuid, boolean), finish_departure(uuid), flag_capacity_shortfall(uuid, text),
  resolve_operations_case(uuid, text), correct_ride_exit(uuid, uuid, text, uuid),
  replace_departure_assignment(uuid, uuid, uuid), reschedule_departure(uuid, timestamptz)
TO ev_ferry_runtime;
GRANT EXECUTE ON FUNCTION claim_push_deliveries(integer),
  finish_push_delivery(uuid, integer, boolean, text) TO ev_ferry_push_worker;

-- After a correction, only collect the part of the charge that has not been paid.
DROP INDEX wallet_entries_single_overrun;
CREATE UNIQUE INDEX wallet_entries_overrun_per_booking ON wallet_entries (overrun_charge_id, booking_id)
  WHERE kind = 'overrun';

CREATE OR REPLACE FUNCTION settle_wallet_booking(booking uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE b bookings; run departures; a departure_stops; z departure_stops;
  wallet rider_wallets; charges uuid[]; extra bigint; run_id uuid;
BEGIN
  SELECT departure_id INTO STRICT run_id FROM bookings WHERE id = booking;
  run := lock_departure(run_id);
  SELECT * INTO STRICT b FROM bookings WHERE id = booking FOR UPDATE;
  IF b.sponsoring_membership_id IS NOT NULL OR b.departure_id <> run_id THEN RETURN false; END IF;
  IF b.status = 'confirmed' THEN RETURN true; END IF;
  IF b.status NOT IN ('held', 'expired') THEN RETURN false; END IF;
  SELECT * INTO STRICT a FROM departure_stops WHERE id = b.pickup_departure_stop_id;
  SELECT * INTO STRICT z FROM departure_stops WHERE id = b.dropoff_departure_stop_id;
  IF run.status NOT IN ('published', 'running') OR a.skipped_at IS NOT NULL OR z.skipped_at IS NOT NULL
     OR a.departed_at IS NOT NULL OR a.position >= z.position
     OR NOT coalesce(has_segment_capacity(b.seat_allocation_id, a.position, z.position, b.id), false) THEN
    UPDATE bookings SET status = 'expired' WHERE id = booking;
    RETURN false;
  END IF;
  SELECT * INTO wallet FROM rider_wallets WHERE rider_id = b.rider_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT array_agg(id), coalesce(sum(amount), 0) INTO charges, extra FROM (
    SELECT c.id, c.amount - coalesce((
      SELECT -sum(e.amount) FROM wallet_entries e WHERE e.overrun_charge_id = c.id
    ), 0) AS amount
    FROM overrun_charges c WHERE c.rider_id = b.rider_id AND c.status = 'pending' ORDER BY c.id FOR UPDATE OF c
  ) due;
  IF wallet.balance < b.quoted_fare + extra THEN RETURN false; END IF;
  IF b.quoted_fare > 0 THEN
    INSERT INTO wallet_entries (wallet_id, booking_id, kind, amount)
    VALUES (wallet.id, booking, 'fare', -b.quoted_fare);
  END IF;
  INSERT INTO wallet_entries (wallet_id, booking_id, kind, amount, overrun_charge_id)
  SELECT wallet.id, booking, 'overrun', -(c.amount - coalesce((
    SELECT -sum(e.amount) FROM wallet_entries e WHERE e.overrun_charge_id = c.id
  ), 0)), c.id FROM overrun_charges c WHERE c.id = ANY(charges);
  UPDATE overrun_charges SET status = 'collected' WHERE id = ANY(charges);
  UPDATE bookings SET status = 'confirmed' WHERE id = booking;
  RETURN true;
END
$$;
