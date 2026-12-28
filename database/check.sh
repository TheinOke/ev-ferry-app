#!/bin/sh
set -eu
if [ "${PGDATABASE:-}" != ev_ferry_test ]; then
  echo 'Database tests must run against ev_ferry_test' >&2
  exit 2
fi
target="${1:-999}"
sh /database/migrate.sh "$target"
for test_file in /database/tests/[0-9]*.sql; do
  name=${test_file##*/}
  version=${name%%_*}
  [ "$version" -le "$target" ] || continue
  echo "Testing $name"
  psql -X --set ON_ERROR_STOP=1 --file "$test_file"
done
if [ "$target" -ge 4 ]; then
  sh /database/tests/booking-race.sh
fi
if [ "$target" -ge 5 ]; then
  sh /database/tests/wallet-race.sh
fi
if [ "$target" -ge 26 ]; then
  sh /database/tests/rider-restriction-race.sh
fi
if [ "$target" -ge 34 ]; then
  sh /database/tests/company-roster-race.sh
fi
if [ "$target" -ge 38 ]; then
  sh /database/tests/ferry-assignment-race.sh
fi
