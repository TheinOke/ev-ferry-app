CREATE EXTENSION btree_gist WITH SCHEMA ev_ferry;
SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path = ev_ferry, pg_catalog;

CREATE TYPE service_kind AS ENUM ('morning', 'evening', 'off_peak');
CREATE TYPE departure_status AS ENUM ('draft', 'published', 'running', 'completed', 'cancelled');

CREATE TABLE buses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fleet_number text NOT NULL UNIQUE CHECK (btrim(fleet_number) <> ''),
  seat_capacity integer NOT NULL CHECK (seat_capacity > 0),
  available boolean NOT NULL DEFAULT true,
  retired_at timestamptz
);
CREATE TABLE drivers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL UNIQUE REFERENCES accounts,
  available boolean NOT NULL DEFAULT true,
  retired_at timestamptz
);
CREATE TABLE lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (btrim(code) <> ''),
  name text NOT NULL CHECK (btrim(name) <> ''),
  retired_at timestamptz
);
CREATE UNIQUE INDEX lines_active_code ON lines (lower(code)) WHERE retired_at IS NULL;

CREATE TABLE stops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (btrim(name) <> ''),
  latitude numeric(9,6) NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude numeric(9,6) NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  retired_at timestamptz
);
CREATE TABLE service_windows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id uuid NOT NULL REFERENCES lines,
  kind service_kind NOT NULL,
  starts_at time NOT NULL,
  ends_at time NOT NULL,
  retired_at timestamptz,
  CHECK (starts_at <> ends_at),
  UNIQUE (id, kind)
);
CREATE INDEX service_windows_line ON service_windows (line_id, kind) WHERE retired_at IS NULL;

CREATE TABLE route_patterns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_window_id uuid NOT NULL REFERENCES service_windows,
  version integer NOT NULL CHECK (version > 0),
  retired_at timestamptz,
  UNIQUE (service_window_id, version)
);
CREATE TABLE route_stops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_pattern_id uuid NOT NULL REFERENCES route_patterns,
  stop_id uuid NOT NULL REFERENCES stops,
  position integer NOT NULL CHECK (position > 0),
  UNIQUE (route_pattern_id, position),
  UNIQUE (id, route_pattern_id),
  UNIQUE (id, route_pattern_id, stop_id)
);
CREATE INDEX route_stops_stop_lookup ON route_stops (stop_id);

CREATE TABLE weekly_departures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_pattern_id uuid NOT NULL REFERENCES route_patterns,
  default_bus_id uuid NOT NULL REFERENCES buses,
  default_driver_id uuid NOT NULL REFERENCES drivers,
  weekdays smallint[] NOT NULL,
  retired_at timestamptz,
  CHECK (cardinality(weekdays) > 0 AND weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[]),
  UNIQUE (id, route_pattern_id)
);
CREATE TABLE weekly_stop_times (
  weekly_departure_id uuid NOT NULL,
  route_pattern_id uuid NOT NULL,
  route_stop_id uuid NOT NULL,
  scheduled_offset interval NOT NULL CHECK (scheduled_offset >= interval '0' AND scheduled_offset < interval '48 hours' AND extract(year FROM scheduled_offset) = 0 AND extract(month FROM scheduled_offset) = 0),
  PRIMARY KEY (weekly_departure_id, route_stop_id),
  FOREIGN KEY (weekly_departure_id, route_pattern_id) REFERENCES weekly_departures (id, route_pattern_id),
  FOREIGN KEY (route_stop_id, route_pattern_id) REFERENCES route_stops (id, route_pattern_id)
);
CREATE TABLE departures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_pattern_id uuid NOT NULL REFERENCES route_patterns,
  weekly_departure_id uuid,
  service_date date NOT NULL,
  scheduled_start_at timestamptz NOT NULL,
  scheduled_end_at timestamptz NOT NULL,
  status departure_status NOT NULL DEFAULT 'draft',
  CHECK (scheduled_start_at < scheduled_end_at),
  FOREIGN KEY (weekly_departure_id, route_pattern_id) REFERENCES weekly_departures (id, route_pattern_id),
  UNIQUE (weekly_departure_id, service_date),
  UNIQUE (id, route_pattern_id)
);
CREATE INDEX departures_pattern_time ON departures (route_pattern_id, scheduled_start_at);
CREATE INDEX departures_run_board ON departures (service_date, scheduled_start_at);

CREATE TABLE departure_stops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  departure_id uuid NOT NULL,
  route_pattern_id uuid NOT NULL,
  stop_id uuid NOT NULL REFERENCES stops,
  source_route_stop_id uuid,
  position integer NOT NULL CHECK (position > 0),
  scheduled_at timestamptz NOT NULL,
  skipped_at timestamptz,
  arrived_at timestamptz,
  departed_at timestamptz,
  CHECK (departed_at IS NULL OR (arrived_at IS NOT NULL AND departed_at >= arrived_at)),
  FOREIGN KEY (departure_id, route_pattern_id) REFERENCES departures (id, route_pattern_id),
  FOREIGN KEY (source_route_stop_id, route_pattern_id, stop_id) REFERENCES route_stops (id, route_pattern_id, stop_id),
  UNIQUE (departure_id, position),
  UNIQUE (id, departure_id)
);
CREATE INDEX departure_stops_pickup ON departure_stops (stop_id, scheduled_at) WHERE skipped_at IS NULL;

CREATE TABLE departure_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  departure_id uuid NOT NULL REFERENCES departures,
  bus_id uuid NOT NULL REFERENCES buses,
  driver_id uuid NOT NULL REFERENCES drivers,
  operating_period tstzrange NOT NULL,
  recorded_by_account_id uuid REFERENCES accounts,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  superseded_at timestamptz,
  CHECK (NOT isempty(operating_period) AND NOT lower_inf(operating_period)
         AND NOT upper_inf(operating_period) AND lower_inc(operating_period) AND NOT upper_inc(operating_period)),
  UNIQUE (id, departure_id),
  EXCLUDE USING gist (departure_id WITH =, operating_period WITH &&) WHERE (superseded_at IS NULL),
  EXCLUDE USING gist (bus_id WITH =, operating_period WITH &&) WHERE (superseded_at IS NULL),
  EXCLUDE USING gist (driver_id WITH =, operating_period WITH &&) WHERE (superseded_at IS NULL)
);
CREATE INDEX departure_assignments_history ON departure_assignments (departure_id, recorded_at DESC);

CREATE FUNCTION is_dispatch() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$ SELECT has_role('dispatcher') OR has_role('root_admin') $$;

CREATE FUNCTION materialize_departure(template_id uuid, on_date date) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE
  schedule weekly_departures;
  first_offset interval;
  last_offset interval;
  expected_stops integer;
  timed_stops integer;
  midnight timestamptz := on_date::timestamp AT TIME ZONE 'Asia/Yangon';
  result uuid;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO STRICT schedule FROM weekly_departures WHERE id = template_id FOR UPDATE;
  SELECT id INTO result FROM departures WHERE weekly_departure_id = template_id AND service_date = on_date;
  IF FOUND THEN RETURN result; END IF;
  IF schedule.retired_at IS NOT NULL OR NOT (extract(isodow FROM on_date) = ANY(schedule.weekdays))
     OR NOT EXISTS (SELECT FROM buses WHERE id = schedule.default_bus_id AND available AND retired_at IS NULL)
     OR NOT EXISTS (SELECT FROM drivers d JOIN accounts a ON a.id = d.account_id
                    WHERE d.id = schedule.default_driver_id AND d.available AND d.retired_at IS NULL AND a.retired_at IS NULL)
     OR NOT EXISTS (SELECT FROM route_patterns p JOIN service_windows w ON w.id = p.service_window_id
                    JOIN lines l ON l.id = w.line_id WHERE p.id = schedule.route_pattern_id
                    AND p.retired_at IS NULL AND w.retired_at IS NULL AND l.retired_at IS NULL) THEN
    RAISE EXCEPTION 'Weekly departure is unavailable on that date';
  END IF;

  SELECT count(*) INTO expected_stops FROM route_stops WHERE route_pattern_id = schedule.route_pattern_id;
  SELECT count(*), min(scheduled_offset), max(scheduled_offset)
    INTO timed_stops, first_offset, last_offset FROM weekly_stop_times WHERE weekly_departure_id = template_id;
  IF expected_stops < 2 OR expected_stops <> timed_stops OR EXISTS (
    SELECT FROM (
      SELECT t.scheduled_offset, lag(t.scheduled_offset) OVER (ORDER BY s.position) AS previous_time
      FROM weekly_stop_times t JOIN route_stops s ON s.id = t.route_stop_id
      WHERE t.weekly_departure_id = template_id
    ) ordered_times WHERE scheduled_offset <= previous_time
  ) OR EXISTS (
    SELECT FROM route_stops s JOIN stops p ON p.id = s.stop_id
    WHERE s.route_pattern_id = schedule.route_pattern_id AND p.retired_at IS NOT NULL
  ) THEN RAISE EXCEPTION 'Invalid stop timetable'; END IF;

  INSERT INTO departures (route_pattern_id, weekly_departure_id, service_date, scheduled_start_at, scheduled_end_at)
  VALUES (schedule.route_pattern_id, template_id, on_date, midnight + first_offset, midnight + last_offset)
  RETURNING id INTO result;
  INSERT INTO departure_stops (departure_id, route_pattern_id, stop_id, source_route_stop_id, position, scheduled_at)
  SELECT result, s.route_pattern_id, s.stop_id, s.id, s.position, midnight + t.scheduled_offset
  FROM weekly_stop_times t JOIN route_stops s ON s.id = t.route_stop_id WHERE t.weekly_departure_id = template_id;
  INSERT INTO departure_assignments (departure_id, bus_id, driver_id, operating_period, recorded_by_account_id)
  VALUES (result, schedule.default_bus_id, schedule.default_driver_id,
          tstzrange(midnight + first_offset, midnight + last_offset, '[)'), actor_id());
  RETURN result;
END
$$;

ALTER TABLE drivers ENABLE ROW LEVEL SECURITY;
CREATE POLICY drivers_read ON drivers FOR SELECT USING (account_id = actor_id() OR is_dispatch());

ALTER TABLE departure_assignments ENABLE ROW LEVEL SECURITY;
CREATE POLICY departure_assignments_read ON departure_assignments FOR SELECT
  USING (is_dispatch() OR EXISTS (SELECT FROM drivers WHERE id = driver_id AND account_id = actor_id()));

ALTER TABLE departures ENABLE ROW LEVEL SECURITY;
CREATE POLICY departures_read ON departures FOR SELECT USING (status <> 'draft' OR is_dispatch());

ALTER TABLE departure_stops ENABLE ROW LEVEL SECURITY;
CREATE POLICY departure_stops_read ON departure_stops FOR SELECT
  USING (EXISTS (SELECT FROM departures d WHERE d.id = departure_id));

GRANT SELECT ON lines, stops, service_windows, route_patterns, route_stops,
  departures, departure_stops, drivers, departure_assignments TO ev_ferry_runtime;
GRANT EXECUTE ON FUNCTION is_dispatch(), materialize_departure(uuid, date) TO ev_ferry_runtime;
