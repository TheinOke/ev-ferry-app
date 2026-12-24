SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path = ev_ferry, pg_catalog;

CREATE TYPE seat_pool AS ENUM ('ferry', 'regular', 'shared');
CREATE TYPE booking_status AS ENUM ('held', 'confirmed', 'expired', 'cancelled', 'no_show');
CREATE TYPE offer_status AS ENUM ('pending', 'accepted', 'declined', 'expired', 'withdrawn');
CREATE TYPE ride_event_kind AS ENUM ('boarding', 'exit', 'correction');
CREATE TABLE fare_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  effective daterange NOT NULL CHECK (NOT isempty(effective) AND NOT lower_inf(effective)),
  EXCLUDE USING gist (effective WITH &&)
);
CREATE TABLE fare_tiers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fare_schedule_id uuid NOT NULL REFERENCES fare_schedules,
  stops int4range NOT NULL CHECK (NOT isempty(stops) AND lower(stops) >= 1 AND NOT lower_inf(stops)),
  amount mmk_amount NOT NULL,
  EXCLUDE USING gist (fare_schedule_id WITH =, stops WITH &&)
);
WITH initial AS (INSERT INTO fare_schedules (effective) VALUES (daterange('-infinity'::date, NULL)) RETURNING id)
INSERT INTO fare_tiers (fare_schedule_id, stops, amount)
SELECT id, bounds, amount FROM initial CROSS JOIN (VALUES
  (int4range(1,5),500),(int4range(5,11),1000),(int4range(11,NULL),1500)) AS prices(bounds,amount);

CREATE TABLE departure_seat_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  departure_id uuid NOT NULL REFERENCES departures,
  pool seat_pool NOT NULL,
  seat_limit integer NOT NULL CHECK (seat_limit >= 0),
  UNIQUE (departure_id, pool),
  UNIQUE (id, departure_id)
);
CREATE TABLE bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rider_id uuid NOT NULL REFERENCES riders,
  departure_id uuid NOT NULL REFERENCES departures,
  seat_allocation_id uuid NOT NULL,
  pickup_departure_stop_id uuid NOT NULL,
  dropoff_departure_stop_id uuid NOT NULL,
  sponsoring_membership_id uuid,
  fare_schedule_id uuid REFERENCES fare_schedules,
  quoted_fare mmk_amount NOT NULL,
  status booking_status NOT NULL,
  hold_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (pickup_departure_stop_id <> dropoff_departure_stop_id),
  CHECK ((sponsoring_membership_id IS NULL) = (fare_schedule_id IS NOT NULL)),
  CHECK (sponsoring_membership_id IS NULL OR quoted_fare = 0),
  CHECK (status <> 'held' OR hold_expires_at IS NOT NULL),
  FOREIGN KEY (seat_allocation_id, departure_id) REFERENCES departure_seat_allocations (id, departure_id),
  FOREIGN KEY (pickup_departure_stop_id, departure_id) REFERENCES departure_stops (id, departure_id),
  FOREIGN KEY (dropoff_departure_stop_id, departure_id) REFERENCES departure_stops (id, departure_id),
  FOREIGN KEY (sponsoring_membership_id, rider_id) REFERENCES company_ferry_memberships (id, rider_id),
  UNIQUE (id, rider_id, departure_id)
);
CREATE INDEX bookings_capacity ON bookings (seat_allocation_id, status) WHERE status IN ('held', 'confirmed');
CREATE INDEX bookings_rider_history ON bookings (rider_id, created_at DESC);
CREATE INDEX bookings_hold_expiry ON bookings (hold_expires_at) WHERE status = 'held';
CREATE INDEX bookings_pickup_status ON bookings (departure_id, pickup_departure_stop_id, status);

CREATE TABLE booking_change_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings,
  original_departure_id uuid NOT NULL REFERENCES departures,
  original_pickup_stop_id uuid NOT NULL,
  original_dropoff_stop_id uuid NOT NULL,
  proposed_departure_id uuid NOT NULL REFERENCES departures,
  proposed_pickup_stop_id uuid NOT NULL,
  proposed_dropoff_stop_id uuid NOT NULL,
  proposed_seat_allocation_id uuid NOT NULL,
  offered_by_account_id uuid NOT NULL REFERENCES accounts,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  status offer_status NOT NULL DEFAULT 'pending',
  CHECK (expires_at > created_at),
  FOREIGN KEY (original_pickup_stop_id, original_departure_id) REFERENCES departure_stops (id, departure_id),
  FOREIGN KEY (original_dropoff_stop_id, original_departure_id) REFERENCES departure_stops (id, departure_id),
  FOREIGN KEY (proposed_pickup_stop_id, proposed_departure_id) REFERENCES departure_stops (id, departure_id),
  FOREIGN KEY (proposed_dropoff_stop_id, proposed_departure_id) REFERENCES departure_stops (id, departure_id),
  FOREIGN KEY (proposed_seat_allocation_id, proposed_departure_id) REFERENCES departure_seat_allocations (id, departure_id)
);
CREATE UNIQUE INDEX booking_pending_offer ON booking_change_offers (booking_id) WHERE status = 'pending';
CREATE INDEX booking_offers_capacity ON booking_change_offers (proposed_seat_allocation_id, expires_at) WHERE status = 'pending';

CREATE TABLE rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  departure_id uuid NOT NULL REFERENCES departures,
  rider_id uuid NOT NULL REFERENCES riders,
  booking_id uuid UNIQUE,
  ferry_assignment_id uuid,
  sponsoring_membership_id uuid,
  pickup_stop_id uuid NOT NULL,
  booked_dropoff_stop_id uuid NOT NULL,
  boarded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  dropped_off_at timestamptz,
  actual_dropoff_stop_id uuid,
  CHECK (num_nonnulls(booking_id, ferry_assignment_id) = 1),
  CHECK (ferry_assignment_id IS NULL OR sponsoring_membership_id IS NOT NULL),
  CHECK ((dropped_off_at IS NULL) = (actual_dropoff_stop_id IS NULL)),
  FOREIGN KEY (booking_id, rider_id, departure_id) REFERENCES bookings (id, rider_id, departure_id),
  FOREIGN KEY (ferry_assignment_id, sponsoring_membership_id) REFERENCES ferry_assignments (id, membership_id),
  FOREIGN KEY (sponsoring_membership_id, rider_id) REFERENCES company_ferry_memberships (id, rider_id),
  FOREIGN KEY (pickup_stop_id, departure_id) REFERENCES departure_stops (id, departure_id),
  FOREIGN KEY (booked_dropoff_stop_id, departure_id) REFERENCES departure_stops (id, departure_id),
  FOREIGN KEY (actual_dropoff_stop_id, departure_id) REFERENCES departure_stops (id, departure_id),
  UNIQUE (id, departure_id)
);
CREATE UNIQUE INDEX rides_one_ferry_boarding ON rides (departure_id, rider_id) WHERE ferry_assignment_id IS NOT NULL;
CREATE INDEX rides_rider_history ON rides (rider_id, boarded_at DESC);
CREATE INDEX rides_company_history ON rides (sponsoring_membership_id, boarded_at DESC)
  WHERE sponsoring_membership_id IS NOT NULL;
CREATE INDEX rides_open_run ON rides (departure_id) WHERE dropped_off_at IS NULL;
CREATE TABLE ride_events (
  id uuid PRIMARY KEY,
  ride_id uuid NOT NULL,
  departure_id uuid NOT NULL,
  departure_stop_id uuid NOT NULL,
  actor_account_id uuid NOT NULL REFERENCES accounts,
  departure_assignment_id uuid,
  kind ride_event_kind NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (ride_id, departure_id) REFERENCES rides (id, departure_id),
  FOREIGN KEY (departure_stop_id, departure_id) REFERENCES departure_stops (id, departure_id),
  FOREIGN KEY (departure_assignment_id, departure_id) REFERENCES departure_assignments (id, departure_id)
);
CREATE INDEX ride_events_history ON ride_events (ride_id, occurred_at);

-- All writes affecting a run's inventory must take this lock first.
CREATE FUNCTION lock_departure(run uuid) RETURNS departures
LANGUAGE plpgsql SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE result departures;
BEGIN
  SELECT * INTO STRICT result FROM departures WHERE id = run FOR UPDATE;
  RETURN result;
END
$$;

CREATE FUNCTION has_segment_capacity(allocation uuid, from_position integer, to_position integer,
                                     ignoring_booking uuid DEFAULT NULL)
RETURNS boolean LANGUAGE sql VOLATILE SET search_path = pg_catalog, ev_ferry
AS $$
  SELECT a.seat_limit > 0 AND from_position < to_position AND NOT EXISTS (
    SELECT FROM generate_series(from_position, to_position - 1) AS segment(position)
    WHERE (
      SELECT count(*) FROM bookings b
      JOIN departure_stops p ON p.id = b.pickup_departure_stop_id
      JOIN departure_stops d ON d.id = b.dropoff_departure_stop_id
      WHERE b.seat_allocation_id = a.id AND b.id IS DISTINCT FROM ignoring_booking
        AND (b.status = 'confirmed' OR (b.status = 'held' AND b.hold_expires_at > clock_timestamp()))
        AND segment.position >= p.position AND segment.position < d.position
    ) + (
      SELECT count(*) FROM booking_change_offers o
      JOIN bookings b ON b.id = o.booking_id
      JOIN departure_stops p ON p.id = o.proposed_pickup_stop_id
      JOIN departure_stops d ON d.id = o.proposed_dropoff_stop_id
      JOIN departure_stops original_p ON original_p.id = b.pickup_departure_stop_id
      JOIN departure_stops original_d ON original_d.id = b.dropoff_departure_stop_id
      WHERE o.proposed_seat_allocation_id = a.id AND o.status = 'pending' AND o.expires_at > clock_timestamp()
        AND o.booking_id IS DISTINCT FROM ignoring_booking
        AND segment.position >= p.position AND segment.position < d.position
        AND NOT (b.seat_allocation_id = a.id AND b.status = 'confirmed'
                 AND segment.position >= original_p.position AND segment.position < original_d.position)
    ) + (
      SELECT count(*) FROM rides r JOIN departure_stops p ON p.id = r.pickup_stop_id
      JOIN departure_stops d ON d.id = coalesce(r.actual_dropoff_stop_id, r.booked_dropoff_stop_id)
      WHERE a.pool = 'ferry' AND r.ferry_assignment_id IS NOT NULL AND r.departure_id = a.departure_id
        AND segment.position >= p.position AND segment.position < d.position
    ) >= a.seat_limit
  ) FROM departure_seat_allocations a WHERE a.id = allocation
$$;

CREATE FUNCTION trip_seat_pool(run uuid, sponsored boolean) RETURNS seat_pool
LANGUAGE sql STABLE SET search_path = pg_catalog, ev_ferry
AS $$
  SELECT CASE WHEN w.kind = 'off_peak' THEN 'shared'::seat_pool
              WHEN sponsored THEN 'ferry'::seat_pool ELSE 'regular'::seat_pool END
  FROM departures d JOIN route_patterns p ON p.id = d.route_pattern_id
  JOIN service_windows w ON w.id = p.service_window_id WHERE d.id = run
$$;

CREATE FUNCTION publish_departure(run uuid, regular_seats integer DEFAULT 0) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE candidate departures; seats integer; stop_count integer;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  candidate := lock_departure(run);
  SELECT b.seat_capacity INTO STRICT seats FROM departure_assignments a
  JOIN buses b ON b.id = a.bus_id JOIN drivers v ON v.id = a.driver_id
  WHERE a.departure_id = run AND a.superseded_at IS NULL AND a.operating_period @> candidate.scheduled_start_at
    AND b.available AND b.retired_at IS NULL AND v.available AND v.retired_at IS NULL;
  SELECT count(*) INTO stop_count FROM departure_stops WHERE departure_id = run AND skipped_at IS NULL;
  IF candidate.status <> 'draft' OR regular_seats NOT BETWEEN 0 AND seats OR stop_count < 2
     OR EXISTS (
       SELECT FROM (SELECT scheduled_at, lag(scheduled_at) OVER (ORDER BY position) AS prior
                    FROM departure_stops WHERE departure_id = run AND skipped_at IS NULL) times
       WHERE scheduled_at <= prior OR scheduled_at NOT BETWEEN candidate.scheduled_start_at AND candidate.scheduled_end_at
     ) THEN RAISE EXCEPTION 'Invalid departure publication'; END IF;
  IF trip_seat_pool(run, false) = 'shared' THEN
    INSERT INTO departure_seat_allocations (departure_id, pool, seat_limit) VALUES (run, 'shared', seats);
  ELSE
    INSERT INTO departure_seat_allocations (departure_id, pool, seat_limit)
    VALUES (run, 'regular', regular_seats), (run, 'ferry', seats - regular_seats);
  END IF;
  UPDATE departures SET status = 'published' WHERE id = run;
END
$$;

CREATE FUNCTION request_booking(run uuid, pickup uuid, dropoff uuid, sponsored boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE
  rider uuid := own_rider(); chosen departures; a departure_stops; b departure_stops;
  pool_id uuid; membership uuid; schedule_id uuid; fare mmk_amount := 0; result uuid;
BEGIN
  IF rider IS NULL THEN RAISE insufficient_privilege; END IF;
  chosen := lock_departure(run);
  SELECT * INTO STRICT a FROM departure_stops d WHERE d.id = pickup AND d.departure_id = run;
  SELECT * INTO STRICT b FROM departure_stops d WHERE d.id = dropoff AND d.departure_id = run;
  IF chosen.status NOT IN ('published', 'running') OR a.skipped_at IS NOT NULL OR b.skipped_at IS NOT NULL
     OR a.departed_at IS NOT NULL OR a.position >= b.position THEN RAISE EXCEPTION 'Trip segment is not bookable'; END IF;
  SELECT id INTO STRICT pool_id FROM departure_seat_allocations
  WHERE departure_id = run AND pool = trip_seat_pool(run, sponsored);
  IF sponsored THEN
    IF trip_seat_pool(run, true) <> 'shared' THEN RAISE EXCEPTION 'Sponsored bookings are off-peak only'; END IF;
    SELECT m.id INTO STRICT membership FROM company_ferry_memberships m JOIN companies c ON c.id = m.company_id
    WHERE m.rider_id = rider AND m.effective @> chosen.service_date AND m.cancelled_at IS NULL
      AND m.off_peak_approved AND c.retired_at IS NULL;
  ELSE
    SELECT fs.id, ft.amount INTO STRICT schedule_id, fare FROM fare_schedules fs JOIN fare_tiers ft ON ft.fare_schedule_id = fs.id
    WHERE fs.effective @> chosen.service_date AND ft.stops @> (
      SELECT count(*)::integer FROM departure_stops
      WHERE departure_id = run AND position > a.position AND position <= b.position AND skipped_at IS NULL
    );
  END IF;
  IF NOT coalesce(has_segment_capacity(pool_id, a.position, b.position), false) THEN
    RAISE EXCEPTION USING MESSAGE = 'No capacity on the requested segment', ERRCODE = 'P0001';
  END IF;
  INSERT INTO bookings (rider_id, departure_id, seat_allocation_id, pickup_departure_stop_id,
    dropoff_departure_stop_id, sponsoring_membership_id, fare_schedule_id, quoted_fare, status, hold_expires_at)
  VALUES (rider, run, pool_id, pickup, dropoff, membership, schedule_id, fare,
    CASE WHEN sponsored THEN 'confirmed'::booking_status ELSE 'held'::booking_status END,
    CASE WHEN NOT sponsored THEN clock_timestamp() + interval '5 minutes' END)
  RETURNING id INTO result;
  RETURN result;
END
$$;

CREATE FUNCTION assigned_driver(run uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
  SELECT a.id FROM departure_assignments a JOIN drivers d ON d.id = a.driver_id
  JOIN departures dep ON dep.id = a.departure_id
  WHERE a.departure_id = run AND a.superseded_at IS NULL AND d.account_id = actor_id()
    AND d.available AND d.retired_at IS NULL AND dep.status IN ('published', 'running')
    AND a.operating_period @> dep.scheduled_start_at
$$;

CREATE FUNCTION confirm_run_stop(run uuid, stop uuid, leaving boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE current_stop departure_stops;
BEGIN
  PERFORM lock_departure(run);
  IF assigned_driver(run) IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO STRICT current_stop FROM departure_stops WHERE id = stop AND departure_id = run AND skipped_at IS NULL;
  IF leaving THEN
    IF current_stop.arrived_at IS NULL THEN RAISE EXCEPTION 'Confirm arrival first'; END IF;
    UPDATE departure_stops SET departed_at = coalesce(departed_at, clock_timestamp()) WHERE id = stop;
    UPDATE bookings b SET status = 'no_show' WHERE b.departure_id = run AND b.pickup_departure_stop_id = stop
      AND b.status = 'confirmed' AND NOT EXISTS (SELECT FROM rides r WHERE r.booking_id = b.id);
  ELSE
    IF EXISTS (SELECT FROM departure_stops WHERE departure_id = run AND skipped_at IS NULL
               AND position < current_stop.position AND departed_at IS NULL) THEN
      RAISE EXCEPTION 'Confirm departure from prior stops first';
    END IF;
    UPDATE departure_stops SET arrived_at = coalesce(arrived_at, clock_timestamp()) WHERE id = stop;
    UPDATE departures SET status = 'running' WHERE id = run AND status = 'published';
  END IF;
END
$$;

CREATE FUNCTION board_rider(run uuid, stop uuid, passenger uuid, booking uuid, request_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE
  current_run departures; assignment uuid; current_stop departure_stops;
  booked bookings; ferry ferry_assignments; scheduled_dropoff departure_stops;
  pool_id uuid; result uuid;
BEGIN
  current_run := lock_departure(run);
  assignment := assigned_driver(run);
  IF assignment IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT e.ride_id INTO result FROM ride_events e JOIN rides r ON r.id = e.ride_id
  WHERE e.id = request_id AND e.departure_id = run AND e.departure_stop_id = stop
    AND e.actor_account_id = actor_id() AND e.kind = 'boarding' AND r.rider_id = passenger
    AND r.booking_id IS NOT DISTINCT FROM booking;
  IF FOUND THEN RETURN result; END IF;
  SELECT * INTO STRICT current_stop FROM departure_stops WHERE id = stop AND departure_id = run
    AND arrived_at IS NOT NULL AND departed_at IS NULL AND skipped_at IS NULL;
  IF NOT EXISTS (SELECT FROM riders r JOIN accounts a ON a.id = r.account_id
                 WHERE r.id = passenger AND r.retired_at IS NULL AND a.retired_at IS NULL) THEN
    RAISE EXCEPTION 'Rider is inactive';
  END IF;
  IF booking IS NOT NULL THEN
    SELECT * INTO STRICT booked FROM bookings b WHERE id = booking AND b.rider_id = passenger
      AND b.departure_id = run AND b.status = 'confirmed' AND b.pickup_departure_stop_id = stop;
    IF EXISTS (SELECT FROM departure_stops WHERE id = booked.dropoff_departure_stop_id AND skipped_at IS NOT NULL) THEN
      RAISE EXCEPTION 'Booked drop-off has been skipped';
    END IF;
    INSERT INTO rides (departure_id, rider_id, booking_id, sponsoring_membership_id, pickup_stop_id, booked_dropoff_stop_id)
    VALUES (run, passenger, booking, booked.sponsoring_membership_id, stop, booked.dropoff_departure_stop_id)
    RETURNING id INTO result;
  ELSE
    SELECT f.* INTO STRICT ferry FROM ferry_assignments f
    JOIN company_ferry_memberships m ON m.id = f.membership_id JOIN companies c ON c.id = m.company_id
    JOIN route_patterns p ON p.id = current_run.route_pattern_id AND p.service_window_id = f.service_window_id
    WHERE m.rider_id = passenger AND f.pickup_stop_id = current_stop.stop_id
      AND f.effective @> current_run.service_date AND m.effective @> current_run.service_date
      AND f.cancelled_at IS NULL AND m.cancelled_at IS NULL AND c.retired_at IS NULL;
    SELECT * INTO STRICT scheduled_dropoff FROM departure_stops
    WHERE departure_id = run AND stop_id = ferry.dropoff_stop_id AND position > current_stop.position
      AND skipped_at IS NULL ORDER BY position LIMIT 1;
    SELECT id INTO STRICT pool_id FROM departure_seat_allocations WHERE departure_id = run AND pool = 'ferry';
    IF NOT coalesce(has_segment_capacity(pool_id, current_stop.position, scheduled_dropoff.position), false)
    THEN RAISE EXCEPTION 'Ferry capacity is full'; END IF;
    INSERT INTO rides (departure_id, rider_id, ferry_assignment_id, sponsoring_membership_id, pickup_stop_id, booked_dropoff_stop_id)
    VALUES (run, passenger, ferry.id, ferry.membership_id, stop, scheduled_dropoff.id) RETURNING id INTO result;
  END IF;
  INSERT INTO ride_events (id, ride_id, departure_id, departure_stop_id, actor_account_id, departure_assignment_id, kind)
  VALUES (request_id, result, run, stop, actor_id(), assignment, 'boarding');
  RETURN result;
END
$$;

CREATE FUNCTION rider_exit(ride uuid, stop uuid, request_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE trip rides; assignment uuid;
BEGIN
  SELECT * INTO STRICT trip FROM rides WHERE id = ride;
  PERFORM lock_departure(trip.departure_id);
  assignment := assigned_driver(trip.departure_id);
  IF assignment IS NULL THEN RAISE insufficient_privilege; END IF;
  IF EXISTS (SELECT FROM ride_events WHERE id = request_id AND ride_id = ride AND kind = 'exit'
             AND departure_stop_id = stop AND actor_account_id = actor_id()) THEN RETURN; END IF;
  IF NOT EXISTS (
    SELECT FROM departure_stops here JOIN departure_stops boarded ON boarded.id = trip.pickup_stop_id
    WHERE here.id = stop AND here.departure_id = trip.departure_id AND here.arrived_at IS NOT NULL
      AND here.departed_at IS NULL AND here.skipped_at IS NULL AND here.position > boarded.position
  ) THEN RAISE EXCEPTION 'Exit is outside the active drop-off stop'; END IF;
  UPDATE rides SET actual_dropoff_stop_id = stop, dropped_off_at = clock_timestamp()
  WHERE id = ride AND dropped_off_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ride already ended'; END IF;
  INSERT INTO ride_events (id, ride_id, departure_id, departure_stop_id, actor_account_id, departure_assignment_id, kind)
  VALUES (request_id, ride, trip.departure_id, stop, actor_id(), assignment, 'exit');
END
$$;

ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_change_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE rides ENABLE ROW LEVEL SECURITY;
ALTER TABLE ride_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY booking_read ON bookings FOR SELECT
  USING (rider_id = own_rider() OR is_dispatch() OR can_read_membership(sponsoring_membership_id));
CREATE POLICY offers_read ON booking_change_offers FOR SELECT
  USING (is_dispatch() OR EXISTS (SELECT FROM bookings WHERE id = booking_id AND rider_id = own_rider()));
CREATE POLICY rides_read ON rides FOR SELECT
  USING (rider_id = own_rider() OR is_dispatch() OR can_read_membership(sponsoring_membership_id));
CREATE POLICY events_read ON ride_events FOR SELECT USING (EXISTS (SELECT FROM rides WHERE id = ride_id));

GRANT SELECT ON bookings, booking_change_offers, rides, ride_events, fare_schedules, fare_tiers TO ev_ferry_runtime;
GRANT EXECUTE ON FUNCTION publish_departure(uuid, integer), request_booking(uuid, uuid, uuid, boolean),
  confirm_run_stop(uuid, uuid, boolean), board_rider(uuid, uuid, uuid, uuid, uuid),
  rider_exit(uuid, uuid, uuid) TO ev_ferry_runtime;
