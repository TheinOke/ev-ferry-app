# Companies Management — design specification

**Status:** Approved scope. The Companies Management module is implemented in migration 022 and the existing API and dashboard projects. Billing agreement management is deferred; the current fee is read-only.

## 1. Scope and features

Extend the existing Company → Companies page. Root administrators get a company management directory. HR continues to use its existing assigned-company selector. Users & Roles already manages account creation and company HR grants and remains the place to change those grants.

| Feature | Root administrator | Company HR | Dispatcher |
| --- | --- | --- | --- |
| Find and list companies by code or name | All, with active/retired/all filters | Assigned active companies via existing directory | No company management |
| View a company and its HR and rider enrollment counts | Yes | Own company selector; company details can be added separately | No |
| Add and edit company master details | Yes | No | No |
| Retire a company after checking service dependencies | Yes | No | No |
| Open Users & Roles to manage HR membership | Yes | No | No |
| View effective monthly fee and agreement dates | Yes | Included in finance scope later | No |
| Manage rider roster, assignments, and off-peak approval | Existing HR workflow is the next module | Own company | No |

**Recommended scope for this delivery:** company master CRUD with soft retirement, overview counts, and a read-only billing agreement summary. Setting or changing the fixed monthly fee should be a follow-up feature using effective-dated `company_billing_agreements`. Invoice generation and external payment recording remain billing features.

### Business rules

- Company code and name are required. Trim whitespace. Existing active company codes are unique regardless of case. Names can be shared by different legal entities.
- Active status is derived from `retired_at IS NULL`. Use the existing active/retired terminology, keep retired companies visible in the administrator's filters, and show the date of retirement.
- Retiring a company preserves its identifier, HR grants, rider memberships, ride histories, agreements, and issued invoices. Existing session-invalidation logic removes active HR access to a retired company.
- Proposed retirement policy: block retirement while current or future ferry memberships exist, confirmed sponsored bookings remain on uncompleted departures, or company-covered riders are still aboard an active run. HR or dispatch resolves the affected records before the root administrator retries. Active HR grants and outstanding invoices alone do not block retirement. Retired companies remain accessible to root for historical records.
- The existing database allows a retired code to be reused. No restore feature is included in this proposal. Revisit code reuse and restoration together if needed.
- The audit trigger on `companies` records each successful create, update, and retirement using the authenticated actor. Its existing fields include resource, operation, record ID, actor and time.

## 2. Data models

### PostgreSQL — existing tables

`ev_ferry.companies` (migration 001) is the master record. No additional company columns or tables are required for the proposed scope.

| Column | Type | Meaning |
| --- | --- | --- |
| id | uuid, PK, default gen_random_uuid() | Stable company identifier |
| code | text, NOT NULL | Human-readable company code; active values are case-insensitively unique |
| name | text, NOT NULL | Company display name |
| created_at | timestamptz, NOT NULL | Creation timestamp |
| retired_at | timestamptz, nullable | Retirement timestamp; null is active |

The existing partial unique index is `companies_active_code ON companies (lower(code)) WHERE retired_at IS NULL`.

Related models already in the schema:

| Table | Relevant fields |
| --- | --- |
| company_hr_memberships | id, company_id, account_id, granted_at, revoked_at |
| company_ferry_memberships | id, company_id, rider_id (nullable before OTP link), registered_phone, effective, cancelled_at, off_peak_approved |
| company_billing_agreements | id, company_id, effective (daterange), monthly_fee (mmk_amount) |
| company_invoices | id, company_id, agreement_id, service_month, fixed_fee, paid_at |
| admin_audit_events | actor_account_id, resource, operation, record_id, occurred_at |

```mermaid
erDiagram
    COMPANIES ||--o{ COMPANY_HR_MEMBERSHIPS : grants
    ACCOUNTS ||--o{ COMPANY_HR_MEMBERSHIPS : receives
    COMPANIES ||--o{ COMPANY_FERRY_MEMBERSHIPS : sponsors
    RIDERS |o--o{ COMPANY_FERRY_MEMBERSHIPS : links
    COMPANIES ||--o{ COMPANY_BILLING_AGREEMENTS : agrees
    COMPANY_BILLING_AGREEMENTS ||--o{ COMPANY_INVOICES : determines
    COMPANIES ||--o{ COMPANY_INVOICES : receives
```

### Proposed TypeScript models

Keep the existing lightweight directory model `Company { id: string; name: string }` for `/auth/companies` consumers.

```ts
type CompanyStatus = 'active' | 'retired';

interface ManagedCompany {
  id: string;
  code: string;
  name: string;
  status: CompanyStatus;
  createdAt: string;                  // ISO-8601
  retiredAt: string | null;
  activeHrCount: number;
  enrolledRiderCount: number;
  pendingRegistrationCount: number;
}

interface CompanyBillingSummary {
  agreementId: string;
  monthlyFeeMmk: string;              // PostgreSQL bigint, decimal string
  effectiveFrom: string;              // YYYY-MM-DD
  effectiveUntil: string | null;      // Exclusive upper date
}

interface CompanyRetirementBlockers {
  currentOrFutureMemberships: number;
  confirmedSponsoredBookings: number;
  activeCoveredRides: number;
}

interface CompanyDetails extends ManagedCompany {
  currentBillingAgreement: CompanyBillingSummary | null;
  retirementBlockers: CompanyRetirementBlockers;
}

interface CreateCompanyRequest {
  code: string;
  name: string;
}

type UpdateCompanyRequest = Partial<CreateCompanyRequest>;

interface ListCompaniesQuery {
  search?: string;
  status?: CompanyStatus | 'all';
  page?: number;
  pageSize?: number;
}

interface CompanyListResponse {
  items: ManagedCompany[];
  page: number;
  pageSize: number;
  total: number;
}
```

Count definitions (Asia/Yangon service date):

- Active HR: non-revoked company membership with an active, non-disabled account.
- Enrolled rider: current uncancelled membership with a linked, active rider and account.
- Pending registration: current uncancelled membership without a linked rider.
- Retired companies display zero current-access counts. Historical counts remain available in reports.

## 3. API routes

The existing Express router uses server paths without the dashboard's `/api` proxy prefix. Add a separate company management router at `/companies` with the same controller → service → repository conventions as buses, stops and lines. All new routes require `root_admin`. Existing directory and Users & Roles routes retain their contracts.

| Method and server path | Purpose | Response |
| --- | --- | --- |
| GET /companies?search=&status=active&page=1&pageSize=25 | Paginated root directory and counts | 200 CompanyListResponse |
| GET /companies/:companyId | Company details, billing summary and retirement blockers | 200 CompanyDetails |
| POST /companies | Create company using code and name | 201 ManagedCompany |
| PATCH /companies/:companyId | Update provided editable fields on an active company | 200 ManagedCompany |
| DELETE /companies/:companyId | Soft retire after confirmation and dependency checks | 204; repeated retirement of the same existing company is also 204 |
| GET /auth/companies (existing) | Lightweight active company directory for root and HR | 200 { companies: Company[] } |
| GET /auth/companies/:companyId/access (existing) | Check company scope | Existing response |
| GET /users?role=company_hr&companyId=:id (existing) | View/manage HR through Users & Roles | Existing paginated response |

Browser requests use `/api/companies`, `/api/auth/companies`, etc. Apply existing bearer-token verification, current-access/session validation, and root-role middleware. The repository sets the actor context with `createActorTransaction`.

### Request and response examples

```http
POST /api/companies

{"code":"EV-C001","name":"Example Manufacturing"}
```

```json
{
  "id": "4526cba2-cf06-4448-8b44-df1733c4347c",
  "code": "EV-C001",
  "name": "Example Manufacturing",
  "status": "active",
  "createdAt": "2026-12-24T08:00:00Z",
  "retiredAt": null,
  "activeHrCount": 0,
  "enrolledRiderCount": 0,
  "pendingRegistrationCount": 0
}
```

```http
PATCH /api/companies/4526cba2-cf06-4448-8b44-df1733c4347c

{"name":"Example Manufacturing Ltd."}
```

Validation: reject invalid UUIDs, blank code/name, null bytes, unknown request keys, empty updates, and invalid collection filters. Use the current collection parser for default page size 25 and maximum 100. All changes derive identity from authentication.

| Status | Meaning |
| --- | --- |
| 400 | Invalid request |
| 401 | Missing, expired, or revoked access token |
| 403 | Caller lacks root role |
| 404 | Company does not exist |
| 409 | Duplicate active company code, edit to retired record, or retirement blockers |
| 503 | Database temporarily unavailable |

Retirement conflict response example:

```json
{
  "error": "Resolve the company's active ferry service before retirement.",
  "blockers": {
    "currentOrFutureMemberships": 42,
    "confirmedSponsoredBookings": 3,
    "activeCoveredRides": 0
  }
}
```

## 4. Database queries

These parameterized queries and function contracts document the design. Migration 022 supplies the root-only company write functions, retirement and service guards, and active-company scope check. Implementation queries are in `api/src/repositories/company.repository.ts`.

### List and search

Run the count and paginated list using identical filters in the repository's read-only repeatable-read actor transaction. RLS applies to related records.

```sql
-- $1 status, $2 search, $3 pageSize, $4 offset
SELECT c.id, c.code, c.name, c.created_at, c.retired_at,
       CASE WHEN c.retired_at IS NULL THEN 'active' ELSE 'retired' END AS status
FROM ev_ferry.companies c
WHERE ($1 = 'all'
  OR ($1 = 'active' AND c.retired_at IS NULL)
  OR ($1 = 'retired' AND c.retired_at IS NOT NULL))
AND (strpos(lower(c.code), lower($2)) > 0
  OR strpos(lower(c.name), lower($2)) > 0)
ORDER BY lower(c.name), lower(c.code), c.id
LIMIT $3 OFFSET $4;
```

The count query uses the same WHERE predicates without LIMIT and OFFSET. Retrieve counts for page IDs in batches to avoid multiplying rows across HR and ferry joins.

### Company overview counts

```sql
-- $1 company identifier; root-only read
SELECT c.id,
  CASE WHEN c.retired_at IS NULL THEN (
    SELECT count(*)
    FROM ev_ferry.company_hr_memberships h
    JOIN ev_ferry.accounts a ON a.id = h.account_id
    WHERE h.company_id = c.id AND h.revoked_at IS NULL
      AND a.retired_at IS NULL AND a.disabled_at IS NULL
  ) ELSE 0 END AS active_hr_count,
  CASE WHEN c.retired_at IS NULL THEN (
    SELECT count(*)
    FROM ev_ferry.company_ferry_memberships m
    JOIN ev_ferry.riders r ON r.id = m.rider_id
    JOIN ev_ferry.accounts a ON a.id = r.account_id
    WHERE m.company_id = c.id AND m.cancelled_at IS NULL
      AND m.effective @> (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Yangon')::date
      AND r.retired_at IS NULL AND a.retired_at IS NULL AND a.disabled_at IS NULL
  ) ELSE 0 END AS enrolled_rider_count,
  CASE WHEN c.retired_at IS NULL THEN (
    SELECT count(*)
    FROM ev_ferry.company_ferry_memberships m
    WHERE m.company_id = c.id AND m.cancelled_at IS NULL
      AND m.rider_id IS NULL
      AND m.effective @> (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Yangon')::date
  ) ELSE 0 END AS pending_registration_count
FROM ev_ferry.companies c
WHERE c.id = $1;
```

### Detail and current agreement

```sql
SELECT id, code, name, created_at, retired_at
FROM ev_ferry.companies WHERE id = $1;

SELECT id AS agreement_id, monthly_fee,
       lower(effective) AS effective_from,
       upper(effective) AS effective_until
FROM ev_ferry.company_billing_agreements
WHERE company_id = $1
  AND effective @> (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Yangon')::date;
```

### Create and edit

Recommended database function contracts (proposed):

```sql
SELECT ev_ferry.create_company($1, $2);               -- code, name
SELECT ev_ferry.update_company($1, $2, $3);          -- company ID, code or null, name or null
```

Each function checks `has_role('root_admin')`, normalizes and validates values, and runs under a fixed search path. Grant EXECUTE to the runtime role. Company table writes remain restricted. Business writes trigger existing audit logging.

Example statements inside the proposed functions:

```sql
INSERT INTO ev_ferry.companies (code, name)
VALUES (btrim($1), btrim($2))
RETURNING id, code, name, created_at, retired_at;

UPDATE ev_ferry.companies
SET code = coalesce(btrim($2), code),
    name = coalesce(btrim($3), name)
WHERE id = $1 AND retired_at IS NULL
RETURNING id, code, name, created_at, retired_at;
```

Map a violation of existing `companies_active_code` to 409. A preflight lookup can improve the form message, while the unique index handles concurrent inserts. Return 404 if ID does not exist, or 409 for a retired company.

### Retirement preflight

```sql
-- $1 company ID
SELECT
  (SELECT count(*) FROM ev_ferry.company_ferry_memberships m
    WHERE m.company_id = $1 AND m.cancelled_at IS NULL
      AND m.effective && daterange(
        (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Yangon')::date, NULL, '[)'
      )) AS current_or_future_memberships,
  (SELECT count(*) FROM ev_ferry.bookings b
    JOIN ev_ferry.company_ferry_memberships m ON m.id = b.sponsoring_membership_id
    JOIN ev_ferry.departures d ON d.id = b.departure_id
    WHERE m.company_id = $1 AND b.status = 'confirmed'
      AND d.status IN ('draft', 'published', 'running')
      AND NOT EXISTS (SELECT 1 FROM ev_ferry.rides r WHERE r.booking_id = b.id)
  ) AS confirmed_sponsored_bookings,
  (SELECT count(*) FROM ev_ferry.rides r
    JOIN ev_ferry.company_ferry_memberships m ON m.id = r.sponsoring_membership_id
    JOIN ev_ferry.departures d ON d.id = r.departure_id
    WHERE m.company_id = $1 AND d.status = 'running'
      AND r.dropped_off_at IS NULL AND r.confirmed_offboard_at IS NULL
  ) AS active_covered_rides;
```

The detail page uses this query for the initial display. The authoritative retirement operation must lock the target company, check existence and retirement state, recalculate blockers, then retire in the same transaction.

Extend the existing `retire_service_record('companies', company_id)` path with this guard so it cannot bypass the checks. Company-sponsored enrollment, booking and boarding operations should coordinate with the company lock before proceeding where relevant. Existing triggers preserve the audit event and invalidate related HR sessions.

```sql
-- Proposed locked retirement sequence inside the guarded function
SELECT id, retired_at FROM ev_ferry.companies WHERE id = $1 FOR UPDATE;
-- Re-evaluate blockers above; raise a conflict if any is nonzero.
UPDATE ev_ferry.companies
SET retired_at = clock_timestamp()
WHERE id = $1 AND retired_at IS NULL;
```

### Index and access considerations

- Existing active-code uniqueness and `ferry_membership_roster(company_id, rider_id)` support company identity and roster lookup. Existing HR active index supports account-based access.
- Consider an access pattern index on `company_hr_memberships(company_id, account_id) WHERE revoked_at IS NULL` for root company counts if data or query-plan measurement justifies it. The substring search can stay simple at the expected small company-directory size.
- Keep existing history references and invoice amounts intact. Root can inspect retired companies. Update `can_read_company` to require an active company for HR while retaining root access, so direct RLS queries enforce the same boundary as the dashboard and API.

## 5. Flowchart

```mermaid
flowchart TD
    A["Open Company → Companies"] --> B{"Authenticated role"}
    B -->|Company HR| C["Load GET /auth/companies"]
    C --> D["Select assigned active company"]
    D --> E["Go to roster or other HR pages"]
    B -->|Root admin| F["Load GET /companies"]
    B -->|Other| X["Access denied"]
    F --> G{"Select an action"}
    G -->|Search / filter| F
    G -->|Add| H["Enter company code and name"]
    G -->|Edit| I["Load company details"]
    I --> H
    H --> J["Validate fields"]
    J -->|Invalid| H
    J -->|Valid| K["POST or PATCH /companies"]
    K --> L{"Successful write?"}
    L -->|Yes| M["Existing audit trigger records change"]
    M --> F
    L -->|No| N["Display validation or conflict error"]
    N --> H
    G -->|View| V["Read company details"]
    V --> G
    G -->|Retire| O["Show company and dependencies"]
    O --> P{"User confirms?"}
    P -->|No| F
    P -->|Yes| Q["DELETE /companies/:id"]
    Q --> R{"Blockers under lock?"}
    R -->|Yes| S["Show service dependency conflict"]
    S --> F
    R -->|No| T["Set retired_at and invalidate HR sessions"]
    T --> M
```

## 6. UI sample

[Open the standalone UI mockup](<Companies Management UI sample.html>)

Use the existing dashboard styling: teal primary buttons, slate navigation and white panels. The root view uses the current record management layout.

- Header: Companies, Add company.
- Filters: Search by company name/code, status Active/Retired/All, existing pagination.
- Results: Code, company name, HR, enrolled riders, pending registrations, status and actions.
- Root detail panel: master fields, enrollment summary, billing agreement summary, link to the existing Users & Roles page filtered by this company, and retirement blockers.
- New/edit panel: Company code and name, Save and Cancel. No HR account or rider forms are part of this screen.
- HR view: keep the existing company selector; management buttons and administrator list are hidden.

The sample data is fictitious.

## 7. Acceptance criteria

1. Root adds a company and it appears in the active directory and Users & Roles company selection.
2. Duplicate active codes, including case variants and concurrent requests, return a conflict.
3. Root can search, paginate, view and edit active companies. Retired records can be filtered and viewed.
4. Company HR remains restricted to assigned active companies. Dispatchers and HR cannot use root company management endpoints.
5. Retirement rejects active or future ferry obligations, is idempotent after success, preserves historical rows, and invalidates affected HR sessions.
6. Each successful write produces an audit event; failed validation or blocked retirement makes no changes.
7. No raw connection secrets, new production records, or live provider actions are required for these tests.

## References in the project

- `database/migrations/022_company_management.sql` — root-only company writes, retirement guards and HR scope
- `database/tests/022_company_management.sql` — database regression tests
- `api/tests/company-management.http.test.mjs` — HTTP workflow and permission tests
- `admin-dashboard/tests/company-management.ui.test.cjs` — browser workflow against an isolated API and database

- `database/migrations/001_foundation.sql` — companies table and active-code index
- `database/migrations/003_company_eligibility.sql` — HR and ferry memberships
- `database/migrations/005_wallet_billing.sql` — billing agreements and invoices
- `database/migrations/006_operations.sql` — audit events
- `database/migrations/007_lifecycle_guards.sql` — retirement function
- `database/migrations/021_users_roles.sql` — HR grant and company session invalidation
- `api/src/routes/auth.route.ts`, `api/src/routes/user.route.ts` — existing directory and account APIs
- `admin-dashboard/src/pages/Companies.tsx`, `admin-dashboard/src/pages/UsersAndRoles.tsx` — existing views
