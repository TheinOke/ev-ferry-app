INSERT INTO accounts (display_name) VALUES ('Test Rider One') RETURNING id AS passenger1 \gset
INSERT INTO accounts (display_name) VALUES ('Test Rider Two') RETURNING id AS passenger2 \gset
INSERT INTO riders (account_id) VALUES (:'passenger1') RETURNING id AS rider1 \gset
INSERT INTO riders (account_id) VALUES (:'passenger2') RETURNING id AS rider2 \gset
SELECT set_config('ev_ferry.account_id', :'dispatcher', true);
SELECT materialize_departure(:'weekly', '2026-12-23') AS run \gset
SELECT id AS a FROM departure_stops WHERE departure_id = :'run' AND position = 1 \gset
SELECT id AS b FROM departure_stops WHERE departure_id = :'run' AND position = 2 \gset
SELECT id AS c FROM departure_stops WHERE departure_id = :'run' AND position = 3 \gset
