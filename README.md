# EV Ferry development

The folder names are provisional while the detailed structure is being decided.

| Directory | Development service |
| --- | --- |
| `admin-dashboard/` | React, TypeScript, Vite, Tailwind CSS, and Leaflet with OpenStreetMap tiles |
| `api/` | Express, TypeScript, and the PostgreSQL client |
| `mobile/` | Android-first Expo and React Native TypeScript starter with React Native Maps |
| `compose.yaml` | PostgreSQL 17, schema migrations, API, dashboard, and Expo Metro services |
| `database/` | Versioned SQL migrations, fixtures, and PostgreSQL tests |

## Start on Windows

Start Docker Desktop in Linux container mode, then run these commands from this folder.

```powershell
Copy-Item .env.example .env
docker compose up --build --watch
```

Copy the example only for first-time setup. Edit the local `.env` before starting if a port is in use or you are developing on a physical device. Compose Watch syncs source edits and rebuilds after package or configuration changes.

- Dashboard at [http://localhost:5173](http://localhost:5173).
- API and database health at [http://localhost:3000/health](http://localhost:3000/health).
- Expo Metro at port 8081. Open `exp://10.0.2.2:8081` in compatible Expo Go on the standard Android emulator.

The Android emulator or device runs outside Docker. Metro, the API, and the database run inside Docker. For a phone, use the computer's LAN IP in both `EXPO_ADVERTISE_HOST` and `EXPO_PUBLIC_API_URL` and use that IP in the Expo URL. Keep the phone and computer on the same network. If you change the exposed API port, update the mobile API URL too. The published API and Metro ports are for trusted local development.

PostgreSQL is accessible to the API as `db:5432` on the Compose network. Use `docker compose exec db psql -U ev_ferry -d ev_ferry` for a local database shell. Stopping the stack with `docker compose down` preserves the data volume.

## PostgreSQL migrations and tests

Compose applies the migrations through `db-migrate` before starting the API.
The migration runner records a checksum for each applied migration. Add a new
numbered migration for subsequent changes. To apply pending migrations to a
running development database, run `docker compose run --rm db-migrate`.

The development database owner uses `POSTGRES_PASSWORD`. The API connects as
`ev_ferry_api` using `EV_FERRY_API_PASSWORD`. Once API authentication is added,
set `ev_ferry.account_id` from the authenticated identity for each
transaction with `set_config('ev_ferry.account_id', account_id, true)`. Database
credentials belong to trusted services, and the API must derive the actor
from verified authentication.

Run database tests against the isolated PostgreSQL 17 container. Its test
data is disposable and separate from the development volume.

```powershell
docker compose --profile test up -d --wait db-test
docker compose --profile test exec -T db-test sh /database/check.sh
```

Pass a migration number such as `001` to check the modules through that
stage. The tests cover access rules, migrations, operational workflows,
provider replays, and separate-session races for the last seat and available
wallet funds. The lifecycle tests also report query plans for departures and
pickup searches.

## Verify the projects

```powershell
docker compose exec api npm run build
docker compose exec admin-dashboard npm run build
docker compose exec mobile npm run typecheck
```

The health endpoint checks database connectivity. The map previews use
illustrative coordinates. PostgreSQL implements the database workflows.
The application still needs authentication and business endpoints, live KPay
and Android push integrations, and a job that calls the monthly invoice
function on the first day of the service month.
