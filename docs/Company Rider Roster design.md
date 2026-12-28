# Company Rider Roster

**Status:** Implemented in PostgreSQL migrations 032–036, the Express API and React dashboard. The module covers HR registration and management of company ferry enrollments, shared rider onboarding, and enrollment lifecycle.

### Excel batch registration

Open **Company → Rider Roster → Import Excel**. Download the template, then upload an unprotected `.xlsx` workbook (first worksheet, up to 200 employee rows and 5 MB). Employee name and Phone number headers are required. Start date and Last service day are optional. A blank start date uses the selected default, initially today's Yangon service date; a blank last day creates an open-ended enrollment. Enter dates in YYYY-MM-DD or use date-formatted Excel cells. Store phone numbers as text in international E.164 format; the import also normalizes Myanmar 09 and 95 number formats.

Review the preview before importing. Invalid rows are skipped; each valid row passes through the existing authorized enrollment transaction. Conflicts and restricted riders are reported per spreadsheet row, while successful employees appear immediately in the company roster as pending verification. Exact matching pending enrollments are reused on retry. The API endpoint `POST /companies/:companyId/roster/batch` accepts at most 200 normalized rows and returns per-row registration results. The workbook itself is parsed in the browser.

The Android-facing claim and verification endpoints share the existing development OTP preview; live SMS delivery and the Android screens remain part of the mobile authentication workstream. Registration starts today or later. An enrollment that has started and supports historical service must use effective end dates rather than withdrawal of its historical record.

## 1. Features and business rules

The existing Company → Rider Roster destination (`#/rider-roster`) becomes a company-scoped directory. It uses the companies, HR access, regular rider identity verification and booking restriction foundation already implemented through migration 031.

| Feature | Behavior |
| --- | --- |
| Company selection | Reuse the existing company selector. Root can select an active company; HR can select only an assigned active company. Each request carries its company ID. |
| Employee directory | List pending, upcoming, active, ended and cancelled enrollments. Search by company employee name or registered/current eligible phone, filter by onboarding and enrollment state, and paginate. |
| Register employee | HR enters employee name, international phone number and effective start date; optionally specifies the last eligible service day. Create a company membership awaiting rider verification/linkage. |
| Shared rider identity | A rider who already has a regular account uses the same account and rider ID. A new employee verifies their phone and creates a rider profile through the existing shared registration flow. |
| Enrollment onboarding | Before the phone is verified and the membership linked, show pending verification. After verification the roster shows linked identity, enrollment dates and effective state. |
| Edit employee | Edit company-specific employee name and permissible effective dates. Correct the registered phone of a pending membership before linkage. |
| Linked employee phone change | Proposed HR-initiated OTP workflow for eligible active/upcoming employees. The rider verifies the new number before the shared identity changes; existing IDs and history are retained. |
| One active company | A rider can have only one effective company enrollment for any service date. Sequential company employments are supported. |
| Restriction check | An active booking restriction blocks new company enrollment. Rider Support must resolve it first, or the temporary restriction must expire. Show HR the actionable conflict without revealing private restriction reasons. |
| End employment | HR sets the last eligible service day, or selects immediate end. Review dependent ferry assignments and sponsored bookings before confirming. |
| Cancel unstarted enrollment | Withdraw an erroneous or unused pending/future registration and preserve the cancelled record. |
| Enrollment history | Preserve previous and historical memberships, enrollment dates, actor and change history. |
| Audit | Existing Audit Log captures HR membership mutations. Add business-level enrollment events for date changes, phone corrections, verified linkage and end/cancellation reasons. |

### Permissions

| Capability | Root | Company HR | Rider Support | Dispatcher | Rider |
| --- | --- | --- | --- | --- | --- |
| View and search company roster | All companies | Assigned companies | — | — | Own enrollment |
| Register, edit, end or cancel | Active companies | Assigned active companies | — | — | — |
| Initiate verified employee phone change | Yes | Assigned eligible membership | — | — | Verify own new phone |
| Verify and claim matching enrollment | — | — | — | — | Own verified phone |
| Lift regular rider booking restriction | Yes | — | Eligible regular rider | — | — |
| Read company-sponsored ride history | All | Assigned companies | — | Existing operational scope | Own rides |
| Manage staff role grants and system audit | Yes | — | — | — | — |

The company roster exposes membership-specific fields. HR has no access through this module to an employee's personal paid bookings, wallet, restriction history, role grants, or employment with other companies. Root retains its overall permissions through existing workspaces. Dispatcher receives eligibility through operational boarding/manifest features. An employee who leaves a company can retain the same rider account and book as a regular rider; Customer Service gains access once there is no effective active enrollment (including pending phone-based enrollment).

### Enrollment and onboarding are independent states

| Enrollment state | Condition |
| --- | --- |
| Upcoming | Non-cancelled membership whose lower effective date is in the future |
| Active | Non-cancelled membership whose effective range contains today's Yangon service date |
| Ended | Non-cancelled membership with an upper bound on or before today's service date |
| Cancelled | `cancelled_at` is set |

| Onboarding state | Condition |
| --- | --- |
| Pending verification | `rider_id` and `linked_at` are null |
| Linked | Rider FK and `linked_at` are present following verification |
| Account unavailable | Linked identity is disabled or retired; show the problem in roster and prevent new service usage until resolved |

An active enrollment awaiting verification confers no boarding rights because there is no verified linked rider. Upcoming linked enrollments can be prepared in advance, but ferry entitlement begins on the effective service date. An effective pending enrollment removes the phone's existing rider from Customer Service scope in accordance with the already implemented guard. The employee can still use personally paid service under the approved rules, provided their own account is eligible.

### Effective dates and ending service

Use the existing `daterange` with inclusive lower and exclusive upper bounds. HR enters a start date and optional **last eligible service day**. For example, 1 January through 31 January is stored as `[2027-01-01,2027-02-01)`. Omitting the last day creates an open-ended membership. Service dates use `local_service_date()` and Asia/Yangon. A future-dated registration can be prepared before its start.

Proposed end policy for review:

- An ordinary end preserves eligibility through the selected last service day. Eligibility ceases from the following service date automatically, without requiring a scheduled status update.
- Immediate end makes the current Yangon service date the first ineligible day. If a same-day or future registration would otherwise become an empty range, cancel the eligible unused record with a reason instead.
- Prevent silent changes of past effective dates after any sponsored booking, boarding or assignment depends on them. Preserve membership ID and original sponsorship on historical records.
- On end, truncate overlapping ferry assignment ranges to the new membership range and cancel assignments entirely outside it, retaining history and auditing each change. Assignments are still managed through their dedicated upcoming module.
- If there are unboarded confirmed sponsored bookings or pending replacement offers on newly ineligible departures, show the blocking trips and require dispatch to resolve/cancel them before the end is confirmed. Sponsored trips have no rider payment to refund. Already boarded rides retain their existing sponsorship and can complete exit scanning. Preserve applicable existing bookings and assignments for service dates that remain eligible.
- Cancellation is for unused registrations. A membership supporting historical rides, bookings or assignments must use the appropriate effective end and dependency resolution rather than erasing the fact of enrollment.

Regular rider booking restrictions prevent enrollment creation, claim or activation while unresolved. A company enrollment can start or end automatically through its dates; the already approved rule allowing only temporary restrictions expiring before a planned enrollment begins prevents a conflicting future activation. HR cannot override that rule. Company fixed-fee agreements and invoices continue independently.

## 2. Data models

### Existing PostgreSQL tables

| Table | Relevant fields and purpose |
| --- | --- |
| `companies` | `id`, `code`, `name`, `retired_at` identify employer and lifecycle. |
| `company_hr_memberships` | `id`, `company_id`, `account_id`, `granted_at`, `revoked_at` determine current HR company access. |
| `accounts` | `id`, `display_name`, `phone`, `phone_verified_at`, `session_version`, `disabled_at`, `retired_at` maintain shared identity and login status. |
| `riders` | `id`, unique `account_id`, `created_at`, `retired_at` identify a passenger independent of employer. |
| `company_ferry_memberships` | Existing enrollment record with `id`, `company_id`, nullable `rider_id`, `registered_phone`, `effective`, `linked_at`, `off_peak_approved`, `approval_history`, `cancelled_at`. |
| `rider_restrictions` | Effective booking restriction with reason and lift history. Used by the existing enrollment guard. |
| `rider_identity_challenges` | Shared purpose-specific OTP challenges, attempts, expiration, consumption, revocation and initiator. |
| `rider_identity_events` | Append-only identity change and registration events. |
| `ferry_assignments` | Membership-based morning/evening assignment, effective range and cancellation. Used for end-of-enrollment dependency checks. |
| `bookings`, `rides` | Original `sponsoring_membership_id`, rider and departure references; preserve historical company sponsorship. |
| `admin_audit_events` | Administrative actor, resource, operation, record ID and occurrence time. |

`company_ferry_memberships` is the roster enrollment table. Keep one rider identity across all companies and regular service. Avoid adding a separate employee/rider identity table or storing company membership as a permanent rider flag.

### Proposed extensions to `company_ferry_memberships`

| Field | Type | Meaning |
| --- | --- | --- |
| `employee_name` | TEXT nullable for legacy rows | Company-specific employee name, required for new HR registrations. HR may correct this independent of the rider's shared display name. |
| `registered_at` | TIMESTAMPTZ nullable for legacy rows | Creation timestamp for new enrollment records. |
| `registered_by_account_id` | UUID FK → accounts, nullable for legacy rows | Responsible HR or root actor. |

For existing rows, preserve unknown enrollment creation time/actor as null. For missing legacy employee names, an eligible linked account's display name may be shown as a fallback; HR can save a company-specific name. Pending rows lacking a name can display a neutral “Name not provided”. Keep `registered_phone` as the enrollment registration identifier; after verified linkage, use the linked account's current verified number for eligible active/upcoming employees. Ended or cancelled rows show their original company enrollment phone and company name snapshot to avoid disclosing later changes to a former employer.

### Proposed new table `company_membership_events`

| Field | Type | Rules |
| --- | --- | --- |
| `id` | UUID PK | Immutable event ID |
| `membership_id` | UUID FK → company_ferry_memberships | Original membership retained |
| `actor_account_id` | UUID FK → accounts, nullable | HR/root initiating actor or verified rider; nullable only for an explicitly recorded system action |
| `event_type` | ENUM or constrained TEXT | `registered`, `employee_updated`, `pending_phone_corrected`, `linked`, `effective_dates_changed`, `ended`, `cancelled`, `linked_phone_changed` |
| `occurred_at` | TIMESTAMPTZ | Database-generated event time |
| `reason` | TEXT nullable | Required for end/cancel and phone correction where applicable |
| `previous_effective`, `new_effective` | DATERANGE nullable | Effective-range change details when applicable |
| `change_summary` | JSONB nullable | Allowlisted company-specific changes; keep phone summaries masked in history and exclude OTP data and private account information |
| `identity_challenge_id` | UUID FK nullable | Link to successful verified identity workflow when applicable |

Append-only event records complement the existing audit trigger. Prevent direct history writes or deletion by runtime roles, including HR. Historical naming and source details remain tied to the enrollment. Root's audit directory still displays the operational audit table.

### Proposed extension to `rider_identity_challenges`

For verified HR-initiated phone changes, add nullable `company_membership_id` FK. Distinguish the company-scoped initiation from regular Customer Service initiation using this membership context. Preserve existing purpose `change_rider_phone`, opaque challenge IDs and existing registration OTP flow. When the context is present, require the initiating actor to still be root or current HR for that active company membership at completion. Existing regular Rider Support phone changes keep their present scope checks. Expired or stale challenges cannot change an account.

### ERD

```mermaid
erDiagram
    COMPANIES ||--o{ COMPANY_HR_MEMBERSHIPS : grants
    ACCOUNTS ||--o{ COMPANY_HR_MEMBERSHIPS : receives
    ACCOUNTS ||--o| RIDERS : owns
    COMPANIES ||--o{ COMPANY_FERRY_MEMBERSHIPS : enrolls
    RIDERS o|--o{ COMPANY_FERRY_MEMBERSHIPS : linked_to
    RIDERS ||--o{ RIDER_RESTRICTIONS : restricted
    COMPANY_FERRY_MEMBERSHIPS ||--o{ COMPANY_MEMBERSHIP_EVENTS : records
    ACCOUNTS o|--o{ COMPANY_MEMBERSHIP_EVENTS : performs
    COMPANY_FERRY_MEMBERSHIPS o|--o{ RIDER_IDENTITY_CHALLENGES : authorizes
    COMPANY_FERRY_MEMBERSHIPS ||--o{ FERRY_ASSIGNMENTS : assigns
    COMPANY_FERRY_MEMBERSHIPS o|--o{ BOOKINGS : sponsors
    COMPANY_FERRY_MEMBERSHIPS o|--o{ RIDES : sponsors
```

### Indexes, constraints and access

| Index or constraint | Purpose |
| --- | --- |
| Existing `company_hr_active` | Unique current HR permissions per account/company |
| Existing `ferry_membership_roster` | Company and rider lookup |
| Existing `ferry_membership_phone_pending` | Eligible pending phone lookup |
| Existing GiST exclusions for linked rider and pending phone | Prevent overlapping date ranges within each identity state |
| Existing unique `(id, rider_id)` | Foreign-key protection of original booking/ride sponsorship |
| Proposed `(company_id, lower(effective), id)` partial index where `cancelled_at IS NULL` | Upcoming and active company roster filtering |
| Proposed `(company_id, registered_at DESC, id)` | Paginated enrollment directory and history |
| Proposed `(membership_id, occurred_at DESC, id DESC)` on event table | Membership history pagination |

The linked-rider and pending-phone exclusion constraints apply to separate subsets. A new pending row could otherwise overlap an existing linked rider on the same phone. Use the existing `lock_rider_identity()` transaction lock to validate across both states, including a linked rider's current account phone and pending rows matching that identity. Recheck on create, pending-phone correction, effective-date changes and claim. Keep the database exclusions as the final defense within each subset. Do not apply uniqueness based on an old registered phone across all linked historical memberships, because verified numbers can change and be reused later.

Verify actual query plans (`EXPLAIN (ANALYZE, BUFFERS)`) for company, name and phone searches and enrollment counts. Reuse existing exact E.164 phone indexes; add text-search indexing based on measured directory size. The API uses authenticated actor transaction context, scoped security-definer functions with a fixed search path and limited EXECUTE privileges, and existing RLS. Retired company history is root-readable; mutation requires an active company. Keep RLS and narrowly scoped return fields on any added tables.

## 3. Database queries and operations

The SQL examples describe the implemented operations. Parameters are bound through the API repository. Reads validate `can_read_company(company_id)` and mutations validate `can_manage_company(company_id)`. Current HR authorization is rechecked and the relevant identity is locked inside the write transaction. Because account RLS hides employee identities from HR, authorized roster fields are returned through purpose-specific owner-visible functions.

### 3.1 Company roster list

```sql
SELECT m.id AS membership_id, m.company_id, m.rider_id,
       coalesce(m.employee_name,
         CASE WHEN m.cancelled_at IS NULL
                    AND (upper_inf(m.effective) OR upper(m.effective) > ev_ferry.local_service_date())
              THEN a.display_name END,
         'Name not provided') AS employee_name,
       CASE WHEN m.cancelled_at IS NULL
                  AND (upper_inf(m.effective) OR upper(m.effective) > ev_ferry.local_service_date())
                  AND a.phone_verified_at IS NOT NULL
            THEN a.phone ELSE m.registered_phone END AS roster_phone,
       lower(m.effective) AS starts_on,
       CASE WHEN upper_inf(m.effective) THEN NULL
            ELSE upper(m.effective) - 1 END AS last_service_day,
       CASE WHEN m.cancelled_at IS NOT NULL THEN 'cancelled'
            WHEN m.effective @> ev_ferry.local_service_date() THEN 'active'
            WHEN lower(m.effective) > ev_ferry.local_service_date() THEN 'upcoming'
            ELSE 'ended' END AS enrollment_status,
       CASE WHEN m.rider_id IS NULL THEN 'pending_verification'
            WHEN m.cancelled_at IS NULL
                 AND (upper_inf(m.effective) OR upper(m.effective) > ev_ferry.local_service_date())
                 AND (a.disabled_at IS NOT NULL OR a.retired_at IS NOT NULL
                      OR r.retired_at IS NOT NULL) THEN 'account_unavailable'
            ELSE 'linked' END AS onboarding_status,
       m.linked_at, m.registered_at, m.off_peak_approved
FROM ev_ferry.company_ferry_memberships m
LEFT JOIN ev_ferry.riders r ON r.id = m.rider_id
LEFT JOIN ev_ferry.accounts a ON a.id = r.account_id
WHERE m.company_id = $1::uuid
  AND ev_ferry.can_read_company(m.company_id)
ORDER BY lower(m.effective) DESC, m.id
LIMIT $2 OFFSET $3;
```

In the implementation, derive scoped roster fields in a reusable query, filter by search text, enrollment status, onboarding status and date range before pagination, and use the same predicates for total count. For ended/cancelled rows use only retained company data when searching, filtering or reporting identity; do not expose a former employee's new phone or account activity. Implement `company_roster_records(company)` and `company_roster_member(company, membership)` returning only the company-authorized projection; use a stable sort with membership ID as tie-breaker. Employee phone can be displayed in full to authorized HR within the company roster.

### 3.2 Register employee and check duplication

Existing `register_ferry_member(company, phone, effective_dates)` establishes authorized pending membership and invokes the restriction guard. Extend or wrap it with a verified transaction routine accepting the employee name, start date and optional last day. Preserve its current callers and authorization. Use the same identity lock before eligibility lookup and mutation.

```sql
-- Proposed business operation using inclusive UI end date.
SELECT ev_ferry.create_company_roster_member(
    $1::uuid, $2::text, $3::ev_ferry.phone_e164,
    $4::date, $5::date
);
```

Example internal overlap test after identifying any existing live account and linked rider for the submitted normalized phone:

```sql
SELECT EXISTS (
    SELECT 1 FROM ev_ferry.company_ferry_memberships m
    JOIN ev_ferry.companies c ON c.id = m.company_id
    LEFT JOIN ev_ferry.riders r ON r.id = m.rider_id
    LEFT JOIN ev_ferry.accounts a ON a.id = r.account_id
    WHERE c.retired_at IS NULL AND m.cancelled_at IS NULL
      AND m.effective && $1::daterange
      AND ($2::uuid IS NULL OR m.id <> $2::uuid)
      AND (m.rider_id = $3::uuid
        OR (m.rider_id IS NULL AND m.registered_phone = $4::ev_ferry.phone_e164)
        OR (m.rider_id IS NOT NULL AND a.phone = $4::ev_ferry.phone_e164
            AND a.retired_at IS NULL))
) AS conflicting_enrollment;
```

The existing enrollment restriction trigger checks linked rider and registered phone for unresolved effective restrictions. Reuse it and explicitly check before insertion/update/claim under the identity lock. A conflict returns a generic `enrollment_conflict` or `rider_restricted` result to HR, without another company's name or the restriction reason. Exact duplicate pending requests can return the existing enrollment in the same company if metadata matches; conflicting dates/names should prompt review. Ensure new/edited dates are nonempty and valid, and prevent linked identities with disabled or retired accounts from being misrepresented as service-ready.

### 3.3 Shared phone verification and linkage

The existing `verify_rider_identity_challenge` creates/reuses a rider account and links matching active pending memberships on successful registration. The existing `claim_ferry_membership()` links a pending current enrollment for an authenticated verified rider. Existing login by itself does not claim all upcoming enrollments. Extend this behavior through a common linking helper preserving previous current-enrollment contract.

1. New employees register using the existing `/auth/rider-registration` OTP endpoints. Existing riders sign in using their existing phone and OTP.
2. After ownership verification, allow the authenticated rider app to request a claim. The server derives rider ID and verified phone from the authenticated account, never from HR-supplied user IDs.
3. In the shared identity transaction, find active and upcoming non-cancelled pending memberships whose registered phone matches. Recheck company activity, unresolved restrictions and all overlapping linked/pending enrollments. Link only valid nonoverlapping current/future memberships to the verified rider. Existing linked memberships are returned unchanged on retry.
4. Update `rider_id` and `linked_at` together, append the enrollment event, retain `registered_phone`, and return current/upcoming company eligibility to the rider. The same verified account/rider identity is preserved, including the existing wallet and trip history.

```sql
-- Illustrative internal write, after ownership and overlap checks.
UPDATE ev_ferry.company_ferry_memberships
SET rider_id = $1::uuid, linked_at = clock_timestamp()
WHERE id = $2::uuid AND rider_id IS NULL AND cancelled_at IS NULL
  AND registered_phone = $3::ev_ferry.phone_e164
  AND effective && daterange(ev_ferry.local_service_date(), NULL, '[)')
RETURNING id, rider_id, linked_at;
```

On a future enrollment, linkage prepares eligibility and does not permit company-covered service before its lower effective date. If a legacy conflict prevents linkage, return a support/HR resolution state; avoid exposing an unrelated company. Process compatible pending intervals in a deterministic order with one transaction. No duplicate rider creation, no HR password management and no OTP disclosure in the staff response. The existing OTP preview is used in development; production delivery depends on the later SMS/mobile integration.

### 3.4 Edit employee and phone

```sql
-- Proposed authorized routines.
SELECT ev_ferry.update_company_roster_member($1::uuid, $2::uuid, $3::text, $4::date, $5::date);
SELECT ev_ferry.correct_pending_roster_phone($1::uuid, $2::uuid, $3::ev_ferry.phone_e164, $4::text);
```

The first updates company-specific fields and eligible date ranges. Do not edit the shared account display name from the roster. The pending-phone routine must acquire the shared identity lock, verify that the row is still unlinked and not ended/cancelled, and repeat phone conflict and restriction checks. Revoke stale assisted identity challenges linked specifically to the corrected registration; public sign-in challenges remain governed by their own identity policies. A linked phone change starts the existing verified identity process with company membership context; the rider supplies OTP for the new number. Revalidate HR role and company scope at verification, check destination phone ownership/conflicting pending enrollments, preserve existing driver/account guards and revoke old sessions. Preserve old membership registration phone and existing rider/booking/ride IDs. HR's ability to initiate this verified linked-phone flow is a proposed decision.

### 3.5 End or cancel membership

```sql
-- Proposed operation, following dependency validation.
SELECT ev_ferry.end_company_roster_member($1::uuid, $2::uuid, $3::date, $4::text);
SELECT ev_ferry.cancel_company_roster_member($1::uuid, $2::uuid, $3::text);
```

`end_company_roster_member` takes the first ineligible service date. Calculate the new range as `[original_start, first_ineligible_day)`, validate it and preserve elapsed history. When empty for unused registration, use `cancelled_at`; avoid invalid empty ranges. End/cancel verifies company scope, records reason, checks future dependencies and applies assignment range trimming/cancellation and membership event in the same transaction. Use existing `cancel_ferry_membership()` for the legitimate unused-cancellation behavior or update its guard; prevent other entry points bypassing the new lifecycle rules.

Example blocker enquiry for confirmed unboarded sponsored bookings affected by an end date:

```sql
SELECT b.id, b.departure_id, d.service_date, b.status
FROM ev_ferry.bookings b
JOIN ev_ferry.departures d ON d.id = b.departure_id
WHERE b.sponsoring_membership_id = $1::uuid
  AND b.status = 'confirmed'
  AND d.service_date >= $2::date
  AND d.status IN ('published', 'running')
  AND NOT EXISTS (SELECT FROM ev_ferry.rides r WHERE r.booking_id = b.id);
```

Also inspect affected held reservations if present, unresolved booking change offers, and assignment ranges; return scoped counts/details for preview and recheck at confirmation. The roster does not change wallets or cancel individually paid bookings. Booking and boarding need to recheck the current sponsorship eligibility for the service date, including the confirmed sponsored booking path that currently relies on the stored booking status. Serialize those admission checks with enrollment termination via account/identity locks. Take existing departure locks before account share locks on booking/boarding paths; roster operations use shared identity lock then relevant account/membership locks and avoid acquiring departure locks while holding account locks. Use consistent lock order for registration, claim, HR grants, phone change, restrictions and enrollment changes. Test concurrent termination and boarding as well as concurrent restriction, registration and claim.

## 4. API routes

Use existing Express API conventions and dashboard `/api` proxy. Every company roster route names its company explicitly and verifies the membership belongs to that company. Root can read all authorized company records; Company HR operates only on assigned active companies. Use existing API responses, validation, actor context, audit and OpenAPI structure.

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/companies/:companyId/roster` | Paginated roster, search and filters |
| GET | `/companies/:companyId/roster/:membershipId` | Company membership detail and service eligibility |
| POST | `/companies/:companyId/roster` | Register employee and effective dates |
| PATCH | `/companies/:companyId/roster/:membershipId` | Edit company name and permitted dates |
| PATCH | `/companies/:companyId/roster/:membershipId/pending-phone` | Correct unlinked registration phone |
| POST | `/companies/:companyId/roster/:membershipId/phone-change` | Initiate linked employee verified phone change |
| GET | `/companies/:companyId/roster/identity-challenges/:challengeId` | View scoped verification status |
| POST | `/companies/:companyId/roster/identity-challenges/:challengeId/resend` | Reissue expired verification subject to scope and throttling |
| GET | `/companies/:companyId/roster/:membershipId/history` | Membership-specific change events |
| GET | `/companies/:companyId/roster/:membershipId/end-preview?firstIneligibleDate=YYYY-MM-DD` | Show affected assignments/reservations before ending |
| POST | `/companies/:companyId/roster/:membershipId/end` | End effective dates or immediately withdraw eligible unused record |
| POST | `/companies/:companyId/roster/:membershipId/cancel` | Cancel unstarted/unused registration with reason |
| GET | `/rider/company-enrollments` | Own active and upcoming company enrollment status |
| POST | `/rider/company-enrollments/claim` | Verify current actor's phone and link matching eligible memberships |
| POST | `/auth/rider-registration`, `/auth/rider-registration/:challengeId/verify` | Existing shared onboarding endpoints |
| POST | `/auth/rider-phone-change/:challengeId/verify` | Existing rider OTP verification extended for authorized HR phone changes |

The existing `/companies` API router is root-only for company master management. Mount roster endpoints with independent Root/HR protection and company scope before the root-only master router handles that prefix, or in a dedicated parent router. Do not broaden the authorization of existing company CRUD endpoints.

Directory filters: `search`, `enrollmentStatus`, `onboardingStatus`, `effectiveOn`, `page`, `pageSize`. Response uses `items`, `page`, `pageSize`, `total`. Each item contains company-specific name, phone, membership ID, nullable rider ID, effective dates, enrollment and onboarding state, registration/linkage dates and read-only off-peak approval flag. Company assignment/approval actions follow in their next modules.

### Example requests

Register an employee:

```json
{
  "employeeName": "May Thiri",
  "phone": "+959123456789",
  "startsOn": "2027-01-01",
  "lastServiceDay": null
}
```

Success (201 Created, example):

```json
{
  "membershipId": "10000000-0000-4000-8000-000000000001",
  "employeeName": "May Thiri",
  "phone": "+959123456789",
  "riderId": null,
  "startsOn": "2027-01-01",
  "lastServiceDay": null,
  "enrollmentStatus": "upcoming",
  "onboardingStatus": "pending_verification"
}
```

End effective 1 February:

```json
{
  "firstIneligibleDate": "2027-02-01",
  "reason": "Employee left company"
}
```

Example 409 conflict:

```json
{
  "code": "rider_restricted",
  "error": "The rider must contact Rider Support to resolve booking access before company enrollment."
}
```

Use 401 for missing/invalid authentication, 403 for workspace or company permission denied, 404 for a membership outside selected company scope, 400 for invalid phone/date/fields, 409 for enrollment conflicts or dependency blockers, and 429 for OTP throttling. Avoid revealing another company's roster or underlying restriction details through error messages. Retry claims and exact duplicate requests safely; repeated end/cancel operations should return current state or a clear conflict without duplicate history.

## 5. Flowcharts

### HR registration and rider enrollment

```mermaid
flowchart TD
    A[HR or Root signs in] --> B[Select permitted company]
    B --> C[Register employee name, phone and dates]
    C --> D{Valid company scope and dates?}
    D -- No --> E[Reject request]
    D -- Yes --> F{Active restriction or overlapping enrollment?}
    F -- Yes --> G[Show scoped conflict and resolution guidance]
    F -- No --> H[Save pending enrollment and audit]
    H --> I[Rider opens Android app]
    I --> J{Existing rider account?}
    J -- Yes --> K[Sign in with phone and OTP]
    J -- No --> L[Register and verify phone using OTP]
    K --> M[Claim eligible matching enrollment]
    L --> M
    M --> N{Ownership, company and eligibility valid?}
    N -- No --> O[Pending resolution]
    N -- Yes --> P[Link existing or new rider profile]
    P --> Q{Enrollment start reached?}
    Q -- Yes --> R[Active linked employee]
    Q -- No --> S[Upcoming linked employee]
```

### End company enrollment

```mermaid
flowchart TD
    A[HR opens company employee detail] --> B[Select last service day or immediate end]
    B --> C[Preview affected assignments and sponsored bookings]
    C --> D{Blocking sponsored reservations or offers?}
    D -- Yes --> E[Dispatch resolves affected services]
    E --> C
    D -- No --> F[HR confirms end with reason]
    F --> G[Recheck scope and dependencies under lock]
    G --> H[End membership and trim future assignments]
    H --> I[Save event and audit]
    I --> J[Effective end date reached]
    J --> K[Company eligibility ends]
    K --> L{Another active company enrollment?}
    L -- No --> M[Rider Support can manage same rider ID]
    L -- Yes --> N[New company manages its own enrollment]
```

## 6. UI sketch samples

Use the existing React/TypeScript admin dashboard, Tailwind forms, filtering, tables, badges and navigation patterns. The existing `#/rider-roster?company=<companyId>` is the list route. A detail route can use `#/rider-roster/<membershipId>?company=<companyId>` with the existing company selection guard extended to nested paths. Root and multi-company HR select company explicitly; one-company HR uses the authenticated assigned company. Keep company context visible throughout registration, detail and mutating forms.

### A. Company → Rider Roster

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ EV Ferry / Company / Rider Roster                   [+ Register employee]   │
│ Company [Acme Myanmar ▾]                                                     │
│                                                                              │
│ Active 120     Pending verification 12     Upcoming 8     Ended 15           │
│                                                                              │
│ Search name or phone [_________________] [Search]                            │
│ Enrollment [All ▾]  Onboarding [All ▾]  Effective on [__________]  [Clear]  │
│                                                                              │
│ Employee    Phone            Enrollment   Onboarding           Starts      │
│ ──────────────────────────────────────────────────────────────────────────── │
│ May Thiri   +959••••6789      Active       ● Linked             01 Jan 2027  │
│ Ko Min      +959••••4321      Active       ○ Pending verification 01 Jan    │
│ Su Mon      +959••••1122      Upcoming     ● Linked             15 Jan 2027  │
│ Moe Aung    +959••••8888      Ended        Linked               01 Oct 2026  │
│                                                                [View each]  │
│ 143 enrollments shown across statuses                        [Prev] [Next]  │
└──────────────────────────────────────────────────────────────────────────────┘
```

Counts should clearly define their states; pending verification may overlap active and upcoming counts. Count calculations use the same company scope. Table example phone numbers are masked for illustration; HR sees the authorized roster number in the actual UI.

### B. Register employee

```text
┌───────────────────────────────────────────────────────┐
│ Register employee                               [×]  │
│ Company: Acme Myanmar                                │
│                                                       │
│ Employee name *    [May Thiri______________________]  │
│ Phone number *     [+959123456789__________________]  │
│ Start date *       [01 Jan 2027]                      │
│ Last service day   [                    ]             │
│ [✓] No specified end date                            │
│                                                       │
│ The employee verifies this phone in the rider app.    │
│                              [Cancel] [Register]      │
└───────────────────────────────────────────────────────┘
```

For conflict state display “Enrollment blocked. Ask the rider to contact Rider Support to resolve booking access” or the generic overlapping-enrollment message. Keep prior input for correction. On success show pending onboarding state and instructions to use the registered phone in the rider app. A registered number alone creates no OTP in the HR portal.

### C. Employee enrollment detail

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ ← Rider Roster      Acme Myanmar                                            │
│ May Thiri                       ● Active    ● Linked                         │
│ +959••••6789 · Verified                    [Edit employee] [End enrollment] │
│                                                                              │
│ [Enrollment] [History] [Assignments · Later] [Ride History · Later]          │
│                                                                              │
│ Company employee name      May Thiri                                          │
│ Starts                     01 Jan 2027                                        │
│ Last service day           Open-ended                                        │
│ Onboarding                 Linked 28 Dec 2026                                 │
│ Phone                      +959••••6789  [Request verified change]            │
│ Off-peak eligibility       Not approved                                      │
│                                                                              │
│ Enrollment history                                                           │
│ 28 Dec 2026   Employee registered      HR • Aye Aye                          │
│ 28 Dec 2026   Phone verified & linked  Rider                                 │
└──────────────────────────────────────────────────────────────────────────────┘
```

Pending membership shows **Pending verification**, **Correct registered phone**, and **Cancel registration** where eligible. Ended/cancelled rows show retained details and history in read-only mode. A retired company is read-only for root. Hide mutation actions unavailable to the current actor and enrollment state. Always enforce restrictions and authorization server-side.

### D. End enrollment and dependency review

```text
┌─────────────────────────────────────────────────────────┐
│ End employee enrollment                           [×]  │
│ May Thiri — Acme Myanmar                               │
│                                                         │
│ (●) Select last eligible service day                   │
│     [31 Jan 2027]                                      │
│ ( ) End immediately                                    │
│ Reason * [Employee left company_____________________]   │
│                                                         │
│ Effective from 1 Feb 2027                              │
│ 2 ferry assignments will be shortened or cancelled.    │
│ 0 conflicting sponsored bookings and offers.           │
│                                                         │
│ Company ferry eligibility ends on the effective date.  │
│                        [Cancel] [Confirm end]          │
└─────────────────────────────────────────────────────────┘
```

If blocking sponsored bookings exist, show scoped trips for dispatch resolution and disable confirmation until they are resolved. Include accessible labels and feedback for loading, empty results, invalid fields, denied access, conflict, verification pending, stale data and network retry. Render date values in Yangon service dates even when a browser uses a different local timezone.

## 7. Proposed implementation order and tests

| Order | Work and verification |
| --- | --- |
| 1. Database | Migrate from 031; extend membership fields and events, scoped read/write functions, constraints, indexes and RLS. Test old linked and pending rows, historical data and clean migration. |
| 2. Eligibility integration | Reuse registration and claim business rules, cover linked/pending overlap, restriction checks, future linkage, edit/termination guards and role revocation. Test races with registration, HR grants, other HR enrollment, rider restriction, claim and boarding. |
| 3. API | Add repository, service, controller, validation, routes and OpenAPI. Test unauthorized company/role requests, pagination, enrollment statuses, existing/new identity linkage, dates, conflict messages, verified phone corrections and audit history. |
| 4. Admin UI | Replace Rider Roster placeholder; implement company selection, list, registration, details, edit, verified phone-change initiation, end preview, cancellation and history. Verify root, one/multi-company HR, direct URL denial, validation, and status changes in browser tests. |
| 5. Shared onboarding | Test regular and company rider OTP endpoints and company claim APIs; ensure one verified identity per rider and correct access transition after effective end. Android UI remains part of the roadmap's mobile workstream. |

Required scenarios include same-phone concurrent enrollment by two companies, linked-versus-pending overlap, sequential nonoverlapping enrollment, blocked restricted rider enrollment, proper access restoration after ending a membership, no information exposure to former HR, existing sponsored boarding unaffected for still-eligible dates, protected historical sponsorship, and safe retries. Run the existing PostgreSQL, concurrency, API and UI regression suites in Docker before deploying.

### Implemented lifecycle decisions

1. HR maintains a company-specific employee name and registers the phone. The shared account and rider IDs continue across employment changes.
2. Verified linkage may prepare upcoming, nonoverlapping enrollments; eligibility starts only on their service date.
3. HR can initiate a verified linked employee phone change, while a pending phone can be corrected directly subject to identity and enrollment checks.
4. End enrollment using an inclusive last service day or immediate end, with future ferry assignments trimmed, blocking sponsored reservations resolved by dispatch and historical rides retained.

After Company Rider Roster, the approved roadmap proceeds to **Ferry Assignments, Off-Peak Approvals and Company Runs**.
