#!/bin/sh
set -eu
[ "${PGDATABASE:-}" = ev_ferry_test ] || exit 2
race_db="ev_ferry_assignment_race_$$"
scratch=$(mktemp -d)
trap 'dropdb --if-exists "$race_db" >/dev/null; rm -rf "$scratch"' EXIT
createdb -T ev_ferry_test "$race_db"
export PGDATABASE="$race_db"
export EV_FERRY_LOCK_READY="$scratch/ready"
psql -XqAt -v ON_ERROR_STOP=1 >"$scratch/fixture" <<'SQL'
BEGIN;
SET search_path=ev_ferry,pg_catalog;
\i /database/tests/fixtures/ferry-assignment-service.sql
INSERT INTO companies(code,name) VALUES('assignment-race','Assignment Race Company') RETURNING id AS company \gset
SELECT provision_staff_account('Assignment Race HR','+12025550570','company_hr',:'company') AS hr \gset
INSERT INTO accounts(display_name,phone,phone_verified_at) VALUES('Assignment Race Rider','+12025550571',now()) RETURNING id AS account \gset
INSERT INTO riders(account_id) VALUES(:'account') RETURNING id AS rider \gset
INSERT INTO company_ferry_memberships(company_id,rider_id,registered_phone,effective,linked_at)
 VALUES(:'company',:'rider','+12025550571',daterange(local_service_date(),NULL),now()) RETURNING id AS member \gset
COMMIT;
SELECT :'company',:'hr',:'member',:'morning',:'stop_a',:'stop_b',:'stop_c',:'driver_account',:'rider',:'morning_run',:'pickup_run';
SQL
tail -n 1 "$scratch/fixture" >"$scratch/ids"
IFS='|' read -r company hr member window a b c driver rider run pickup <"$scratch/ids"
psql -XqAt -v ON_ERROR_STOP=1 -v actor="$hr" -v company="$company" -v member="$member" -v window="$window" -v a="$a" -v b="$b" >"$scratch/first" 2>&1 <<'SQL' &
BEGIN;
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'actor',true);
SELECT ev_ferry.create_company_ferry_assignment(:'company',:'member',:'window',:'a',:'b',ev_ferry.local_service_date(),NULL)->>'assignmentId';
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
if psql -XqAt -v ON_ERROR_STOP=1 -v actor="$hr" -v company="$company" -v member="$member" -v window="$window" -v a="$a" -v c="$c" >"$scratch/second" 2>&1 <<'SQL'
BEGIN;
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'actor',true);
SELECT ev_ferry.create_company_ferry_assignment(:'company',:'member',:'window',:'a',:'c',ev_ferry.local_service_date(),NULL);
COMMIT;
SQL
then
  wait "$first_pid"; echo 'Overlapping assignment was accepted' >&2; exit 1
fi
wait "$first_pid"
grep -q 'exclusion constraint' "$scratch/second"
[ "$(psql -XqAt -c 'SELECT count(*) FROM ev_ferry.ferry_assignments')" = 1 ]
echo 'PASS: concurrent HR assignment requests could not create overlapping commute assignments'
assignment=$(psql -XqAt -c 'SELECT id FROM ev_ferry.ferry_assignments')
psql -XqAt -v ON_ERROR_STOP=1 -v actor="$driver" -v run="$run" -v pickup="$pickup" <<'SQL'
BEGIN;
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'actor',true);
SELECT ev_ferry.confirm_run_stop(:'run',:'pickup');
COMMIT;
SQL
rm -f "$EV_FERRY_LOCK_READY"
psql -XqAt -v ON_ERROR_STOP=1 -v actor="$hr" -v company="$company" -v assignment="$assignment" >"$scratch/end" 2>&1 <<'SQL' &
BEGIN;
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'actor',true);
SELECT ev_ferry.end_company_ferry_assignment(:'company',:'assignment',ev_ferry.local_service_date(),'Concurrent end');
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
if psql -XqAt -v ON_ERROR_STOP=1 -v actor="$driver" -v run="$run" -v pickup="$pickup" -v rider="$rider" >"$scratch/boarding" 2>&1 <<'SQL'
BEGIN;
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id',:'actor',true);
SELECT ev_ferry.board_rider(:'run',:'pickup',:'rider',NULL,'38000000-0000-4000-8000-000000000091');
COMMIT;
SQL
then
  wait "$end_pid"; echo 'Boarding committed after assignment ended' >&2; exit 1
fi
wait "$end_pid"
grep -Eq 'Ferry assignment is unavailable|query returned no rows' "$scratch/boarding"
[ "$(psql -XqAt -c 'SELECT count(*) FROM ev_ferry.rides')" = 0 ]
echo 'PASS: concurrent boarding could not use an ended ferry assignment'
