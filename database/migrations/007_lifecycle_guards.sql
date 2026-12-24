SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path = ev_ferry, pg_catalog;

CREATE FUNCTION retire_service_record(resource text, record uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE updated integer;
BEGIN
  IF resource IN ('accounts', 'companies', 'riders') THEN
    IF NOT has_role('root_admin') THEN RAISE insufficient_privilege; END IF;
  ELSIF resource IN ('buses', 'drivers', 'lines', 'stops', 'service_windows', 'route_patterns', 'weekly_departures') THEN
    IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  ELSE
    RAISE EXCEPTION 'Resource cannot be retired';
  END IF;
  IF resource IN ('buses', 'drivers') AND EXISTS (
    SELECT FROM departure_assignments a JOIN departures d ON d.id = a.departure_id
    WHERE a.superseded_at IS NULL AND d.status IN ('draft', 'published', 'running')
      AND (CASE resource WHEN 'buses' THEN a.bus_id ELSE a.driver_id END) = record
  ) THEN RAISE EXCEPTION 'Reassign active departures before retiring this resource'; END IF;
  EXECUTE format('UPDATE ev_ferry.%I SET retired_at = clock_timestamp() WHERE id = $1 AND retired_at IS NULL', resource)
    USING record;
  GET DIAGNOSTICS updated = ROW_COUNT;
  RETURN updated = 1;
END
$$;

CREATE FUNCTION create_one_off_departure(pattern uuid, day date, bus uuid, driver uuid, times timestamptz[])
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE result uuid; expected integer;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  IF NOT EXISTS (
    SELECT FROM route_patterns p JOIN service_windows w ON w.id = p.service_window_id JOIN lines l ON l.id = w.line_id
    WHERE p.id = pattern AND p.retired_at IS NULL AND w.retired_at IS NULL AND l.retired_at IS NULL
  ) THEN RAISE EXCEPTION 'Route unavailable'; END IF;
  SELECT count(*) INTO expected FROM route_stops WHERE route_pattern_id = pattern;
  IF expected < 2 OR array_ndims(times) IS DISTINCT FROM 1
     OR array_lower(times, 1) IS DISTINCT FROM 1 OR cardinality(times) <> expected
     OR local_service_date(times[1]) NOT BETWEEN day AND day + 1 OR EXISTS (
       SELECT FROM unnest(times) WITH ORDINALITY x(t, n)
       WHERE t IS NULL OR (n > 1 AND t <= times[n::integer - 1])
     ) OR EXISTS (
       SELECT FROM route_stops r JOIN stops s ON s.id = r.stop_id
       WHERE r.route_pattern_id = pattern AND s.retired_at IS NOT NULL
     ) THEN RAISE EXCEPTION 'Invalid stop timetable'; END IF;
  INSERT INTO departures (route_pattern_id, service_date, scheduled_start_at, scheduled_end_at)
  VALUES (pattern, day, times[1], times[expected]) RETURNING id INTO result;
  INSERT INTO departure_stops (departure_id, route_pattern_id, stop_id, source_route_stop_id, position, scheduled_at)
  SELECT result, pattern, stop_id, id, position, times[(row_number() OVER (ORDER BY position))::integer]
  FROM route_stops WHERE route_pattern_id = pattern;
  PERFORM replace_departure_assignment(result, bus, driver);
  RETURN result;
END
$$;

CREATE FUNCTION add_detour_stop(run uuid, physical_stop uuid, scheduled timestamptz) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE trip departures; result uuid; insert_at integer; position_shift integer;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  trip := lock_departure(run);
  IF trip.status NOT IN ('draft', 'published', 'running')
     OR scheduled NOT BETWEEN trip.scheduled_start_at AND trip.scheduled_end_at
     OR NOT EXISTS (SELECT FROM stops WHERE id = physical_stop AND retired_at IS NULL)
     OR EXISTS (SELECT FROM departure_stops WHERE departure_id = run AND scheduled_at = scheduled)
     OR EXISTS (SELECT FROM departure_stops WHERE departure_id = run AND scheduled_at >= scheduled AND arrived_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Detour stop is outside the remaining stop timetable';
  END IF;
  SELECT coalesce(min(position) FILTER (WHERE scheduled_at > scheduled), max(position) + 1),
         max(position) + 1 INTO insert_at, position_shift
  FROM departure_stops WHERE departure_id = run;
  UPDATE departure_stops SET position = position + position_shift WHERE departure_id = run AND position >= insert_at;
  UPDATE departure_stops SET position = position - position_shift + 1
  WHERE departure_id = run AND position >= insert_at + position_shift;
  INSERT INTO departure_stops (departure_id, route_pattern_id, stop_id, position, scheduled_at)
  VALUES (run, trip.route_pattern_id, physical_stop, insert_at, scheduled) RETURNING id INTO result;
  RETURN result;
END
$$;

ALTER TABLE rides ADD COLUMN confirmed_offboard_at timestamptz;
ALTER TYPE ride_event_kind ADD VALUE 'onboard_check';

CREATE FUNCTION pending_exit_checks(run uuid, stop uuid) RETURNS TABLE (ride_id uuid, rider_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE here departure_stops;
BEGIN
  IF assigned_driver(run) IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO STRICT here FROM departure_stops WHERE id = stop AND departure_id = run
    AND arrived_at IS NOT NULL AND departed_at IS NULL AND skipped_at IS NULL;
  IF NOT EXISTS (SELECT FROM departure_stops WHERE departure_id = run AND position > here.position AND skipped_at IS NULL)
     OR NOT EXISTS (
       SELECT FROM departure_seat_allocations a WHERE a.departure_id = run
       AND NOT has_segment_capacity(a.id, here.position, here.position + 1)
     ) THEN RETURN; END IF;
  RETURN QUERY SELECT r.id, r.rider_id FROM rides r JOIN departure_stops d ON d.id = r.booked_dropoff_stop_id
  WHERE r.departure_id = run AND d.position <= here.position AND r.dropped_off_at IS NULL
    AND r.confirmed_offboard_at IS NULL;
END
$$;

CREATE FUNCTION confirm_passenger_onboard(ride uuid, stop uuid, aboard boolean, request_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE trip rides; assignment uuid;
BEGIN
  SELECT * INTO STRICT trip FROM rides WHERE id = ride;
  PERFORM lock_departure(trip.departure_id);
  assignment := assigned_driver(trip.departure_id);
  IF assignment IS NULL THEN RAISE insufficient_privilege; END IF;
  IF EXISTS (SELECT FROM ride_events WHERE id = request_id AND ride_id = ride
      AND kind = 'onboard_check' AND departure_stop_id = stop AND actor_account_id = actor_id()) THEN RETURN; END IF;
  IF NOT EXISTS (SELECT FROM departure_stops d JOIN departure_stops p ON p.id = trip.booked_dropoff_stop_id
    WHERE d.id = stop AND d.departure_id = trip.departure_id AND d.position >= p.position AND d.arrived_at IS NOT NULL
      AND d.departed_at IS NULL AND d.skipped_at IS NULL) OR aboard IS NULL THEN
    RAISE EXCEPTION 'Invalid occupancy check';
  END IF;
  UPDATE rides SET confirmed_offboard_at = CASE WHEN NOT aboard THEN clock_timestamp() END
  WHERE id = ride AND dropped_off_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ride already ended'; END IF;
  INSERT INTO ride_events (id, ride_id, departure_id, departure_stop_id, actor_account_id, departure_assignment_id, kind)
  VALUES (request_id, ride, trip.departure_id, stop, actor_id(), assignment, 'onboard_check');
END
$$;

CREATE FUNCTION enforce_physical_capacity() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE maximum integer;
BEGIN
  PERFORM lock_departure(NEW.departure_id);
  SELECT b.seat_capacity INTO STRICT maximum FROM departure_assignments a JOIN buses b ON b.id = a.bus_id
  JOIN departures d ON d.id = a.departure_id
  WHERE a.departure_id = NEW.departure_id AND a.superseded_at IS NULL
    AND a.operating_period @> d.scheduled_start_at;
  IF (SELECT count(*) FROM rides WHERE departure_id = NEW.departure_id
      AND dropped_off_at IS NULL AND confirmed_offboard_at IS NULL) >= maximum THEN
    RAISE EXCEPTION 'Bus is at physical capacity; confirm who is still aboard before boarding';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER rides_physical_capacity BEFORE INSERT ON rides
FOR EACH ROW EXECUTE FUNCTION enforce_physical_capacity();

GRANT EXECUTE ON FUNCTION retire_service_record(text, uuid),
  create_one_off_departure(uuid, date, uuid, uuid, timestamptz[]),
  add_detour_stop(uuid, uuid, timestamptz), pending_exit_checks(uuid, uuid),
  confirm_passenger_onboard(uuid, uuid, boolean, uuid) TO ev_ferry_runtime;
