#!/bin/sh
set -eu

target="${1:-999}"
case "$target" in ''|*[!0-9]*) echo 'Expected a numeric migration target' >&2; exit 2;; esac
script=$(mktemp)
trap 'rm -f "$script"' EXIT
cat > "$script" <<'SQL'
SELECT pg_advisory_lock(874110015);
CREATE SCHEMA IF NOT EXISTS ev_ferry_meta;
REVOKE ALL ON SCHEMA ev_ferry_meta FROM PUBLIC;
CREATE TABLE IF NOT EXISTS ev_ferry_meta.migrations (
  version text PRIMARY KEY,
  checksum text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);
SQL
for migration in /database/migrations/*.sql; do
  name=${migration##*/}
  version=${name%%_*}
  [ "$version" -le "$target" ] || continue
  checksum=$(sha256sum "$migration")
  checksum=${checksum%% *}
  cat >> "$script" <<SQL
SELECT EXISTS(SELECT FROM ev_ferry_meta.migrations WHERE version = '$version') AS applied,
       NOT EXISTS(SELECT FROM ev_ferry_meta.migrations WHERE version = '$version' AND checksum <> '$checksum') AS checksum_matches
\gset
\if :checksum_matches
\else
  DO \$\$BEGIN RAISE EXCEPTION 'Migration checksum changed: $name'; END\$\$;
\endif
\if :applied
\else
  \echo Applying $name
  BEGIN;
  \i $migration
  RESET ROLE;
  INSERT INTO ev_ferry_meta.migrations (version, checksum) VALUES ('$version', '$checksum');
  COMMIT;
\endif
SQL
done
cat >> "$script" <<'SQL'
\getenv api_password EV_FERRY_API_PASSWORD
SELECT format('ALTER ROLE ev_ferry_api PASSWORD %L', :'api_password') \gexec
SELECT pg_advisory_unlock(874110015);
SQL
psql -X --set ON_ERROR_STOP=1 --file "$script"
