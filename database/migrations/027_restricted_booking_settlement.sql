SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path=ev_ferry,pg_catalog;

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
  -- Serialize restriction changes with reacquisition; valid existing holds may finish.
  PERFORM require_active_rider(b.rider_id);
  IF (b.status = 'expired' OR b.hold_expires_at <= clock_timestamp()) AND rider_booking_restricted(b.rider_id) THEN
    UPDATE bookings SET status = 'expired' WHERE id = booking;
    RETURN false;
  END IF;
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
