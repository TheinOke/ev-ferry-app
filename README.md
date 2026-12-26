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

To start just the API and its PostgreSQL dependencies, run `npm run dev` from
the repository root. Docker Compose runs the API in watch mode.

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

### Staff accounts and sign-in preview

Run staff provisioning as the database owner. Replace the example names and
phone numbers with the staff members' E.164 numbers. For Company HR, pass the
UUID of an existing active company. Repeating a grant for the same phone and role
reuses the account. Assigning a role does not verify the phone.

```sql
SELECT ev_ferry.provision_staff_account('Root Administrator', '+12025550110', 'root_admin');
SELECT ev_ferry.provision_staff_account('Dispatcher', '+12025550111', 'dispatcher');
SELECT ev_ferry.provision_staff_account('Company HR', '+12025550112', 'company_hr', '<company UUID>');
```

Root is an application administrator and can perform dispatch and HR actions
across companies. Dispatchers manage fleet and timetable records, retire records
through `ev_ferry.retire_service_record`, and use the existing control room and
SOS database operations. HR permissions apply to the companies on the user's
active memberships. Company ride history is available through
`ev_ferry.company_ride_history(company_id, 'today' | 'week' | 'month')` using
Yangon time. The result includes company-covered rides and their recorded stops.

Interactive Swagger documentation is at [http://localhost:3000/docs](http://localhost:3000/docs).
The OpenAPI document is at [http://localhost:3000/openapi.json](http://localhost:3000/openapi.json).

Set `ENABLE_SIGN_IN_PREVIEW=true` and `SIGN_IN_PREVIEW_SECRET` in the local `.env`
file, then rebuild and recreate the API container. Generate the 64-character hex
secret with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
Use the same secret on each local API instance that shares a database.

1. Send `{"phone":"+12025550110"}` to `POST /auth/sign-in`. An existing account
   with an active role receives `200` with a six-digit `otp` string. Codes expire
   after five minutes. A second request while a code is unused and unexpired
   receives `429`. After successful verification, a new code can be requested
   immediately, including after sign-out.
2. Send the same `phone` and the `otp` string to `POST /auth/verify-otp`. A valid
   code is consumed once and returns a signed Bearer access token valid for 15
   minutes. Invalid, expired, used, or exhausted codes return `401`. Each code
   accepts up to five verification attempts.

The token contains the account ID (`sub`), `roles`, and `companyAccess` with an
`all` flag for root administrators and `companyIds` for active HR memberships.
The routes run only with `NODE_ENV=development` or `test`. Preview codes are
returned in the response for local testing. Verified preview codes do not mark a
phone as verified or activate a pending HR rider enrollment.

In Swagger, select **Authorize** and paste the `accessToken` value by itself.
Use `GET /auth/me` to inspect effective permissions, `GET /auth/dispatch-access`
to test root and dispatcher access, and `GET /auth/companies/{companyId}/access`
to test root access or an HR assignment. The API checks current database grants
on each protected request. New grants require a fresh token.

The API reads `SIGN_IN_PREVIEW_SECRET` from `.env` to sign and verify access
tokens. Local `SWAGGER_*_BEARER_TOKEN` values are optional copies for testing and
expire after 15 minutes. Paste a fresh access token into Swagger after expiry.

With an authorized Bearer token, `POST /auth/sign-out` revokes that token until
its original expiry. The response is `200` with `{"signedOut":true}`, and
subsequent protected requests with the same token receive `401`. The dashboard
calls this endpoint when you select Sign out.

You can also test the same flow at the [admin dashboard](http://localhost:5173).
Request a code with a staff phone number, enter the displayed development code,
and sign in. Dispatch is available to root administrators and dispatchers.
The Companies page lists active companies by name. Root administrators can
select any company, and Company HR can select only assigned companies. Reloading
the page ends the browser session.

The **Lines** dashboard page is available to Root administrators and dispatchers.
It provides search, status filters, pagination, create, view, edit, and retirement.
The [Swagger UI](http://localhost:3000/docs) documents the five protected `/lines`
endpoints. Retirement preserves the line and its history and returns `409` when
the line still has an active route.

The **Stops** dashboard page provides the same management controls and a Leaflet
location picker with a movable pin and numeric coordinate entry. Once a stop has
been referenced by a route, rider assignment, or dated departure, its coordinates
are locked. Active references block retirement with `409`. The five `/stops`
endpoints and their models are documented in Swagger.

The five protected `/buses` endpoints are available in Swagger. Root and
Dispatcher can register vehicles, search and filter by availability, edit details,
and retire buses. Marking a bus unavailable blocks new assignments immediately.
Current dated assignments lock its capacity, and active dated or weekly
assignments must be resolved before retirement.

The [Buses dashboard](http://localhost:5173/#/buses) provides vehicle
registration, details, editing, retirement, search, status and availability
filters, and a direct availability switch. Seat capacity editing is disabled
while the bus has an active dated assignment.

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
