#!/bin/sh
set -eu
[ "${PGDATABASE:-}" = ev_ferry_test ] || exit 2
race_db="ev_ferry_rider_race_$$"
scratch=$(mktemp -d)
trap 'dropdb --if-exists "$race_db" >/dev/null; rm -rf "$scratch"' EXIT
createdb -T ev_ferry_test "$race_db"
export PGDATABASE="$race_db"
export EV_FERRY_LOCK_READY="$scratch/ready"
psql -XqAt -v ON_ERROR_STOP=1 >"$scratch/fixture" <<'SQL'
BEGIN;
SET search_path=ev_ferry,pg_catalog;
\i /database/tests/fixtures/service.sql
\i /database/tests/fixtures/bookable.sql
SELECT provision_staff_account('Race Support','+12025550880','rider_support') AS support \gset
INSERT INTO companies(code,name) VALUES('race-rider','Race Rider Company') RETURNING id AS company \gset
SELECT provision_staff_account('Race HR','+12025550881','company_hr',:'company') AS hr \gset
UPDATE accounts SET phone='+12025550882' WHERE id=:'passenger1';
SELECT publish_departure(:'run');
COMMIT;
SELECT :'run',:'a',:'b',:'passenger1',:'rider1',:'support',:'hr',:'company';
SQL
tail -n 1 "$scratch/fixture" >"$scratch/ids"
IFS='|' read -r run pickup dropoff passenger rider support hr company <"$scratch/ids"
psql -XqAt -v ON_ERROR_STOP=1 -v actor="$support" -v rider="$rider" >"$scratch/restrict" 2>&1 <<'SQL' &
BEGIN;
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'actor',true);
SELECT ev_ferry.restrict_regular_rider(:'rider',NULL,'Race restriction');
\! touch "$EV_FERRY_LOCK_READY"
SELECT pg_sleep(2);
COMMIT;
SQL
first_pid=$!
for attempt in $(seq 1 100); do
  [ ! -f "$EV_FERRY_LOCK_READY" ] || break
  sleep 0.05
done
if [ ! -f "$EV_FERRY_LOCK_READY" ]; then cat "$scratch/restrict"; wait "$first_pid"; exit 1; fi
psql -XqAt -v ON_ERROR_STOP=1 -v actor="$passenger" -v run="$run" -v pickup="$pickup" -v dropoff="$dropoff" >"$scratch/booking" 2>&1 <<'SQL' &
BEGIN;
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'actor',true);
SELECT ev_ferry.request_booking(:'run',:'pickup',:'dropoff');
COMMIT;
SQL
booking_pid=$!
psql -XqAt -v ON_ERROR_STOP=1 -v actor="$hr" -v company="$company" >"$scratch/company" 2>&1 <<'SQL' &
BEGIN;
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'actor',true);
SELECT ev_ferry.register_ferry_member(:'company','+12025550882',daterange(ev_ferry.local_service_date(),NULL));
COMMIT;
SQL
hr_pid=$!
wait "$first_pid"
if wait "$booking_pid"; then echo 'Restricted rider reserved a new booking' >&2; exit 1; fi
if wait "$hr_pid"; then echo 'Restricted rider enrolled in a company' >&2; exit 1; fi
grep -q 'Rider booking access is restricted' "$scratch/booking"
grep -q 'Resolve the rider booking restriction' "$scratch/company"
[ "$(psql -XqAt -c 'SELECT count(*) FROM ev_ferry.bookings')" = 0 ]
[ "$(psql -XqAt -c 'SELECT count(*) FROM ev_ferry.company_ferry_memberships')" = 0 ]
echo 'PASS: concurrent booking and HR enrollment waited for and respected the rider restriction'
