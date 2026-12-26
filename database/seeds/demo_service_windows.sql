-- Development only. This seed is atomic and is applied once per database.
BEGIN;
SET LOCAL search_path=ev_ferry,pg_catalog;
SELECT pg_advisory_xact_lock(874110020);
CREATE TABLE IF NOT EXISTS ev_ferry_meta.seed_runs (
  name text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
DO $$
DECLARE
  line_ids uuid[]:='{}'; stop_ids uuid[]:='{}'; bus_ids uuid[]:='{}'; driver_ids uuid[]:='{}';
  line_names text[]:=ARRAY['Hlaing Ferry','Yankin Ferry'];
  line_codes text[]:=ARRAY['DEMO-HLAING','DEMO-YANKIN'];
  stop_names text[]:=ARRAY['Demo Hlaing A - Residential','Demo Hlaing B - Junction','Demo Hlaing C - Office',
    'Demo Hlaing D - Market','Demo Hlaing E - Transit','Demo Yankin A - Residential','Demo Yankin B - Junction',
    'Demo Yankin C - Office','Demo Yankin D - Market','Demo Yankin E - Transit'];
  lats numeric[]:=ARRAY[16.8610,16.8490,16.8370,16.8640,16.8460,16.8530,16.8380,16.8250,16.8540,16.8400];
  lngs numeric[]:=ARRAY[96.1200,96.1320,96.1430,96.1410,96.1550,96.1690,96.1770,96.1870,96.1900,96.2020];
  driver_names text[]:=ARRAY['Demo Aung Min','Demo Kyaw Lin','Demo Thura Win','Demo Htet Aung','Demo Zaw Min','Demo Ye Htun'];
  kinds service_kind[]:=ARRAY['morning','off_peak','evening','off_peak']::service_kind[];
  suffixes text[]:=ARRAY['Morning ferry','Daytime off-peak','Evening ferry','Night off-peak'];
  start_times time[]:=ARRAY['07:00','09:00','17:00','18:00']::time[];
  end_times time[]:=ARRAY['09:00','17:00','18:00','01:00']::time[];
  actor uuid; record_id uuid; pattern uuid; line_index integer; route_index integer; trip_index integer;
  stop_base integer; asset_base integer; asset_index integer; stops_for_route uuid[]; times text[]; days integer[];
  route_label text; route_id uuid; stop_times jsonb;
BEGIN
  IF current_database() NOT IN ('ev_ferry','ev_ferry_test') THEN
    RAISE EXCEPTION 'Demo seed requires the EV Ferry development or test database';
  END IF;
  IF EXISTS(SELECT FROM ev_ferry_meta.seed_runs WHERE name='demo_service_windows_v1') THEN
    RAISE NOTICE 'Demo service-window seed already applied'; RETURN;
  END IF;
  SELECT a.id INTO actor FROM accounts a JOIN account_roles r ON r.account_id=a.id
    WHERE a.retired_at IS NULL AND r.revoked_at IS NULL AND r.role IN ('root_admin','dispatcher')
    ORDER BY (r.role='root_admin') DESC,a.id LIMIT 1;
  IF actor IS NULL THEN RAISE EXCEPTION 'An active root or dispatcher account is required to seed demo schedules'; END IF;
  PERFORM set_config('ev_ferry.account_id',actor::text,true);

  FOR line_index IN 1..2 LOOP
    INSERT INTO lines(code,name,description) VALUES(line_codes[line_index],'Demo '||line_names[line_index],
      'Sample office ferry and fixed off-peak service') RETURNING id INTO record_id;
    line_ids:=array_append(line_ids,record_id);
  END LOOP;
  FOR trip_index IN 1..10 LOOP
    INSERT INTO stops(name,latitude,longitude,address)
      VALUES(stop_names[trip_index],lats[trip_index],lngs[trip_index],'Illustrative demo location, Yangon')
      RETURNING id INTO record_id;
    stop_ids:=array_append(stop_ids,record_id);
  END LOOP;
  FOR trip_index IN 1..6 LOOP
    INSERT INTO buses(fleet_number,seat_capacity,registration_number,model)
      VALUES('DEMO-BUS-'||lpad(trip_index::text,2,'0'),CASE WHEN trip_index IN (1,4) THEN 24 ELSE 16 END,
        'DEMO-'||lpad(trip_index::text,4,'0'),'Demo electric shuttle') RETURNING id INTO record_id;
    bus_ids:=array_append(bus_ids,record_id);
    record_id:=register_driver(driver_names[trip_index],('+120255501'||(39+trip_index)::text)::phone_e164,
      'DEMO-LIC-'||lpad(trip_index::text,2,'0'),NULL,true);
    driver_ids:=array_append(driver_ids,record_id);
  END LOOP;
  FOR line_index IN 1..2 LOOP
    stop_base:=(line_index-1)*5;
    asset_base:=(line_index-1)*3;
    FOR route_index IN 1..4 LOOP
      route_label:='Demo '||line_names[line_index]||' - '||suffixes[route_index];
      stops_for_route:=CASE route_index
        WHEN 1 THEN ARRAY[stop_ids[stop_base+1],stop_ids[stop_base+2],stop_ids[stop_base+3]]
        WHEN 2 THEN ARRAY[stop_ids[stop_base+4],stop_ids[stop_base+5],stop_ids[stop_base+3]]
        WHEN 3 THEN ARRAY[stop_ids[stop_base+3],stop_ids[stop_base+2],stop_ids[stop_base+1]]
        ELSE ARRAY[stop_ids[stop_base+3],stop_ids[stop_base+5],stop_ids[stop_base+4]] END;
      route_id:=create_managed_route(line_ids[line_index],kinds[route_index],route_label,
        'Sample 09:00 to 17:00 office schedule; service hours can be adjusted.',
        stops_for_route,
        CASE WHEN line_index=2 AND route_index=2 THEN time '08:30' ELSE start_times[route_index] END,
        CASE WHEN line_index=2 AND route_index=2 THEN time '17:30' ELSE end_times[route_index] END);
      SELECT id INTO STRICT pattern FROM route_patterns WHERE service_window_id=route_id AND version=1;
      asset_index:=asset_base+CASE route_index WHEN 1 THEN 1 WHEN 3 THEN 1 WHEN 2 THEN 2 ELSE 3 END;
      days:=CASE WHEN route_index IN (1,3) THEN ARRAY[1,2,3,4,5] ELSE ARRAY[1,2,3,4,5,6,7] END;
      FOR trip_index IN 1..CASE WHEN route_index=3 THEN 1 ELSE 2 END LOOP
        times:=CASE
          WHEN route_index=1 AND trip_index=1 THEN ARRAY['07:00','07:20','07:45']
          WHEN route_index=1 THEN ARRAY['08:00','08:20','08:45']
          WHEN route_index=2 AND trip_index=1 THEN ARRAY['10:00','10:15','10:35']
          WHEN route_index=2 THEN ARRAY['13:00','13:15','13:35']
          WHEN route_index=3 THEN ARRAY['17:00','17:20','17:45']
          WHEN route_index=4 AND trip_index=1 THEN ARRAY['19:00','19:15','19:35']
          ELSE ARRAY['23:30','23:50','24:15'] END;
        SELECT jsonb_agg(jsonb_build_object('routeStopId',id,'scheduledTime',times[position]) ORDER BY position)
          INTO stop_times FROM route_stops WHERE route_pattern_id=pattern;
        PERFORM save_configured_weekly_timetable(NULL,jsonb_build_object('routeId',route_id,'routeVersionId',pattern,
          'busId',bus_ids[asset_index],'driverId',driver_ids[asset_index],'weekdays',days,'stopTimes',stop_times));
      END LOOP;
    END LOOP;
  END LOOP;
  INSERT INTO ev_ferry_meta.seed_runs(name) VALUES('demo_service_windows_v1');
  RAISE NOTICE 'Seeded 2 demo lines, 10 stops, 8 routes, 6 buses, 6 drivers and 14 weekly timetables';
END
$$;
COMMIT;
