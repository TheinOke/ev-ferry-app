SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path = ev_ferry, pg_catalog;

-- Store service windows on route versions so changes never rewrite historical schedules.
ALTER TABLE route_patterns ADD COLUMN window_starts_at time, ADD COLUMN window_ends_at time;
UPDATE route_patterns p SET window_starts_at=w.starts_at, window_ends_at=w.ends_at
FROM service_windows w WHERE w.id=p.service_window_id AND w.starts_at IS NOT NULL AND w.ends_at IS NOT NULL;
ALTER TABLE route_patterns ADD CONSTRAINT route_version_window_valid CHECK (
  (window_starts_at IS NULL AND window_ends_at IS NULL) OR
  (window_starts_at IS NOT NULL AND window_ends_at IS NOT NULL AND window_starts_at<>window_ends_at
    AND window_starts_at<time '24:00' AND window_ends_at<time '24:00')
);

CREATE FUNCTION snapshot_route_window() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
  SELECT starts_at,ends_at INTO NEW.window_starts_at,NEW.window_ends_at FROM service_windows WHERE id=NEW.service_window_id;
  RETURN NEW;
END
$$;
CREATE TRIGGER snapshot_route_window BEFORE INSERT ON route_patterns
FOR EACH ROW EXECUTE FUNCTION snapshot_route_window();

CREATE FUNCTION require_service_window(start_time time,end_time time) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
  IF start_time IS NULL OR end_time IS NULL OR start_time=end_time OR start_time>=time '24:00' OR end_time>=time '24:00' THEN
    PERFORM schedule_conflict('Select distinct service window start and end times from 00:00 to 23:59:59');
  END IF;
END
$$;

CREATE FUNCTION create_managed_route(line uuid,kind service_kind,label text,detail text,stop_ids uuid[],start_time time,end_time time)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
DECLARE route uuid;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  PERFORM require_service_window(start_time,end_time);
  PERFORM FROM lines WHERE id=line AND retired_at IS NULL FOR SHARE;
  IF NOT FOUND THEN PERFORM schedule_conflict('Route requires an active line'); END IF;
  INSERT INTO service_windows(line_id,kind,starts_at,ends_at) VALUES(line,kind,start_time,end_time) RETURNING id INTO route;
  PERFORM write_route_version(route,label,detail,stop_ids);
  RETURN route;
END
$$;

CREATE OR REPLACE FUNCTION update_managed_route(route uuid,changes jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
DECLARE route_window service_windows; pattern route_patterns; ids uuid[]; label text; detail text;
  start_time time; end_time time;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO route_window FROM service_windows WHERE id=route AND retired_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO pattern FROM route_patterns WHERE service_window_id=route ORDER BY version DESC LIMIT 1;
  IF NOT FOUND OR pattern.retired_at IS NOT NULL THEN PERFORM schedule_conflict('Route is retired'); END IF;
  IF (changes ? 'lineId' AND (changes->>'lineId')::uuid<>route_window.line_id)
    OR (changes ? 'serviceType' AND (changes->>'serviceType')::service_kind<>route_window.kind) THEN
    PERFORM schedule_conflict('Create a separate route to change its line or service type');
  END IF;
  label:=coalesce(changes->>'name',pattern.name);
  detail:=CASE WHEN changes ? 'description' THEN changes->>'description' ELSE pattern.description END;
  ids:=CASE WHEN changes ? 'stops' THEN ARRAY(
    SELECT (s->>'stopId')::uuid FROM jsonb_array_elements(changes->'stops') s ORDER BY (s->>'position')::integer
  ) ELSE route_stop_ids(pattern.id) END;
  start_time:=CASE WHEN changes ? 'startsAt' THEN (changes->>'startsAt')::time ELSE pattern.window_starts_at END;
  end_time:=CASE WHEN changes ? 'endsAt' THEN (changes->>'endsAt')::time ELSE pattern.window_ends_at END;
  IF changes ? 'startsAt' OR changes ? 'endsAt' THEN PERFORM require_service_window(start_time,end_time); END IF;
  IF label IS DISTINCT FROM pattern.name OR detail IS DISTINCT FROM pattern.description
    OR ids IS DISTINCT FROM route_stop_ids(pattern.id) OR start_time IS DISTINCT FROM pattern.window_starts_at
    OR end_time IS DISTINCT FROM pattern.window_ends_at THEN
    UPDATE service_windows SET starts_at=start_time,ends_at=end_time WHERE id=route;
    PERFORM write_route_version(route,label,detail,ids);
  END IF;
  RETURN true;
END
$$;

-- Times are offsets from midnight of the service date. Overnight windows end on the next day.
CREATE FUNCTION service_window_contains(pattern uuid,scheduled interval) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,ev_ferry AS $$
  SELECT CASE WHEN window_starts_at IS NULL THEN true ELSE
    scheduled >= window_starts_at-time '00:00' AND
    scheduled <= window_ends_at-time '00:00' + CASE WHEN window_ends_at<window_starts_at THEN interval '1 day' ELSE interval '0' END
  END FROM route_patterns WHERE id=pattern
$$;

CREATE FUNCTION guard_weekly_stop_service_window() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
  IF NOT coalesce(service_window_contains(NEW.route_pattern_id,NEW.scheduled_offset),false) THEN
    PERFORM schedule_conflict('Scheduled stop times must fall within the route version service window');
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER weekly_stop_service_window_guard BEFORE INSERT OR UPDATE OF route_pattern_id,scheduled_offset ON weekly_stop_times
FOR EACH ROW EXECUTE FUNCTION guard_weekly_stop_service_window();

-- Also check generation from existing timetables (legacy schedules could predate the window validation).
CREATE FUNCTION guard_generated_service_window() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
  IF NEW.weekly_departure_id IS NOT NULL AND (
    NOT coalesce(service_window_contains(NEW.route_pattern_id,(NEW.scheduled_start_at AT TIME ZONE 'Asia/Yangon')-NEW.service_date::timestamp),false)
    OR NOT coalesce(service_window_contains(NEW.route_pattern_id,(NEW.scheduled_end_at AT TIME ZONE 'Asia/Yangon')-NEW.service_date::timestamp),false)
  ) THEN PERFORM schedule_conflict('Timetable stop times fall outside the route version service window'); END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER generated_service_window_guard BEFORE INSERT OR UPDATE OF route_pattern_id,weekly_departure_id,service_date,scheduled_start_at,scheduled_end_at ON departures
FOR EACH ROW EXECUTE FUNCTION guard_generated_service_window();

-- New dashboard schedules require a configured version. Historical unconfigured routes remain readable.
CREATE FUNCTION require_configured_route_version(pattern uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
  IF NOT EXISTS(SELECT FROM route_patterns WHERE id=pattern AND window_starts_at IS NOT NULL AND window_ends_at IS NOT NULL) THEN
    PERFORM schedule_conflict('Configure the route service window and review its timetable before scheduling departures');
  END IF;
END
$$;

CREATE FUNCTION save_configured_weekly_timetable(timetable uuid,changes jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
DECLARE route uuid; pattern uuid; current_pattern uuid;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  IF timetable IS NOT NULL THEN
    SELECT p.service_window_id INTO route FROM weekly_departures w JOIN route_patterns p ON p.id=w.route_pattern_id
      WHERE w.timetable_id=timetable AND w.is_current;
    IF NOT FOUND THEN RETURN NULL; END IF;
  ELSE route:=(changes->>'routeId')::uuid; END IF;
  PERFORM FROM service_windows WHERE id=route AND retired_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN PERFORM schedule_conflict('Route is missing or retired'); END IF;
  IF timetable IS NOT NULL THEN
    SELECT route_pattern_id INTO current_pattern FROM weekly_departures WHERE timetable_id=timetable AND is_current FOR UPDATE;
  END IF;
  pattern:=coalesce((changes->>'routeVersionId')::uuid,current_pattern,
    (SELECT id FROM route_patterns WHERE service_window_id=route AND retired_at IS NULL ORDER BY version DESC LIMIT 1));
  PERFORM require_configured_route_version(pattern);
  RETURN save_weekly_timetable(timetable,changes);
END
$$;

CREATE FUNCTION generate_configured_weekly_departures(timetable uuid,start_date date,end_date date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
DECLARE route uuid; pattern uuid;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  SELECT p.service_window_id INTO route FROM weekly_departures w JOIN route_patterns p ON p.id=w.route_pattern_id
    WHERE w.timetable_id=timetable AND w.is_current;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM FROM service_windows WHERE id=route FOR UPDATE;
  SELECT route_pattern_id INTO pattern FROM weekly_departures WHERE timetable_id=timetable AND is_current FOR UPDATE;
  PERFORM require_configured_route_version(pattern);
  RETURN generate_weekly_departures(timetable,start_date,end_date);
END
$$;

CREATE FUNCTION configured_route_version_records(company uuid DEFAULT NULL) RETURNS TABLE (
  route_id uuid,version_id uuid,version integer,line_id uuid,line_name text,service_type text,
  name text,description text,stops jsonb,retired_at timestamptz,latest boolean,retirement_locked boolean,
  window_starts_at text,window_ends_at text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
  SELECT r.*,p.window_starts_at::text,p.window_ends_at::text
  FROM route_version_records(company) r JOIN route_patterns p ON p.id=r.version_id
$$;

CREATE FUNCTION configured_weekly_timetable_records(company uuid DEFAULT NULL) RETURNS TABLE (
  id uuid,route_id uuid,route_version_id uuid,route_version integer,route_name text,bus_id uuid,driver_id uuid,
  weekdays smallint[],stop_times jsonb,retired_at timestamptz,needs_review boolean,retirement_locked boolean,
  window_starts_at text,window_ends_at text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
  SELECT r.*,p.window_starts_at::text,p.window_ends_at::text
  FROM weekly_timetable_records(company) r JOIN route_patterns p ON p.id=r.route_version_id
$$;

CREATE FUNCTION configured_departure_records(company uuid DEFAULT NULL) RETURNS TABLE (
  id uuid,timetable_id uuid,route_id uuid,route_version_id uuid,route_version integer,route_name text,
  service_date text,scheduled_start_at timestamptz,scheduled_end_at timestamptz,status text,bus_id uuid,driver_id uuid,
  stops jsonb,window_starts_at text,window_ends_at text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
  SELECT r.*,p.window_starts_at::text,p.window_ends_at::text
  FROM managed_departure_records(company) r JOIN route_patterns p ON p.id=r.route_version_id
$$;

GRANT EXECUTE ON FUNCTION create_managed_route(uuid,service_kind,text,text,uuid[],time,time),
  save_configured_weekly_timetable(uuid,jsonb),generate_configured_weekly_departures(uuid,date,date),
  configured_route_version_records(uuid),configured_weekly_timetable_records(uuid),configured_departure_records(uuid)
TO ev_ferry_runtime;
