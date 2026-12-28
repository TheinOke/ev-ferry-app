# Audit Log — design specification

**Status:** Implemented in migration 023 and the API/dashboard. The viewer uses the existing audit records and adds a recent-events index.

## 1. Scope and features

Use the existing Administration → Audit Log destination (`#/audit-log`). Root administrators can investigate administrative changes already captured by PostgreSQL.

| Feature | Proposed behavior |
| --- | --- |
| Audit directory | Paginated, newest first; include actor, resource, operation, record ID and occurrence time. |
| Search and filters | Search actor name, actor ID or record ID. Filter by resource, operation, actor ID and date range. |
| Event details | Show event ID and all stored audit fields. Display the actor's current name if available. |
| Access | Root administrator only. Enforce the permission in both the API and PostgreSQL. |
| Read-only history | Existing events have no edit or delete actions. |
| Feedback | Loading, empty results, invalid filters, access denied and retryable database errors. |

The existing navigation entry is already root-only. Rider Support, HR and dispatch actions should continue to be recorded by database audit facilities as those features are delivered. The Audit Log directory is distinct from financial transaction history and individual ride history.

### Existing audit coverage and limitations

Migration 006 introduced `admin_audit_events` and `audit_operator_change()`. Migration 008 added triggers for service windows and route stops. Existing triggers capture INSERT, UPDATE and DELETE for staff/account and role records, company and HR memberships, fleet/scheduling records, rider assignments, booking change offers, operational cases, alerts, charge disputes and recorded company invoice payments.

Events contain the authenticated actor, resource table name, database operation, record identifier and timestamp. An update such as a company soft retirement is currently recorded as UPDATE. The trigger does not preserve previous/new field values, the original user-facing action, original actor name, or HTTP request details. The trigger skips changes when no actor is available. Authentication failures and general security events are not currently part of this history.

Use the stored operation and resource faithfully in this release. Future accounting, rider restriction and permission changes should be recorded by their implementing migration or operation. An optional later enhancement could introduce explicit business action names, safe change summaries, request correlation or system actors. Historical data cannot be populated retroactively without evidence. CSV export and retention controls are also separate decisions if required.

## 2. Data models

### Existing PostgreSQL table

`ev_ferry.admin_audit_events` — migration 006.

| Field | Type | Meaning |
| --- | --- | --- |
| id | UUID, PK | Unique immutable event ID |
| actor_account_id | UUID, FK → accounts.id | Account responsible for the change |
| resource | TEXT | Database resource name, e.g. companies |
| operation | TEXT | Database operation, currently INSERT/UPDATE/DELETE |
| record_id | TEXT | Identifier captured by the trigger; may be an account ID for a role record |
| occurred_at | TIMESTAMPTZ | Time of the change |

```mermaid
erDiagram
    ACCOUNTS ||--o{ ADMIN_AUDIT_EVENTS : performs
```

Keep the existing table and append-only trigger. No new columns or tables are required for the basic viewer.

### Proposed TypeScript models

```ts
interface AuditEvent {
  id: string;
  actorAccountId: string;
  actorName: string | null;
  resource: string;
  operation: string;
  recordId: string;
  occurredAt: string; // ISO-8601
}

interface ListAuditEventsQuery {
  search?: string;
  resource?: string;
  operation?: 'INSERT' | 'UPDATE' | 'DELETE';
  actorId?: string;
  from?: string;       // Yangon calendar date, inclusive
  to?: string;         // Yangon calendar date, inclusive
  page?: number;
  pageSize?: number;
}

interface AuditEventListResponse {
  items: AuditEvent[];
  page: number;
  pageSize: number;
  total: number;
}
```

The actor name is joined from the current account record. If the name changes, the historical actor UUID stays the same. Display the UUID if the name is unavailable. Do not resolve the identifier to an unrelated object when an individual event refers to a shared or composite record key.

## 3. Database queries

These are proposed PostgreSQL queries and index statements for review. Nothing has been applied.

### List events

Use the existing `createActorTransaction` helper. The API verifies Root access and sets the authenticated actor inside a read-only repeatable-read transaction. The existing row-level policy allows Root to read audit events.

Parameter mapping:

| Parameter | Value |
| --- | --- |
| $1 | Search term; empty for no search |
| $2 | Resource; null for all |
| $3 | Operation; null for all |
| $4 | Actor UUID; null for all |
| $5 | Start timestamp, inclusive; null for no limit |
| $6 | End timestamp, exclusive; null for no limit |
| $7 | Page size (default 25, maximum 100) |
| $8 | Offset = (page − 1) × page size |

Convert the selected Yangon calendar dates into UTC bounds. For an inclusive end date, use midnight at the beginning of the following Yangon day.

```sql
SELECT e.id, e.actor_account_id, a.display_name AS actor_name,
       e.resource, e.operation, e.record_id, e.occurred_at
FROM ev_ferry.admin_audit_events e
LEFT JOIN ev_ferry.accounts a ON a.id = e.actor_account_id
WHERE (
  strpos(lower(coalesce(a.display_name, '')), lower($1)) > 0
  OR strpos(lower(e.actor_account_id::text), lower($1)) > 0
  OR strpos(lower(e.record_id), lower($1)) > 0
)
AND ($2::text IS NULL OR e.resource = $2)
AND ($3::text IS NULL OR e.operation = $3)
AND ($4::uuid IS NULL OR e.actor_account_id = $4)
AND ($5::timestamptz IS NULL OR e.occurred_at >= $5)
AND ($6::timestamptz IS NULL OR e.occurred_at < $6)
ORDER BY e.occurred_at DESC, e.id DESC
LIMIT $7 OFFSET $8;
```

Run a separate `SELECT count(*)` with identical FROM, JOIN and WHERE clauses in the same transaction. Ordering by timestamp and event ID gives a deterministic sort even when timestamps are equal.

### Get event details

```sql
SELECT e.id, e.actor_account_id, a.display_name AS actor_name,
       e.resource, e.operation, e.record_id, e.occurred_at
FROM ev_ferry.admin_audit_events e
LEFT JOIN ev_ferry.accounts a ON a.id = e.actor_account_id
WHERE e.id = $1;
```

### List available resources

```sql
SELECT DISTINCT resource
FROM ev_ferry.admin_audit_events
ORDER BY resource;
```

Use this for filter options, allowing new audited resources to appear without editing a UI list. Map known table names to readable labels and fall back to the stored name.

### Existing and proposed indexes

Existing:

```sql
-- Existing in migration 006
CREATE INDEX admin_audit_resource
ON ev_ferry.admin_audit_events
(resource, record_id, occurred_at DESC);
```

Proposed first index, after checking query plans:

```sql
CREATE INDEX admin_audit_events_recent
ON ev_ferry.admin_audit_events (occurred_at DESC, id DESC);
```

If representative workloads show actor or resource filtering needs additional indexes, evaluate `(actor_account_id, occurred_at DESC, id DESC)` and `(resource, occurred_at DESC, id DESC)`. Measure before adding search-specific indexes.

### Security and integrity

Keep `audit_read` root-only and preserve the existing append-only trigger. The runtime role queries only through authenticated, scoped transactions. Verify that direct runtime INSERT, UPDATE, DELETE and TRUNCATE are denied. Distinguish successful committed changes from failed or rolled-back operations; the administrative audit log represents committed database changes. Ensure the viewer exposes no OTPs, tokens, secrets, raw request bodies or wallet credentials.

## 4. API routes

Server routes follow the existing Express conventions. The browser uses the Vite `/api` proxy prefix.

| Method | Server endpoint | Role | Response |
| --- | --- | --- | --- |
| GET | /audit-logs | Root | AuditEventListResponse |
| GET | /audit-logs/resources | Root | { resources: string[] } |
| GET | /audit-logs/:auditId | Root | AuditEvent |

Example browser request:

```http
GET /api/audit-logs?resource=companies&operation=UPDATE&from=2026-12-01&to=2026-12-31&page=1&pageSize=25
Authorization: Bearer <access-token>
```

Example response:

```json
{
  "items": [{
    "id": "1f12fdb4-7786-4ffe-836c-c543593166a8",
    "actorAccountId": "191f10af-b899-45ea-a626-3abebc54d402",
    "actorName": "Example administrator",
    "resource": "companies",
    "operation": "UPDATE",
    "recordId": "93c7dd33-2f03-4ac3-a0e9-a2b81243463b",
    "occurredAt": "2026-12-28T03:30:00Z"
  }],
  "page": 1,
  "pageSize": 25,
  "total": 1
}
```

Validate UUIDs, calendar dates, start/end ordering, operation values and pagination. Register the static resources route before the ID route.

| Status | Meaning |
| --- | --- |
| 200 | Successful retrieval |
| 400 | Invalid filters or event ID |
| 401 | Missing, invalid, expired or revoked token |
| 403 | Root role required |
| 404 | Event not found |
| 503 | Database temporarily unavailable |

### Proposed file locations

Follow the current project folders: `api/src/models/audit.ts`, `repositories/audit.repository.ts`, `services/audit.service.ts`, `controllers/audit.controller.ts`, `middleware/audit-validation.ts`, `routes/audit.route.ts`, and existing OpenAPI registration. Dashboard files: `src/Models/AuditEvent.ts`, `src/ApiRequests/internal/audit.ts`, `src/pages/AuditLog.tsx`, with the existing dashboard route and styles.

## 5. Flowchart

```mermaid
flowchart TD
    A["Open Administration → Audit Log"] --> B{"Authenticated Root?"}
    B -->|No| C["Access denied or sign in"]
    B -->|Yes| D["Load filters and latest events"]
    D --> E["Validate request and actor context"]
    E --> F["Read audit events and total with RLS"]
    F --> G{"Result"}
    G -->|Success| H["Display events"]
    G -->|Empty| I["Show no matching events"]
    G -->|Error| J["Display error and retry"]
    H --> K{"Administrator action"}
    K -->|Search, filter, change page| D
    K -->|View event| L["GET event by ID"]
    L --> M["Display read-only details"]
    M --> H
    I --> D
    J --> D
```

## 6. Lightweight UI sketch

Reuse the current dashboard sidebar, teal controls, table panels and pagination. The timestamp uses the Asia/Yangon display time zone.

```text
Administration
  Users & Roles
  Audit Log ◀

  Audit Log

  Search [ Actor or Record ID             ] [ Search ]
  Resource [ All ▼ ]  Operation [ All ▼ ]
  From [ 2026-12-01 ]  To [ 2026-12-28 ]  [ Clear ]

  Time (Yangon)      Actor       Resource      Operation   Record ID   Actions
  28 Dec 10:00       Admin       Companies     UPDATE      93c7…       View
  28 Dec 09:15       Dispatcher  Departures    INSERT      274a…       View
  28 Dec 08:45       Admin       Account roles DELETE      191f…       View

  Showing 1–25 of 128                              [Previous] 1 [Next]
```

Open View to reveal the full event UUID, actor name and UUID, resource, raw operation, full record ID, and timestamp. This can reuse the record details panel used by Companies and other management pages.

## 7. Acceptance criteria

- Root sees audit events from committed actions, can filter/search, paginate and open details.
- HR, Dispatcher and Rider Support cannot access the directory or details through API or direct scoped database queries.
- Newest-first ordering is deterministic. Local-day filters correctly include the full Yangon day.
- Soft-retired and renamed accounts remain attributable by their stable UUID. Unsupported historical fields are not fabricated.
- Failed or rolled-back company updates create no committed audit event. The audit viewer itself makes no audit-table mutations.
- Check pagination with ties and empty results. Verify HTTP status handling and exercise the filters/details in the browser.
- Review query plans on representative data and add the recent-time index if needed.

## Existing implementation references

- `database/migrations/023_audit_log.sql` — recent-events index.
- `database/tests/023_audit_log.sql` — database access and audit regression checks.
- `api/tests/audit-log.http.test.mjs` and `admin-dashboard/tests/audit-log.ui.test.cjs` — isolated HTTP and browser tests.

- `database/migrations/006_operations.sql` — audit table, trigger, read policy and write protection.
- `database/migrations/008_staff_sign_in.sql` — additional audited resources.
- `database/migrations/021_users_roles.sql` — account/session permission handling.
- `database/migrations/022_company_management.sql` — audited company writes.
- `api/src/repositories/actor-transaction.ts` — scoped transactions.
- `admin-dashboard/src/utility/dashboardNavigation.ts` — root-only Audit Log destination.
