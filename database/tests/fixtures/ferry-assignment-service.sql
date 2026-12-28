\ir service.sql
INSERT INTO service_windows(line_id,kind,starts_at,ends_at) VALUES(:'line','morning','07:00','09:00') RETURNING id AS morning \gset
INSERT INTO service_windows(line_id,kind,starts_at,ends_at) VALUES(:'line','evening','17:00','19:00') RETURNING id AS evening \gset
INSERT INTO route_patterns(service_window_id,version,name) VALUES(:'morning',1,'Morning Test Route') RETURNING id AS morning_pattern \gset
INSERT INTO route_patterns(service_window_id,version,name) VALUES(:'evening',1,'Evening Test Route') RETURNING id AS evening_pattern \gset
INSERT INTO route_stops(route_pattern_id,stop_id,position) VALUES
 (:'morning_pattern',:'stop_a',1),(:'morning_pattern',:'stop_b',2),(:'morning_pattern',:'stop_c',3),
 (:'evening_pattern',:'stop_c',1),(:'evening_pattern',:'stop_b',2),(:'evening_pattern',:'stop_a',3);
INSERT INTO weekly_departures(route_pattern_id,default_bus_id,default_driver_id,weekdays)
 VALUES(:'morning_pattern',:'bus',:'driver',ARRAY[1,2,3,4,5,6,7]::smallint[]) RETURNING id AS morning_weekly \gset
INSERT INTO weekly_stop_times(weekly_departure_id,route_pattern_id,route_stop_id,scheduled_offset)
 SELECT :'morning_weekly',:'morning_pattern',id,interval '7 hours'+(position-1)*interval '15 minutes'
 FROM route_stops WHERE route_pattern_id=:'morning_pattern';
SELECT set_config('ev_ferry.account_id',:'dispatcher',true);
SELECT materialize_departure(:'morning_weekly',local_service_date()) AS morning_run \gset
SELECT id AS pickup_run FROM departure_stops WHERE departure_id=:'morning_run' AND position=1 \gset
SELECT id AS dropoff_run FROM departure_stops WHERE departure_id=:'morning_run' AND position=2 \gset
SELECT publish_departure(:'morning_run',0);
