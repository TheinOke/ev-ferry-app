SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path = ev_ferry, pg_catalog;

ALTER TABLE buses ADD COLUMN registration_number text, ADD COLUMN model text;
GRANT INSERT (registration_number, model), UPDATE (registration_number, model) ON buses TO ev_ferry_runtime;
CREATE INDEX weekly_departures_active_bus ON weekly_departures (default_bus_id) WHERE retired_at IS NULL;

CREATE FUNCTION bus_capacity_locked(bus uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, ev_ferry
AS $$
  SELECT EXISTS (
    SELECT FROM departure_assignments a JOIN departures d ON d.id = a.departure_id
    WHERE a.bus_id = bus AND a.superseded_at IS NULL AND d.status IN ('draft', 'published', 'running')
  )
$$;
GRANT EXECUTE ON FUNCTION bus_capacity_locked(uuid) TO ev_ferry_runtime;

CREATE FUNCTION guard_bus_changes() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
BEGIN
  IF NEW.seat_capacity IS DISTINCT FROM OLD.seat_capacity AND bus_capacity_locked(OLD.id) THEN
    RAISE EXCEPTION 'Reassign active departures before changing this bus capacity'
      USING ERRCODE = '23514', CONSTRAINT = 'bus_capacity_locked';
  END IF;
  IF OLD.retired_at IS NULL AND NEW.retired_at IS NOT NULL AND (bus_capacity_locked(OLD.id)
      OR EXISTS (SELECT FROM weekly_departures w WHERE w.default_bus_id = OLD.id AND w.retired_at IS NULL)) THEN
    RAISE EXCEPTION 'Reassign active departures and weekly timetables before retiring this bus'
      USING ERRCODE = '23514', CONSTRAINT = 'bus_has_active_assignments';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER bus_change_guard BEFORE UPDATE OF seat_capacity, retired_at ON buses
FOR EACH ROW EXECUTE FUNCTION guard_bus_changes();

-- The shared lock serializes a new assignment with bus retirement, availability, and capacity edits.
CREATE FUNCTION require_available_bus(bus uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
BEGIN
  PERFORM FROM buses WHERE id = bus AND available AND retired_at IS NULL FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'New assignments require an available, active bus'
      USING ERRCODE = '23514', CONSTRAINT = 'assignment_requires_available_bus';
  END IF;
END
$$;

CREATE FUNCTION guard_weekly_bus_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
BEGIN
  IF NEW.retired_at IS NULL THEN
    IF TG_OP = 'INSERT' THEN
      PERFORM require_available_bus(NEW.default_bus_id);
    ELSIF NEW.default_bus_id IS DISTINCT FROM OLD.default_bus_id OR OLD.retired_at IS NOT NULL THEN
      PERFORM require_available_bus(NEW.default_bus_id);
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER weekly_bus_assignment_guard BEFORE INSERT OR UPDATE OF default_bus_id, retired_at ON weekly_departures
FOR EACH ROW EXECUTE FUNCTION guard_weekly_bus_assignment();

CREATE FUNCTION guard_departure_bus_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
BEGIN
  IF NEW.superseded_at IS NULL THEN
    IF TG_OP = 'INSERT' THEN
      PERFORM require_available_bus(NEW.bus_id);
    ELSIF NEW.bus_id IS DISTINCT FROM OLD.bus_id OR NEW.departure_id IS DISTINCT FROM OLD.departure_id OR OLD.superseded_at IS NOT NULL THEN
      PERFORM require_available_bus(NEW.bus_id);
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER departure_bus_assignment_guard BEFORE INSERT OR UPDATE OF bus_id, departure_id, superseded_at ON departure_assignments
FOR EACH ROW EXECUTE FUNCTION guard_departure_bus_assignment();

-- If a previously inactive run is reopened, its current bus must still be available.
CREATE FUNCTION guard_reactivated_departure_bus() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE assignment record;
BEGIN
  FOR assignment IN SELECT DISTINCT bus_id FROM departure_assignments
      WHERE departure_id = NEW.id AND superseded_at IS NULL ORDER BY bus_id LOOP
    PERFORM require_available_bus(assignment.bus_id);
  END LOOP;
  RETURN NEW;
END
$$;
CREATE TRIGGER reactivated_departure_bus_guard BEFORE UPDATE OF status ON departures
FOR EACH ROW WHEN (OLD.status IN ('completed', 'cancelled') AND NEW.status IN ('draft', 'published', 'running'))
EXECUTE FUNCTION guard_reactivated_departure_bus();

-- Lock the replacement bus before reading its capacity to size seat allocations consistently.
CREATE OR REPLACE FUNCTION replace_departure_assignment(run uuid, bus uuid, driver uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE trip departures; capacity integer; result uuid; regular_pool departure_seat_allocations;
  available_seats integer; first_stop integer; last_stop integer;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  trip := lock_departure(run);
  IF trip.status NOT IN ('draft', 'published', 'running') THEN RAISE EXCEPTION 'Inactive departure'; END IF;
  SELECT seat_capacity INTO STRICT capacity FROM buses WHERE id = bus AND available AND retired_at IS NULL FOR SHARE;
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
