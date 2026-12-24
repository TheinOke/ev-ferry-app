#!/bin/sh
set -eu
[ "${PGDATABASE:-}" = ev_ferry_test ] || exit 2
race_db="ev_ferry_race_$$"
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
UPDATE departure_seat_allocations SET seat_limit = 1 WHERE departure_id = :'run';
COMMIT;
SELECT :'run', :'a', :'c', :'passenger1', :'passenger2';
SQL
tail -n 1 "$scratch/fixture" > "$scratch/ids"
IFS='|' read -r run pickup dropoff first second < "$scratch/ids"
psql -XqAt -v ON_ERROR_STOP=1 -v run="$run" -v pickup="$pickup" -v dropoff="$dropoff" -v actor="$first" >"$scratch/first" 2>&1 <<'SQL' &
BEGIN;
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'actor', true);
SELECT ev_ferry.request_booking(:'run', :'pickup', :'dropoff');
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
if psql -XqAt -v ON_ERROR_STOP=1 -v run="$run" -v pickup="$pickup" -v dropoff="$dropoff" -v actor="$second" >"$scratch/second" 2>&1 <<'SQL'
BEGIN;
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'actor', true);
SELECT ev_ferry.request_booking(:'run', :'pickup', :'dropoff');
COMMIT;
SQL
then
  wait "$first_pid"
  echo 'Both sessions reserved the last seat' >&2
  exit 1
fi
wait "$first_pid"
grep -q 'No capacity on the requested segment' "$scratch/second"
[ "$(psql -XqAt -c "SELECT count(*) FROM ev_ferry.bookings WHERE status = 'held'")" = 1 ]
echo 'PASS: concurrent requests could not both reserve the last seat'
