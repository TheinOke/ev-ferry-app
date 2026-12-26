SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path = ev_ferry, pg_catalog;

-- A service window is the stable route identity. Its patterns are immutable versions.
ALTER TABLE service_windows ALTER COLUMN starts_at DROP NOT NULL, ALTER COLUMN ends_at DROP NOT NULL;
ALTER TABLE route_patterns ADD COLUMN name text, ADD COLUMN description text;
UPDATE route_patterns p SET name = l.name || ' ' || replace(w.kind::text, '_', ' ')
FROM service_windows w JOIN lines l ON l.id = w.line_id WHERE p.service_window_id = w.id;
ALTER TABLE weekly_departures ADD COLUMN timetable_id uuid, ADD COLUMN is_current boolean NOT NULL DEFAULT true;
UPDATE weekly_departures SET timetable_id = id;
ALTER TABLE weekly_departures ALTER COLUMN timetable_id SET DEFAULT gen_random_uuid(), ALTER COLUMN timetable_id SET NOT NULL;
CREATE UNIQUE INDEX weekly_current_timetable ON weekly_departures(timetable_id) WHERE is_current;
CREATE INDEX weekly_timetable_history ON weekly_departures(timetable_id);
CREATE INDEX weekly_pattern_active ON weekly_departures(route_pattern_id) WHERE retired_at IS NULL;
CREATE INDEX departures_weekly_status ON departures(weekly_departure_id, status);

CREATE FUNCTION schedule_conflict(message text) RETURNS void LANGUAGE plpgsql
SET search_path = pg_catalog, ev_ferry AS $$
BEGIN RAISE EXCEPTION '%', message USING ERRCODE = '23514'; END
$$;

CREATE FUNCTION route_stop_ids(pattern uuid) RETURNS uuid[] LANGUAGE sql STABLE
SET search_path = pg_catalog, ev_ferry AS $$
  SELECT ARRAY(SELECT stop_id FROM route_stops WHERE route_pattern_id = pattern ORDER BY position)
$$;

CREATE FUNCTION write_route_version(route uuid, label text, detail text, stop_ids uuid[]) RETURNS uuid
LANGUAGE plpgsql SET search_path = pg_catalog, ev_ferry AS $$
DECLARE result uuid; next_version integer;
BEGIN
  IF label IS NULL OR btrim(label) = '' OR cardinality(stop_ids) < 2 OR array_position(stop_ids, NULL) IS NOT NULL THEN
    PERFORM schedule_conflict('Route requires a name and at least two stops');
  END IF;
  IF EXISTS (SELECT FROM unnest(stop_ids) s(id) LEFT JOIN stops st ON st.id = s.id
      WHERE st.id IS NULL OR st.retired_at IS NOT NULL) THEN
    PERFORM schedule_conflict('Route requires existing active stops');
  END IF;
  PERFORM protect_stop_references(stop_ids);
  SELECT coalesce(max(version), 0) + 1 INTO next_version FROM route_patterns WHERE service_window_id = route;
  INSERT INTO route_patterns(service_window_id, version, name, description)
    VALUES (route, next_version, label, detail) RETURNING id INTO result;
  INSERT INTO route_stops(route_pattern_id, stop_id, position)
    SELECT result, stop_id, n::integer FROM unnest(stop_ids) WITH ORDINALITY s(stop_id,n);
  RETURN result;
END
$$;

CREATE FUNCTION create_managed_route(line uuid, kind service_kind, label text, detail text, stop_ids uuid[]) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
DECLARE route uuid;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  PERFORM FROM lines WHERE id = line AND retired_at IS NULL FOR SHARE;
  IF NOT FOUND THEN PERFORM schedule_conflict('Route requires an active line'); END IF;
  INSERT INTO service_windows(line_id, kind) VALUES(line, kind) RETURNING id INTO route;
  PERFORM write_route_version(route, label, detail, stop_ids);
  RETURN route;
END
$$;

CREATE FUNCTION update_managed_route(route uuid, changes jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
DECLARE route_window service_windows; pattern route_patterns; ids uuid[]; label text; detail text;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO route_window FROM service_windows WHERE id = route AND retired_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO pattern FROM route_patterns WHERE service_window_id = route ORDER BY version DESC LIMIT 1;
  IF NOT FOUND OR pattern.retired_at IS NOT NULL THEN PERFORM schedule_conflict('Route is retired'); END IF;
  IF (changes ? 'lineId' AND (changes->>'lineId')::uuid <> route_window.line_id)
      OR (changes ? 'serviceType' AND (changes->>'serviceType')::service_kind <> route_window.kind) THEN
    PERFORM schedule_conflict('Create a separate route to change its line or service type');
  END IF;
  label := coalesce(changes->>'name', pattern.name);
  detail := CASE WHEN changes ? 'description' THEN changes->>'description' ELSE pattern.description END;
  ids := CASE WHEN changes ? 'stops' THEN ARRAY(
    SELECT (s->>'stopId')::uuid FROM jsonb_array_elements(changes->'stops') s ORDER BY (s->>'position')::integer
  ) ELSE route_stop_ids(pattern.id) END;
  IF label IS DISTINCT FROM pattern.name OR detail IS DISTINCT FROM pattern.description OR ids IS DISTINCT FROM route_stop_ids(pattern.id) THEN
    PERFORM write_route_version(route, label, detail, ids);
  END IF;
  RETURN true;
END
$$;

CREATE FUNCTION active_route_dependencies(route uuid) RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, ev_ferry AS $$
  SELECT EXISTS(SELECT FROM weekly_departures w JOIN route_patterns p ON p.id=w.route_pattern_id
    WHERE p.service_window_id=route AND w.retired_at IS NULL)
  OR EXISTS(SELECT FROM departures d JOIN route_patterns p ON p.id=d.route_pattern_id
    WHERE p.service_window_id=route AND d.status IN ('draft','published','running'))
  OR EXISTS(SELECT FROM ferry_assignments f JOIN company_ferry_memberships m ON m.id=f.membership_id
    JOIN companies c ON c.id=m.company_id WHERE f.service_window_id=route AND f.cancelled_at IS NULL
      AND m.cancelled_at IS NULL AND c.retired_at IS NULL AND f.effective && m.effective
      AND f.effective && daterange(local_service_date(),NULL) AND m.effective && daterange(local_service_date(),NULL))
$$;

CREATE FUNCTION retire_managed_route(route uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  PERFORM FROM service_windows WHERE id=route FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF active_route_dependencies(route) THEN PERFORM schedule_conflict('Resolve active timetables, departures and rider assignments before retiring this route'); END IF;
  UPDATE route_patterns SET retired_at=clock_timestamp() WHERE service_window_id=route AND retired_at IS NULL;
  UPDATE service_windows SET retired_at=clock_timestamp() WHERE id=route AND retired_at IS NULL;
  RETURN true;
END
$$;

CREATE FUNCTION route_company_access(route uuid, company uuid) RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, ev_ferry AS $$
  SELECT company IS NOT NULL AND can_read_company(company) AND EXISTS (
    SELECT FROM ferry_assignments f JOIN company_ferry_memberships m ON m.id=f.membership_id
    WHERE f.service_window_id=route AND m.company_id=company AND f.cancelled_at IS NULL AND m.cancelled_at IS NULL
      AND f.effective && m.effective AND f.effective && daterange(local_service_date(),NULL)
      AND m.effective && daterange(local_service_date(),NULL))
$$;

CREATE FUNCTION route_version_records(company uuid DEFAULT NULL) RETURNS TABLE (
  route_id uuid, version_id uuid, version integer, line_id uuid, line_name text, service_type text,
  name text, description text, stops jsonb, retired_at timestamptz, latest boolean, retirement_locked boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
BEGIN
  IF NOT is_dispatch() AND (company IS NULL OR NOT can_read_company(company)) THEN RAISE insufficient_privilege; END IF;
  RETURN QUERY SELECT w.id,p.id,p.version,w.line_id,l.name,w.kind::text,coalesce(p.name,l.name),p.description,
    coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'stopId',s.id,'position',r.position,'name',s.name,
      'latitude',s.latitude,'longitude',s.longitude) ORDER BY r.position)
      FROM route_stops r JOIN stops s ON s.id=r.stop_id WHERE r.route_pattern_id=p.id),'[]'::jsonb),
    coalesce(w.retired_at,p.retired_at),
    p.version=(SELECT max(v.version) FROM route_patterns v WHERE v.service_window_id=w.id),
    active_route_dependencies(w.id)
    FROM service_windows w JOIN lines l ON l.id=w.line_id JOIN route_patterns p ON p.service_window_id=w.id
    WHERE company IS NULL OR route_company_access(w.id,company);
END
$$;

CREATE FUNCTION validate_weekly_times(pattern uuid, stop_times jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, ev_ferry AS $$
DECLARE expected integer; matched integer;
BEGIN
  SELECT count(*) INTO expected FROM route_stops WHERE route_pattern_id=pattern;
  SELECT count(DISTINCT r.id) INTO matched FROM jsonb_array_elements(stop_times) t
    JOIN route_stops r ON r.id=(t->>'routeStopId')::uuid AND r.route_pattern_id=pattern;
  IF expected < 2 OR jsonb_array_length(stop_times) <> expected OR matched <> expected
    OR EXISTS (SELECT FROM route_stops r JOIN stops s ON s.id=r.stop_id WHERE r.route_pattern_id=pattern AND s.retired_at IS NOT NULL)
    OR EXISTS (SELECT FROM (
      SELECT (t->>'scheduledTime')::interval AS offset_time,
        lag((t->>'scheduledTime')::interval) OVER (ORDER BY r.position) AS prior
      FROM jsonb_array_elements(stop_times) t JOIN route_stops r ON r.id=(t->>'routeStopId')::uuid
    ) times WHERE offset_time IS NULL OR offset_time < interval '0' OR offset_time >= interval '48 hours'
      OR offset_time <= prior) THEN
    PERFORM schedule_conflict('Provide one strictly increasing scheduled time for every route stop');
  END IF;
END
$$;

CREATE FUNCTION check_weekly_conflicts(timetable uuid, bus uuid, driver uuid, days smallint[], times jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, ev_ferry AS $$
DECLARE first_time interval; last_time interval;
BEGIN
  -- Serialize changes against other timetable writes for either assigned asset.
  PERFORM FROM buses WHERE id=bus FOR UPDATE;
  PERFORM FROM drivers WHERE id=driver FOR UPDATE;
  PERFORM require_available_bus(bus);
  PERFORM require_available_driver(driver);
  SELECT min((t->>'scheduledTime')::interval),max((t->>'scheduledTime')::interval)
    INTO first_time,last_time FROM jsonb_array_elements(times) t;
  IF EXISTS (
    SELECT FROM weekly_departures w
    CROSS JOIN LATERAL (SELECT min(scheduled_offset) lo,max(scheduled_offset) hi FROM weekly_stop_times WHERE weekly_departure_id=w.id) t
    CROSS JOIN unnest(w.weekdays) existing_day CROSS JOIN unnest(days) new_day
    CROSS JOIN generate_series(-7,7,7) shift
    WHERE w.retired_at IS NULL AND w.timetable_id IS DISTINCT FROM timetable
      AND (w.default_bus_id=bus OR w.default_driver_id=driver)
      AND (new_day*interval '1 day'+first_time < (existing_day+shift)*interval '1 day'+t.hi
      AND (existing_day+shift)*interval '1 day'+t.lo < new_day*interval '1 day'+last_time)
  ) OR EXISTS (
    SELECT FROM unnest(days) a CROSS JOIN unnest(days) b CROSS JOIN generate_series(-7,7,7) shift
    WHERE (a<>b OR shift<>0) AND a*interval '1 day'+first_time < (b+shift)*interval '1 day'+last_time
      AND (b+shift)*interval '1 day'+first_time < a*interval '1 day'+last_time
  ) THEN PERFORM schedule_conflict('Bus or driver has an overlapping weekly timetable'); END IF;
END
$$;

CREATE FUNCTION write_weekly_times(record_id uuid, pattern uuid, times jsonb) RETURNS void
LANGUAGE sql SET search_path = pg_catalog, ev_ferry AS $$
  INSERT INTO weekly_stop_times(weekly_departure_id,route_pattern_id,route_stop_id,scheduled_offset)
  SELECT record_id,pattern,(t->>'routeStopId')::uuid,(t->>'scheduledTime')::interval FROM jsonb_array_elements(times) t
$$;

CREATE FUNCTION weekly_times(record_id uuid) RETURNS jsonb LANGUAGE sql STABLE
SET search_path = pg_catalog, ev_ferry AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('routeStopId',t.route_stop_id,'scheduledTime',
    lpad(floor(extract(epoch FROM t.scheduled_offset)/3600)::text,2,'0') || ':' ||
    lpad((floor(extract(epoch FROM t.scheduled_offset)/60)::integer%60)::text,2,'0') || ':' ||
    lpad((floor(extract(epoch FROM t.scheduled_offset))::integer%60)::text,2,'0')) ORDER BY r.position),'[]'::jsonb)
  FROM weekly_stop_times t JOIN route_stops r ON r.id=t.route_stop_id WHERE t.weekly_departure_id=record_id
$$;

CREATE FUNCTION save_weekly_timetable(timetable uuid, changes jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
DECLARE old weekly_departures; route uuid; pattern uuid; next_pattern uuid; bus uuid; driver uuid;
  days smallint[]; times jsonb; record_id uuid; result uuid;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  IF timetable IS NOT NULL THEN
    SELECT p.service_window_id INTO route FROM weekly_departures w JOIN route_patterns p ON p.id=w.route_pattern_id
      WHERE w.timetable_id=timetable AND w.is_current;
    IF NOT FOUND THEN RETURN NULL; END IF;
  ELSE route := (changes->>'routeId')::uuid; END IF;
  PERFORM FROM service_windows WHERE id=route AND retired_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN PERFORM schedule_conflict('Route is missing or retired'); END IF;
  IF timetable IS NOT NULL THEN
    SELECT * INTO old FROM weekly_departures WHERE timetable_id=timetable AND is_current FOR UPDATE;
    IF old.retired_at IS NOT NULL THEN PERFORM schedule_conflict('Timetable is retired'); END IF;
  END IF;
  SELECT id INTO next_pattern FROM route_patterns WHERE service_window_id=route AND retired_at IS NULL ORDER BY version DESC LIMIT 1;
  pattern := coalesce((changes->>'routeVersionId')::uuid,old.route_pattern_id,next_pattern);
  IF pattern IS NULL OR NOT EXISTS(SELECT FROM route_patterns WHERE id=pattern AND service_window_id=route AND retired_at IS NULL) THEN
    PERFORM schedule_conflict('Route version is missing or retired');
  END IF;
  IF (timetable IS NULL OR pattern IS DISTINCT FROM old.route_pattern_id) AND pattern IS DISTINCT FROM next_pattern THEN
    PERFORM schedule_conflict('Select the latest route version and review its stop times');
  END IF;
  IF timetable IS NOT NULL AND pattern IS DISTINCT FROM old.route_pattern_id AND NOT changes ? 'stopTimes' THEN
    PERFORM schedule_conflict('Review all stop times before switching route versions');
  END IF;
  bus := coalesce((changes->>'busId')::uuid,old.default_bus_id);
  driver := coalesce((changes->>'driverId')::uuid,old.default_driver_id);
  days := CASE WHEN changes ? 'weekdays' THEN ARRAY(SELECT DISTINCT value::smallint FROM jsonb_array_elements_text(changes->'weekdays') ORDER BY 1)
    ELSE old.weekdays END;
  times := coalesce(changes->'stopTimes',weekly_times(old.id));
  PERFORM validate_weekly_times(pattern,times);
  IF days IS NULL OR cardinality(days)=0 OR NOT days <@ ARRAY[1,2,3,4,5,6,7]::smallint[] THEN PERFORM schedule_conflict('Select operating weekdays'); END IF;
  PERFORM check_weekly_conflicts(timetable,bus,driver,days,times);
  IF timetable IS NULL OR pattern IS DISTINCT FROM old.route_pattern_id THEN
    result := coalesce(timetable,gen_random_uuid());
    IF timetable IS NOT NULL THEN UPDATE weekly_departures SET is_current=false,retired_at=clock_timestamp() WHERE id=old.id; END IF;
    INSERT INTO weekly_departures(timetable_id,route_pattern_id,default_bus_id,default_driver_id,weekdays)
      VALUES(result,pattern,bus,driver,days) RETURNING id INTO record_id;
  ELSE
    result:=timetable; record_id:=old.id;
    UPDATE weekly_departures SET default_bus_id=bus,default_driver_id=driver,weekdays=days WHERE id=record_id;
    DELETE FROM weekly_stop_times WHERE weekly_departure_id=record_id;
  END IF;
  PERFORM write_weekly_times(record_id,pattern,times);
  RETURN result;
END
$$;

CREATE FUNCTION weekly_retirement_locked(timetable uuid) RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, ev_ferry AS $$
  SELECT EXISTS(SELECT FROM departures d JOIN weekly_departures w ON w.id=d.weekly_departure_id
    WHERE w.timetable_id=timetable AND d.status IN ('draft','published','running'))
$$;

CREATE FUNCTION retire_weekly_timetable(timetable uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
DECLARE route uuid;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  SELECT p.service_window_id INTO route FROM weekly_departures w JOIN route_patterns p ON p.id=w.route_pattern_id
    WHERE w.timetable_id=timetable AND w.is_current;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM FROM service_windows WHERE id=route FOR UPDATE;
  IF weekly_retirement_locked(timetable) THEN PERFORM schedule_conflict('Resolve active departures before retiring this timetable'); END IF;
  UPDATE weekly_departures SET retired_at=clock_timestamp() WHERE timetable_id=timetable AND is_current AND retired_at IS NULL;
  RETURN true;
END
$$;

CREATE FUNCTION weekly_timetable_records(company uuid DEFAULT NULL) RETURNS TABLE (
  id uuid, route_id uuid, route_version_id uuid, route_version integer, route_name text, bus_id uuid, driver_id uuid,
  weekdays smallint[], stop_times jsonb, retired_at timestamptz, needs_review boolean, retirement_locked boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
BEGIN
  IF NOT is_dispatch() AND (company IS NULL OR NOT can_read_company(company)) THEN RAISE insufficient_privilege; END IF;
  RETURN QUERY SELECT w.timetable_id,p.service_window_id,p.id,p.version,coalesce(p.name,l.name),
    w.default_bus_id,w.default_driver_id,w.weekdays,weekly_times(w.id),w.retired_at,
    p.version < (SELECT max(v.version) FROM route_patterns v WHERE v.service_window_id=p.service_window_id),
    weekly_retirement_locked(w.timetable_id)
    FROM weekly_departures w JOIN route_patterns p ON p.id=w.route_pattern_id
    JOIN service_windows sw ON sw.id=p.service_window_id JOIN lines l ON l.id=sw.line_id
    WHERE w.is_current AND (company IS NULL OR route_company_access(p.service_window_id,company));
END
$$;

CREATE FUNCTION generate_weekly_departures(timetable uuid, start_date date, end_date date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
DECLARE route uuid; schedule weekly_departures; day date; run uuid; results jsonb := '[]'; reason text;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  IF start_date IS NULL OR end_date IS NULL OR end_date < start_date OR end_date-start_date > 365 THEN
    PERFORM schedule_conflict('Select a valid date range of up to 366 days');
  END IF;
  SELECT p.service_window_id INTO route FROM weekly_departures w JOIN route_patterns p ON p.id=w.route_pattern_id
    WHERE w.timetable_id=timetable AND w.is_current;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM FROM service_windows WHERE id=route AND retired_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN PERFORM schedule_conflict('Route is retired'); END IF;
  SELECT * INTO schedule FROM weekly_departures WHERE timetable_id=timetable AND is_current FOR UPDATE;
  IF schedule.retired_at IS NOT NULL THEN PERFORM schedule_conflict('Timetable is retired'); END IF;
  FOR day IN SELECT start_date+n FROM generate_series(0,end_date-start_date) n LOOP
    SELECT d.id INTO run FROM departures d JOIN weekly_departures w ON w.id=d.weekly_departure_id
      WHERE w.timetable_id=timetable AND d.service_date=day LIMIT 1;
    IF FOUND THEN
      results:=results||jsonb_build_array(jsonb_build_object('date',day,'status','existing','departureId',run));
    ELSIF NOT extract(isodow FROM day)=ANY(schedule.weekdays) THEN
      results:=results||jsonb_build_array(jsonb_build_object('date',day,'status','skipped','reason','Not an operating weekday'));
    ELSE
      BEGIN
        run:=materialize_departure(schedule.id,day);
        results:=results||jsonb_build_array(jsonb_build_object('date',day,'status','generated','departureId',run));
      EXCEPTION WHEN exclusion_violation OR check_violation OR raise_exception THEN
        reason:=CASE WHEN SQLSTATE='23P01' THEN 'Bus or driver has a conflicting departure' ELSE SQLERRM END;
        results:=results||jsonb_build_array(jsonb_build_object('date',day,'status','skipped','reason',reason));
      END;
    END IF;
  END LOOP;
  RETURN results;
END
$$;

CREATE FUNCTION managed_departure_records(company uuid DEFAULT NULL) RETURNS TABLE (
  id uuid, timetable_id uuid, route_id uuid, route_version_id uuid, route_version integer, route_name text,
  service_date text, scheduled_start_at timestamptz, scheduled_end_at timestamptz, status text,
  bus_id uuid, driver_id uuid, stops jsonb
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, ev_ferry AS $$
BEGIN
  IF NOT is_dispatch() AND company IS NOT NULL AND NOT can_read_company(company) THEN RAISE insufficient_privilege; END IF;
  RETURN QUERY SELECT d.id,w.timetable_id,p.service_window_id,p.id,p.version,coalesce(p.name,l.name),
    d.service_date::text,d.scheduled_start_at,d.scheduled_end_at,d.status::text,a.bus_id,a.driver_id,
    coalesce((SELECT jsonb_agg(jsonb_build_object('id',ds.id,'stopId',ds.stop_id,'name',s.name,'position',ds.position,
      'scheduledAt',ds.scheduled_at) ORDER BY ds.position) FROM departure_stops ds JOIN stops s ON s.id=ds.stop_id WHERE ds.departure_id=d.id),'[]'::jsonb)
    FROM departures d JOIN route_patterns p ON p.id=d.route_pattern_id JOIN service_windows sw ON sw.id=p.service_window_id
    JOIN lines l ON l.id=sw.line_id LEFT JOIN weekly_departures w ON w.id=d.weekly_departure_id
    LEFT JOIN LATERAL (SELECT da.bus_id,da.driver_id FROM departure_assignments da WHERE da.departure_id=d.id
      ORDER BY (da.superseded_at IS NULL) DESC,da.recorded_at DESC LIMIT 1) a ON true
    WHERE CASE WHEN company IS NOT NULL THEN d.status <> 'draft' AND route_company_access(p.service_window_id,company)
      WHEN is_dispatch() THEN true ELSE EXISTS(SELECT FROM departure_assignments da JOIN drivers dr ON dr.id=da.driver_id
        WHERE da.departure_id=d.id AND da.superseded_at IS NULL AND dr.account_id=actor_id() AND dr.retired_at IS NULL) END;
END
$$;

GRANT EXECUTE ON FUNCTION create_managed_route(uuid,service_kind,text,text,uuid[]),update_managed_route(uuid,jsonb),
  retire_managed_route(uuid),route_version_records(uuid),save_weekly_timetable(uuid,jsonb),retire_weekly_timetable(uuid),
  weekly_timetable_records(uuid),generate_weekly_departures(uuid,date,date),managed_departure_records(uuid) TO ev_ferry_runtime;
