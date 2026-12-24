SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path = ev_ferry, pg_catalog;

ALTER TABLE stops ADD COLUMN address text, ADD COLUMN landmark text,
  ADD COLUMN location_locked boolean NOT NULL DEFAULT false;
GRANT INSERT (address, landmark), UPDATE (address, landmark) ON stops TO ev_ferry_runtime;
CREATE INDEX ferry_assignments_pickup_stop ON ferry_assignments (pickup_stop_id);
CREATE INDEX ferry_assignments_dropoff_stop ON ferry_assignments (dropoff_stop_id);
CREATE INDEX departure_stops_physical_stop ON departure_stops (stop_id);

-- Preserve locations already referenced before this migration.
UPDATE stops s SET location_locked = true WHERE
  EXISTS (SELECT FROM route_stops r WHERE r.stop_id = s.id)
  OR EXISTS (SELECT FROM departure_stops d WHERE d.stop_id = s.id)
  OR EXISTS (SELECT FROM ferry_assignments f WHERE f.pickup_stop_id = s.id OR f.dropoff_stop_id = s.id);

CREATE FUNCTION guard_stop_changes() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
BEGIN
  IF OLD.location_locked AND (NOT NEW.location_locked OR NEW.latitude IS DISTINCT FROM OLD.latitude
      OR NEW.longitude IS DISTINCT FROM OLD.longitude) THEN
    RAISE EXCEPTION 'This stop location is protected; create a new stop to relocate it'
      USING ERRCODE = '23514', CONSTRAINT = 'stop_location_locked';
  END IF;
  IF OLD.retired_at IS NULL AND NEW.retired_at IS NOT NULL AND (
    EXISTS (SELECT FROM route_stops r JOIN route_patterns p ON p.id = r.route_pattern_id
            WHERE r.stop_id = OLD.id AND p.retired_at IS NULL)
    OR EXISTS (SELECT FROM departure_stops s JOIN departures d ON d.id = s.departure_id
               WHERE s.stop_id = OLD.id AND d.status IN ('draft', 'published', 'running'))
    OR EXISTS (SELECT FROM ferry_assignments f JOIN company_ferry_memberships m ON m.id = f.membership_id
               JOIN companies c ON c.id = m.company_id
               WHERE (f.pickup_stop_id = OLD.id OR f.dropoff_stop_id = OLD.id)
                 AND f.cancelled_at IS NULL AND m.cancelled_at IS NULL AND c.retired_at IS NULL
                 AND f.effective && m.effective AND f.effective && daterange(local_service_date(), NULL)
                 AND m.effective && daterange(local_service_date(), NULL))
  ) THEN
    RAISE EXCEPTION 'Resolve active routes, rider assignments, and departures before retiring this stop'
      USING ERRCODE = '23514', CONSTRAINT = 'stop_has_active_references';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER stop_change_guard BEFORE UPDATE OF latitude, longitude, location_locked, retired_at ON stops
FOR EACH ROW EXECUTE FUNCTION guard_stop_changes();

-- Lock stop rows in a stable order so new references cannot race with a coordinate change or retirement.
CREATE FUNCTION protect_stop_references(stop_ids uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE stop_record record;
BEGIN
  FOR stop_record IN SELECT id, retired_at, location_locked FROM stops
      WHERE id = ANY(stop_ids) ORDER BY id FOR UPDATE LOOP
    IF stop_record.retired_at IS NOT NULL THEN
      RAISE EXCEPTION 'New active stop references require an active stop'
        USING ERRCODE = '23514', CONSTRAINT = 'stop_reference_requires_active_stop';
    END IF;
    IF NOT stop_record.location_locked THEN
      UPDATE stops SET location_locked = true WHERE id = stop_record.id;
    END IF;
  END LOOP;
END
$$;

CREATE FUNCTION guard_stop_reference() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
BEGIN
  PERFORM protect_stop_references(ARRAY[NEW.stop_id]);
  RETURN NEW;
END
$$;
CREATE TRIGGER route_stop_reference_guard BEFORE INSERT OR UPDATE OF stop_id, route_pattern_id ON route_stops
FOR EACH ROW EXECUTE FUNCTION guard_stop_reference();
CREATE TRIGGER departure_stop_reference_guard BEFORE INSERT OR UPDATE OF stop_id, departure_id ON departure_stops
FOR EACH ROW EXECUTE FUNCTION guard_stop_reference();

CREATE FUNCTION guard_assignment_stop_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM protect_stop_references(ARRAY[NEW.pickup_stop_id, NEW.dropoff_stop_id]);
  ELSIF NEW.pickup_stop_id IS DISTINCT FROM OLD.pickup_stop_id OR NEW.dropoff_stop_id IS DISTINCT FROM OLD.dropoff_stop_id
     OR (NEW.cancelled_at IS NULL AND NEW.effective && daterange(local_service_date(), NULL)) THEN
    PERFORM protect_stop_references(ARRAY[NEW.pickup_stop_id, NEW.dropoff_stop_id]);
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER assignment_stop_reference_guard BEFORE INSERT OR UPDATE OF pickup_stop_id, dropoff_stop_id, effective, cancelled_at, membership_id
ON ferry_assignments FOR EACH ROW EXECUTE FUNCTION guard_assignment_stop_references();

CREATE FUNCTION guard_reactivated_route_stops() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
BEGIN
  PERFORM protect_stop_references(ARRAY(SELECT stop_id FROM route_stops WHERE route_pattern_id = NEW.id));
  RETURN NEW;
END
$$;
CREATE TRIGGER reactivated_route_stop_guard BEFORE UPDATE OF retired_at ON route_patterns
FOR EACH ROW WHEN (OLD.retired_at IS NOT NULL AND NEW.retired_at IS NULL) EXECUTE FUNCTION guard_reactivated_route_stops();

CREATE FUNCTION guard_reactivated_departure_stops() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
BEGIN
  PERFORM protect_stop_references(ARRAY(SELECT stop_id FROM departure_stops WHERE departure_id = NEW.id));
  RETURN NEW;
END
$$;
CREATE TRIGGER reactivated_departure_stop_guard BEFORE UPDATE OF status ON departures
FOR EACH ROW WHEN (OLD.status IN ('completed', 'cancelled') AND NEW.status IN ('draft', 'published', 'running'))
EXECUTE FUNCTION guard_reactivated_departure_stops();
