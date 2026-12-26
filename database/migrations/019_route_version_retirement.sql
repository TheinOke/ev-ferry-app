SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path=ev_ferry,pg_catalog;

-- Old versions can be withdrawn without retiring the entire route, once their uses are resolved.
CREATE FUNCTION route_version_dependencies(pattern uuid) RETURNS boolean LANGUAGE sql STABLE
SET search_path=pg_catalog,ev_ferry AS $$
  SELECT EXISTS(SELECT FROM weekly_departures WHERE route_pattern_id=pattern AND retired_at IS NULL)
  OR EXISTS(SELECT FROM departures WHERE route_pattern_id=pattern AND status IN ('draft','published','running'))
  OR EXISTS(
    SELECT FROM route_patterns p JOIN ferry_assignments f ON f.service_window_id=p.service_window_id
    JOIN company_ferry_memberships m ON m.id=f.membership_id JOIN companies c ON c.id=m.company_id
    WHERE p.id=pattern AND f.cancelled_at IS NULL AND m.cancelled_at IS NULL AND c.retired_at IS NULL
      AND f.effective && m.effective AND f.effective && daterange(local_service_date(),NULL)
      AND m.effective && daterange(local_service_date(),NULL)
      AND EXISTS(SELECT FROM route_stops a JOIN route_stops b ON b.route_pattern_id=a.route_pattern_id
        WHERE a.route_pattern_id=pattern AND a.stop_id=f.pickup_stop_id AND b.stop_id=f.dropoff_stop_id AND b.position>a.position)
      AND NOT EXISTS(SELECT FROM route_patterns other JOIN route_stops a ON a.route_pattern_id=other.id
        JOIN route_stops b ON b.route_pattern_id=other.id
        WHERE other.service_window_id=p.service_window_id AND other.id<>pattern AND other.retired_at IS NULL
          AND a.stop_id=f.pickup_stop_id AND b.stop_id=f.dropoff_stop_id AND b.position>a.position)
  )
$$;

CREATE FUNCTION retire_managed_route_version(route uuid, pattern uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
DECLARE target route_patterns;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  PERFORM FROM service_windows WHERE id=route FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO target FROM route_patterns WHERE id=pattern AND service_window_id=route FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF target.retired_at IS NOT NULL THEN RETURN true; END IF;
  IF target.version=(SELECT max(version) FROM route_patterns WHERE service_window_id=route) THEN
    PERFORM schedule_conflict('Retire the route to withdraw its latest version');
  END IF;
  IF route_version_dependencies(pattern) THEN
    PERFORM schedule_conflict('Resolve active timetables, departures and rider assignments before retiring this version');
  END IF;
  UPDATE route_patterns SET retired_at=clock_timestamp() WHERE id=pattern;
  RETURN true;
END
$$;

CREATE OR REPLACE FUNCTION route_version_records(company uuid DEFAULT NULL) RETURNS TABLE (
  route_id uuid, version_id uuid, version integer, line_id uuid, line_name text, service_type text,
  name text, description text, stops jsonb, retired_at timestamptz, latest boolean, retirement_locked boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
BEGIN
  IF NOT is_dispatch() AND (company IS NULL OR NOT can_read_company(company)) THEN RAISE insufficient_privilege; END IF;
  RETURN QUERY SELECT w.id,p.id,p.version,w.line_id,l.name,w.kind::text,coalesce(p.name,l.name),p.description,
    coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'stopId',s.id,'position',r.position,'name',s.name,
      'latitude',s.latitude,'longitude',s.longitude) ORDER BY r.position)
      FROM route_stops r JOIN stops s ON s.id=r.stop_id WHERE r.route_pattern_id=p.id),'[]'::jsonb),
    coalesce(w.retired_at,p.retired_at),
    p.version=(SELECT max(v.version) FROM route_patterns v WHERE v.service_window_id=w.id),
    CASE WHEN p.version=(SELECT max(v.version) FROM route_patterns v WHERE v.service_window_id=w.id)
      THEN active_route_dependencies(w.id) ELSE route_version_dependencies(p.id) END
    FROM service_windows w JOIN lines l ON l.id=w.line_id JOIN route_patterns p ON p.service_window_id=w.id
    WHERE company IS NULL OR route_company_access(w.id,company);
END
$$;

-- Limit company departure visibility to service dates and actual stop pairs covered by the company.
CREATE FUNCTION company_departure_access(run uuid, company uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,ev_ferry AS $$
  SELECT company IS NOT NULL AND can_read_company(company) AND EXISTS(
    SELECT FROM departures d JOIN route_patterns p ON p.id=d.route_pattern_id
    JOIN ferry_assignments f ON f.service_window_id=p.service_window_id
    JOIN company_ferry_memberships m ON m.id=f.membership_id
    JOIN departure_stops pickup ON pickup.departure_id=d.id AND pickup.stop_id=f.pickup_stop_id
    JOIN departure_stops dropoff ON dropoff.departure_id=d.id AND dropoff.stop_id=f.dropoff_stop_id
    WHERE d.id=run AND m.company_id=company AND f.cancelled_at IS NULL AND m.cancelled_at IS NULL
      AND f.effective @> d.service_date AND m.effective @> d.service_date
      AND pickup.position<dropoff.position AND pickup.skipped_at IS NULL AND dropoff.skipped_at IS NULL
  )
$$;

CREATE OR REPLACE FUNCTION managed_departure_records(company uuid DEFAULT NULL) RETURNS TABLE (
  id uuid, timetable_id uuid, route_id uuid, route_version_id uuid, route_version integer, route_name text,
  service_date text, scheduled_start_at timestamptz, scheduled_end_at timestamptz, status text,
  bus_id uuid, driver_id uuid, stops jsonb
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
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
    WHERE CASE WHEN company IS NOT NULL THEN d.status <> 'draft' AND company_departure_access(d.id,company)
      WHEN is_dispatch() THEN true ELSE EXISTS(SELECT FROM departure_assignments da JOIN drivers dr ON dr.id=da.driver_id
        WHERE da.departure_id=d.id AND da.superseded_at IS NULL AND dr.account_id=actor_id() AND dr.retired_at IS NULL) END;
END
$$;
GRANT EXECUTE ON FUNCTION retire_managed_route_version(uuid,uuid) TO ev_ferry_runtime;
