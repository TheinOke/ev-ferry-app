#!/bin/sh
set -eu
[ "${PGDATABASE:-}" = ev_ferry_test ] || exit 2
race_db="ev_ferry_wallet_race_$$"
scratch=$(mktemp -d)
trap 'dropdb --if-exists "$race_db" >/dev/null; rm -rf "$scratch"' EXIT
createdb -T ev_ferry_test "$race_db"
export PGDATABASE="$race_db"
export EV_FERRY_LOCK_READY="$scratch/ready"

psql -XqAt -v ON_ERROR_STOP=1 >"$scratch/fixture" <<'SQL'
BEGIN;
SET search_path = ev_ferry, pg_catalog;
\i /database/tests/fixtures/service.sql
\i /database/tests/fixtures/bookable.sql
SELECT publish_departure(:'run');
SELECT materialize_departure(:'weekly', '2026-12-24') AS other_run \gset
SELECT publish_departure(:'other_run');
SELECT id AS other_a FROM departure_stops WHERE departure_id = :'other_run' AND position = 1 \gset
SELECT id AS other_b FROM departure_stops WHERE departure_id = :'other_run' AND position = 2 \gset
SELECT set_config('ev_ferry.account_id', :'passenger1', true);
SELECT request_booking(:'run', :'a', :'b') AS first \gset
SELECT request_booking(:'other_run', :'other_a', :'other_b') AS second \gset
SELECT start_wallet_top_up(500) AS attempt \gset
SELECT record_successful_top_up(:'attempt', 'wallet-race-event', 'wallet-race-payment', 500);
COMMIT;
SELECT :'passenger1', :'first', :'second';
SQL
tail -n 1 "$scratch/fixture" >"$scratch/ids"
IFS='|' read -r actor first second <"$scratch/ids"
psql -XqAt -v ON_ERROR_STOP=1 -v actor="$actor" -v booking="$first" >"$scratch/first" 2>&1 <<'SQL' &
BEGIN;
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'actor', true);
SELECT ev_ferry.pay_booking(:'booking');
\! touch "$EV_FERRY_LOCK_READY"
SELECT pg_sleep(2);
COMMIT;
SQL
first_pid=$!
for attempt in $(seq 1 100); do
  [ ! -f "$EV_FERRY_LOCK_READY" ] || break
  sleep 0.05
done
if [ ! -f "$EV_FERRY_LOCK_READY" ]; then cat "$scratch/first"; wait "$first_pid"; exit 1; fi
psql -XqAt -v ON_ERROR_STOP=1 -v actor="$actor" -v booking="$second" >"$scratch/second" <<'SQL'
BEGIN;
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'actor', true);
SELECT ev_ferry.pay_booking(:'booking');
COMMIT;
SQL
wait "$first_pid"
grep -qx t "$scratch/first"
grep -qx f "$scratch/second"
[ "$(psql -XqAt -c "SELECT count(*) FROM ev_ferry.wallet_entries WHERE kind = 'fare'")" = 1 ]
[ "$(psql -XqAt -c "SELECT balance FROM ev_ferry.rider_wallets")" = 0 ]
echo 'PASS: concurrent checkouts on separate departures could not overspend the wallet'
