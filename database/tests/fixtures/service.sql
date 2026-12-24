INSERT INTO accounts (display_name) VALUES ('Test Dispatcher') RETURNING id AS dispatcher \gset
INSERT INTO account_roles (account_id, role) VALUES (:'dispatcher', 'dispatcher');
INSERT INTO accounts (display_name) VALUES ('Test Driver') RETURNING id AS driver_account \gset
INSERT INTO drivers (account_id) VALUES (:'driver_account') RETURNING id AS driver \gset
INSERT INTO buses (fleet_number, seat_capacity) VALUES ('test-bus', 2) RETURNING id AS bus \gset
INSERT INTO lines (code, name) VALUES ('test-line', 'Test Line') RETURNING id AS line \gset
INSERT INTO service_windows (line_id, kind, starts_at, ends_at)
VALUES (:'line', 'off_peak', '10:00', '16:00') RETURNING id AS service_window \gset
INSERT INTO route_patterns (service_window_id, version) VALUES (:'service_window', 1) RETURNING id AS pattern \gset
INSERT INTO stops (name, latitude, longitude) VALUES ('A', 16.8, 96.1) RETURNING id AS stop_a \gset
INSERT INTO stops (name, latitude, longitude) VALUES ('B', 16.9, 96.1) RETURNING id AS stop_b \gset
INSERT INTO stops (name, latitude, longitude) VALUES ('C', 17.0, 96.1) RETURNING id AS stop_c \gset
INSERT INTO route_stops (route_pattern_id, stop_id, position)
VALUES (:'pattern', :'stop_a', 1), (:'pattern', :'stop_b', 2), (:'pattern', :'stop_c', 3);
INSERT INTO weekly_departures (route_pattern_id, default_bus_id, default_driver_id, weekdays)
VALUES (:'pattern', :'bus', :'driver', ARRAY[3,4]::smallint[]) RETURNING id AS weekly \gset
INSERT INTO weekly_stop_times (weekly_departure_id, route_pattern_id, route_stop_id, scheduled_offset)
SELECT :'weekly', :'pattern', id, interval '10 hours' + (position - 1) * interval '15 minutes'
FROM route_stops WHERE route_pattern_id = :'pattern';
