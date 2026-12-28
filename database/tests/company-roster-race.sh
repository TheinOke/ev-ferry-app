#!/bin/sh
set -eu
[ "${PGDATABASE:-}" = ev_ferry_test ] || exit 2
race_db="ev_ferry_roster_race_$$"
scratch=$(mktemp -d)
trap 'dropdb --if-exists "$race_db" >/dev/null; rm -rf "$scratch"' EXIT
createdb -T ev_ferry_test "$race_db"
export PGDATABASE="$race_db"
export EV_FERRY_LOCK_READY="$scratch/ready"
psql -XqAt -v ON_ERROR_STOP=1 >"$scratch/fixture" <<'SQL'
BEGIN;
SET search_path=ev_ferry,pg_catalog;
INSERT INTO companies(code,name) VALUES('roster-race-a','Race A') RETURNING id AS a \gset
INSERT INTO companies(code,name) VALUES('roster-race-b','Race B') RETURNING id AS b \gset
SELECT provision_staff_account('Race HR A','+12025550671','company_hr',:'a') AS hr_a \gset
SELECT provision_staff_account('Race HR B','+12025550672','company_hr',:'b') AS hr_b \gset
COMMIT;
SELECT :'a',:'b',:'hr_a',:'hr_b';
SQL
IFS='|' read -r a b hr_a hr_b <"$scratch/fixture"
psql -XqAt -v ON_ERROR_STOP=1 -v actor="$hr_a" -v company="$a" >"$scratch/first" 2>&1 <<'SQL' &
BEGIN;
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'actor',true);
SELECT ev_ferry.create_company_roster_member(:'company','Race employee','+12025550673',ev_ferry.local_service_date(),NULL);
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
if psql -XqAt -v ON_ERROR_STOP=1 -v actor="$hr_b" -v company="$b" >"$scratch/second" 2>&1 <<'SQL'
BEGIN;
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'actor',true);
SELECT ev_ferry.create_company_roster_member(:'company','Race employee','+12025550673',ev_ferry.local_service_date(),NULL);
COMMIT;
SQL
then
  wait "$first_pid"; echo 'Overlapping company enrollments committed' >&2; exit 1
fi
wait "$first_pid"
grep -q 'overlapping company enrollment' "$scratch/second"
[ "$(psql -XqAt -c 'SELECT count(*) FROM ev_ferry.company_ferry_memberships')" = 1 ]
echo 'PASS: concurrent HR requests could not enroll the same phone for overlapping dates'

# A sponsored reservation racing an enrollment end must not use stale eligibility.
rm -f "$EV_FERRY_LOCK_READY"
psql -XqAt -v ON_ERROR_STOP=1 >"$scratch/endfixture" <<'SQL'
BEGIN;
SET search_path=ev_ferry,pg_catalog;
\i /database/tests/fixtures/service.sql
\i /database/tests/fixtures/bookable.sql
INSERT INTO companies(code,name) VALUES('roster-race-end','Race End') RETURNING id AS company \gset
SELECT provision_staff_account('Race End HR','+12025550674','company_hr',:'company') AS hr \gset
UPDATE accounts SET phone='+12025550675',phone_verified_at=now() WHERE id=:'passenger1';
SELECT (date_trunc('week',local_service_date()::timestamp)+interval '9 days')::date AS run_date \gset
SELECT materialize_departure(:'weekly',:'run_date') AS future_run \gset
SELECT id AS pickup FROM departure_stops WHERE departure_id=:'future_run' AND position=1 \gset
SELECT id AS dropoff FROM departure_stops WHERE departure_id=:'future_run' AND position=2 \gset
SELECT publish_departure(:'future_run');
SELECT set_config('ev_ferry.account_id',:'hr',true);
SELECT create_company_roster_member(:'company','Race End Rider','+12025550675',local_service_date(),NULL)->>'membershipId' AS member \gset
SELECT set_off_peak_approval(:'member',true);
SELECT set_config('ev_ferry.account_id',:'passenger1',true);
SELECT claim_own_company_enrollments();
COMMIT;
SELECT :'company',:'hr',:'member',:'run_date',:'future_run',:'pickup',:'dropoff',:'passenger1';
SQL
tail -n 1 "$scratch/endfixture" >"$scratch/endids"
IFS='|' read -r company hr member day run pickup dropoff rider <"$scratch/endids"
psql -XqAt -v ON_ERROR_STOP=1 -v actor="$hr" -v company="$company" -v member="$member" -v date="$day" >"$scratch/end" 2>&1 <<'SQL' &
BEGIN;
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'actor',true);
SELECT ev_ferry.end_company_roster_member(:'company',:'member',:'date','Concurrent end');
\! touch "$EV_FERRY_LOCK_READY"
SELECT pg_sleep(2);
COMMIT;
SQL
end_pid=$!
for attempt in $(seq 1 100); do
  [ ! -f "$EV_FERRY_LOCK_READY" ] || break
  sleep 0.05
done
if [ ! -f "$EV_FERRY_LOCK_READY" ]; then cat "$scratch/end"; wait "$end_pid"; exit 1; fi
if psql -XqAt -v ON_ERROR_STOP=1 -v actor="$rider" -v run="$run" -v pickup="$pickup" -v dropoff="$dropoff" >"$scratch/booking" 2>&1 <<'SQL'
BEGIN;
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'actor',true);
SELECT ev_ferry.request_booking(:'run',:'pickup',:'dropoff',true);
COMMIT;
SQL
then
  wait "$end_pid"; echo 'Sponsored reservation committed after enrollment end' >&2; exit 1
fi
wait "$end_pid"
grep -Eq 'Company enrollment is unavailable|query returned no rows' "$scratch/booking"
[ "$(psql -XqAt -c 'SELECT count(*) FROM ev_ferry.bookings')" = 0 ]
echo 'PASS: sponsored booking race respected the enrollment end date'
