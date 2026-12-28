# Rider Support role, permissions and Customer Service navigation

**Status:** Role, permissions, and Customer Service navigation implemented in migrations 024–025, the API and dashboard. PostgreSQL regression tests, API integration tests and browser UI tests passed. Operational rider management features remain scheduled for subsequent modules.

## 1. Scope and features

This is the role and access foundation of Customer Service. The regular rider management module will subsequently deliver the rider directory and its actions. Booking, wallet and dispute actions depend on their corresponding operational modules.

| Feature | Design for this module |
| --- | --- |
| Rider Support role | Add `rider_support` to the existing staff role catalog. Root administrators can assign or revoke it through Users & Roles. |
| Authentication | Reuse phone number, OTP, access tokens and session invalidation. A support-only staff account can sign in to the dashboard. |
| Customer Service workspace | Add Riders, Bookings, Ride History and Support Requests to the sidebar. Give each destination its own access check. |
| Access boundaries | Root and Rider Support can enter Customer Service; the latter's operational scope is restricted to riders without active company enrollment. |
| Audit | Reuse account role audit events and existing read-only Administration → Audit Log. |
| Module readiness | Show a clear pending-module state on destinations whose operational features are still awaiting implementation. |

### Approved downstream responsibilities

| Operation | Rider Support access and rules |
| --- | --- |
| Rider registration | Assist registration using phone number and OTP. The rider verifies their number. Existing accounts are reused. |
| Rider profile | View and edit eligible rider profiles. Phone changes require verification of the new number, an audit event and session invalidation. |
| Booking restriction | Apply a temporary or indefinite restriction with a reason; manually lift it or allow it to expire. Prevent new bookings while retaining sign-in, wallet access and confirmed bookings. |
| Company enrollment | Rider Support must resolve an active restriction before HR enrolls the rider. Once enrollment is active, remove the rider from Customer Service scope. When enrollment ends, access returns. |
| Booking history | View personally paid bookings and cancel an eligible booking before the bus departs its pickup stop, provided the rider has not boarded. |
| Cancellation | Release reserved segments and automatically credit the paid fare to the wallet once, using the approved cancellation transaction. |
| Ride history | View personal rides, including boarding and drop-off records. Company-covered historical rides remain company-scoped. |
| Wallet | View wallet balance and eligible personal transactions; automatic credits follow authorized cancellation rules. Manual adjustments require separate authority. |
| Extra fare disputes | Submit a dispute on the rider's behalf; dispatch investigates and decides. Pause collection of the disputed amount while under review. |

### Role permissions

| Capability | Root | Rider Support | Dispatcher | Company HR |
| --- | --- | --- | --- | --- |
| Manage staff roles and access | Yes | — | — | — |
| Read system Audit Log | Yes | — | — | — |
| Enter Customer Service | Yes | Yes | — | — |
| Manage regular rider accounts | Yes | Eligible riders | — | — |
| Restrict or lift regular rider booking access | Yes | Eligible riders | — | — |
| View personal booking and ride history in Customer Service | Yes | Eligible riders | — | — |
| Cancel regular bookings from Customer Service | Yes | Eligible bookings | — | — |
| View regular rider wallet in Customer Service | Yes | Read only | — | — |
| Submit rider fare dispute | Yes | Eligible riders | — | — |
| Resolve fare dispute and operational exceptions | Yes | — | Yes | — |
| Manage fleet and scheduling | Yes | — | Yes | — |
| Manage company roster and ferry assignments | Yes | — | — | Assigned companies |
| View company-covered ride history | Yes | — | Operational access | Assigned companies |

These are workspace-specific permissions. Dispatch retains its existing operational access to trips. Staff with several roles inherit each independently authorized workspace (proposed continuation of the existing role model). HR membership always remains scoped to assigned companies. A support-only staff account has no company IDs. Root continues to manage any rider where appropriate, through the corresponding workspace.

## 2. Data models

All foundation tables already exist in PostgreSQL's `ev_ferry` schema. One new enum value and changes to staff role validation are sufficient for the role foundation. The existing audit table records role changes.

| Model | Fields relevant to Rider Support | Purpose |
| --- | --- | --- |
| `platform_role` (enum) | `root_admin`, `dispatcher`, proposed `rider_support` | Platform-wide staff roles. Company HR remains derived from active company HR memberships. |
| `accounts` | `id` UUID PK, `display_name`, `phone`, `phone_verified_at`, `session_version`, `disabled_at`, `retired_at` | Shared account identity, access status and session revocation. |
| `account_roles` | `account_id` FK, `role`, `granted_at`, `revoked_at`; composite PK | Role grant and revocation history. Active grant has null `revoked_at`. |
| `riders` | `id` UUID PK, `account_id` unique FK, `created_at`, `retired_at` | Shared rider profile, independent of company assignment. |
| `company_ferry_memberships` | `id` UUID PK, `company_id` FK, `rider_id` FK nullable, `registered_phone`, `effective` daterange, `cancelled_at` | Determines current enrollment and future support eligibility. |
| `companies` | `id` UUID PK, `retired_at` | Company lifecycle. |
| `admin_audit_events` | `id`, `actor_account_id`, `resource`, `operation`, `record_id`, `occurred_at` | Administrative activity history (use actual schema field names when implementing). |

Existing account role grants already use a unique partial index on `(account_id, role)` where `revoked_at IS NULL`. Existing rider uniqueness, membership exclusion constraints and active phone indexes support eligibility checks. Review the actual query plans before adding any index. Grant revocation uses `revoked_at`; identity soft retirement uses `retired_at`.

```mermaid
erDiagram
    ACCOUNTS ||--o{ ACCOUNT_ROLES : receives
    ACCOUNTS ||--o| RIDERS : represents
    ACCOUNTS ||--o{ ADMIN_AUDIT_EVENTS : performs
    RIDERS o|--o{ COMPANY_FERRY_MEMBERSHIPS : enrolls
    COMPANIES ||--o{ COMPANY_FERRY_MEMBERSHIPS : sponsors
```

### Application data models

Extend the existing TypeScript role unions and role catalog in both API and dashboard. Extend navigation scope with `customer_service`. Derive access from the server-authorized role list.

```ts
type StaffRole = 'root_admin' | 'dispatcher' | 'company_hr' | 'rider_support';
type UserRole = StaffRole | 'driver' | 'rider';

interface CustomerServiceAccess {
  allowed: boolean;
}
```

The existing `AccountAccess` contract continues returning `sub`, `roles`, `companyAccess` and `sessionVersion`. A Rider Support role has no additional company grant. Customer Service can derive its own capability from authenticated roles and an API access check; persist no second source of role membership.

### Future restriction model (regular rider management module)

Proposed `rider_restrictions` would record `id`, `rider_id`, `reason`, `starts_at`, nullable `expires_at`, `created_by_account_id`, nullable `lifted_at`, nullable `lifted_by_account_id`, and lift reason. A null expiry allows an indefinite restriction. The effective state is evaluated from timestamps, with all restriction and lift history retained. Account restriction is separate from `accounts.disabled_at`, which affects login. The rider management design will finalize this table and the transaction strategy for overlapping restrictions and enrollment.

## 3. Database queries and authorization

The SQL below is a design reference for future migrations and testing. Parameterized examples assume the authenticated actor context used by the existing API.

### 3.1 Add the role and extend existing grant routines

```sql
ALTER TYPE ev_ferry.platform_role
    ADD VALUE IF NOT EXISTS 'rider_support';
```

Proposed migration sequence after 023: 024 adds the enum value and commits; 025 updates validation and grant routines. Extend `validate_staff_access` to accept `rider_support`, and `set_staff_access` to insert and revoke its platform grant. Retain root protection, company ID validation, active account checks and the existing `invalidate_changed_permission` trigger. `account_granted_roles`, `sign_in_access` and `account_access` already derive platform roles from active grants; verify new-role propagation. Use the existing root-guarded routines rather than granting direct staff writes.

```sql
-- Root assigns the complete desired role set to a new staff user.
SELECT ev_ferry.create_managed_user(
    $1, $2::ev_ferry.phone_e164,
    ARRAY['rider_support']::text[], ARRAY[]::uuid[]
);

-- Root changes an existing account's complete staff access set.
SELECT ev_ferry.update_managed_user_access(
    $1::uuid, $2::text[], $3::uuid[]
);

-- Root checks the active role grants for review.
SELECT account_id, role, granted_at
FROM ev_ferry.account_roles
WHERE account_id = $1::uuid AND revoked_at IS NULL;
```

### 3.2 Check the Customer Service capability

```sql
SELECT ev_ferry.has_role('root_admin')
    OR ev_ferry.has_role('rider_support') AS allowed;
```

Use the same verified account identity for API authentication and transaction-local PostgreSQL actor context. A revoked grant or disabled account must invalidate existing access. Protect root-only routes and all future support endpoints independently of navigation visibility.

### 3.3 Future rider scope query

This query illustrates the required live eligibility check used by the future directory and mutations. Consider both linked and currently effective pending phone-based enrollment, to avoid overlapping HR and support management. The final eligibility helper must enforce role and target scope in a narrowly granted database function, using a fixed search path and owner-visible membership data; querying via an HR-filtered RLS policy alone can hide enrollments.

```sql
SELECT r.id, a.display_name, a.phone
FROM ev_ferry.riders r
JOIN ev_ferry.accounts a ON a.id = r.account_id
WHERE (ev_ferry.has_role('root_admin')
       OR ev_ferry.has_role('rider_support'))
  AND r.retired_at IS NULL
  AND a.retired_at IS NULL
  AND NOT EXISTS (
    SELECT 1
    FROM ev_ferry.company_ferry_memberships m
    JOIN ev_ferry.companies c ON c.id = m.company_id
    WHERE m.cancelled_at IS NULL
      AND c.retired_at IS NULL
      AND m.effective @> ev_ferry.local_service_date()
      AND (m.rider_id = r.id OR
           (m.rider_id IS NULL AND m.registered_phone = a.phone))
  )
ORDER BY a.display_name, r.id;
```

The same guard applies to list, search, details and every mutation, including direct ID lookups. A support request or cached directory entry does not establish eligibility permanently. For bookings and rides, also require `sponsoring_membership_id IS NULL` for the selected record. For write operations, use a transaction and coordinate eligibility/restriction checks with HR enrollment by locking the same rider identity, including phone-based pending enrollment. Keep API database grants limited to purpose-specific functions or scoped policies, and exclude OTP hashes, credentials and unrelated company records from response data.

## 4. API routes

The API paths below use the existing Express convention; dashboard requests use the configured `/api` proxy. Reuse the existing response and error conventions.

| Method | Path | Role | Behavior |
| --- | --- | --- | --- |
| GET | `/roles` | Root | Include Rider Support in the assignable role catalog. |
| GET | `/users?role=rider_support` | Root | Filter staff directory by role. |
| POST | `/users` | Root | Create a staff user with Rider Support access. |
| PUT | `/users/:userId/access` | Root | Update roles, grant or revoke Rider Support using the complete desired role and company lists. |
| GET | `/auth/me` | Authenticated account | Return existing access contract with `rider_support` when active. |
| GET | `/auth/customer-service-access` (proposed) | Root, Rider Support | Return `{ "allowed": true }`; otherwise 403. |

Existing `/auth/dispatch-access`, company endpoints, Users & Roles and Audit Log retain their role checks. Unauthenticated requests return 401; authenticated requests outside role scope return 403. A future scoped target lookup may return 404 to avoid revealing an employee's existence.

### Future Customer Service contracts

These routes are reserved proposals for subsequent modules. Each must recheck rider eligibility and apply its operation-specific permissions. No data endpoint is required for the navigation foundation alone.

| Method | Path | Function |
| --- | --- | --- |
| GET | `/customer-service/riders` | Search and paginate eligible riders |
| GET, PATCH | `/customer-service/riders/:riderId` | View and update rider profile |
| POST | `/customer-service/registrations` | Initiate staff-assisted OTP enrollment |
| POST | `/customer-service/riders/:riderId/phone-change` | Initiate verified phone change |
| POST | `/customer-service/riders/:riderId/restrictions` | Apply booking restriction |
| POST | `/customer-service/riders/:riderId/restrictions/:restrictionId/lift` | Resolve restriction |
| GET | `/customer-service/riders/:riderId/wallet` | Wallet and eligible transaction history |
| GET | `/customer-service/bookings` | Personally paid booking directory |
| POST | `/customer-service/bookings/:bookingId/cancel` | Cancel and credit following approved rules |
| GET | `/customer-service/ride-history` | Personal ride history |
| GET | `/customer-service/support-requests` | Track eligible rider cases |
| POST | `/customer-service/support-requests/fare-disputes` | Submit dispute for dispatch review |

## 5. Flowcharts

### Staff provisioning and dashboard access

```mermaid
flowchart TD
    A[Root signs in] --> B[Administration: Users & Roles]
    B --> C[Create or edit staff account]
    C --> D[Select Rider Support role]
    D --> E[API validates root and role selection]
    E --> F[PostgreSQL saves grant and audit record]
    F --> G[Staff signs in with phone and OTP]
    G --> H{Active Customer Service permission?}
    H -- Yes --> I[Load authorized dashboard navigation]
    I --> J[Customer Service destinations]
    H -- No --> K[Other granted workspace or access denied]
    J --> L{Requested module available?}
    L -- Yes --> M[Open authorized page]
    L -- No --> N[Display pending module state]
```

### Future support operation eligibility

```mermaid
flowchart TD
    A[Support requests rider action] --> B{Current support grant?}
    B -- No --> C[403 Forbidden]
    B -- Yes --> D{Active company enrollment?}
    D -- Yes --> E[Target outside Customer Service scope]
    D -- No --> F{Action and record permitted?}
    F -- No --> G[Reject operation]
    F -- Yes --> H[Apply domain validation in transaction]
    H --> I[Save change and audit actor]
    I --> J[Return refreshed rider status]
```

## 6. UI sketch

Use the existing dashboard layout, Tailwind styles, forms, sidebar and role badges. Add a separate navigation scope in `dashboardNavigation.ts`, use distinct URLs and extend `accountAccess.ts` so support-only accounts can log in. The existing `/ride-history` is company history; Customer Service must use `/customer-service/ride-history`. The existing Control Room entry should be visible only to accounts with authorized dispatch or company access.

### A. Administration → Users & Roles → Edit access

```text
┌──────────────────────────────────────────────────────────┐
│ Edit access                                      [ × ]  │
│ Staff member: Hnin Hnin                                │
│ Phone: +95 ••• ••• 018                                 │
│                                                        │
│ Roles                                                  │
│ [ ] Root Administrator                                 │
│ [ ] Dispatcher                                         │
│ [ ] Company HR                                         │
│ [✓] Rider Support                                      │
│     Manage regular riders and customer service.         │
│                                                        │
│                                  [Cancel] [Save access]│
└──────────────────────────────────────────────────────────┘
```

### B. Rider Support dashboard (foundation)

```text
┌───────────────────────┬─────────────────────────────────────────────┐
│ EV Ferry              │ Overview                    Hnin Hnin  ▾  │
│                       │ Rider Support                               │
│ WORKSPACE             │                                             │
│ Overview              │ Customer Service                            │
│                       │ ┌──────────────┐ ┌───────────────────────┐  │
│ CUSTOMER SERVICE      │ │ Riders       │ │ Bookings              │  │
│ > Riders              │ │ Coming later │ │ Coming later          │  │
│   Bookings            │ └──────────────┘ └───────────────────────┘  │
│   Ride History        │ ┌──────────────┐ ┌───────────────────────┐  │
│   Support Requests    │ │ Ride History │ │ Support Requests      │  │
│                       │ │ Coming later │ │ Coming later          │  │
│ Sign out              │ └──────────────┘ └───────────────────────┘  │
└───────────────────────┴─────────────────────────────────────────────┘
```

The top-level workspace uses existing dashboard components. Root sees Customer Service alongside other permitted groups. A support-only user sees Overview and Customer Service; navigation has these paths:

| Label | Dashboard path |
| --- | --- |
| Riders | `#/customer-service/riders` |
| Bookings | `#/customer-service/bookings` |
| Ride History | `#/customer-service/ride-history` |
| Support Requests | `#/customer-service/support-requests` |

### C. Future Rider directory sketch (next module)

```text
Customer Service / Riders                       [+ Register rider]
Search name or phone [...]            Booking access [All v]

Name            Phone             Booking access    Actions
------------------------------------------------------------
May Thiri       +95 ••• 457       Allowed           [View]
Ko Min          +95 ••• 182       Restricted        [View]
Su Mon          +95 ••• 704       Allowed           [View]

Rider detail tabs: Profile | Bookings | Rides | Wallet | Support
```

## 7. Implementation order and verification (when approved)

1. Extend the PostgreSQL role enum, validation and grant routines; verify database authorization, audit and session invalidation.
2. Extend the API role types, validation, role catalog, OpenAPI and Customer Service access endpoint.
3. Extend dashboard role forms, badge formatters, account session loading, Customer Service routes and navigation.
4. Run the database, API and UI tests before progressing to regular rider management.

| Verification | Expected result |
| --- | --- |
| Root creates, assigns, and revokes Rider Support | Active grant reflects desired access; history remains and audit captures changes. |
| Staff signs in with only Rider Support | Dashboard opens with Customer Service. |
| Support attempts direct dispatch, company, user or audit routes | Access is denied at the API and protected database operations. |
| HR or dispatcher attempts Customer Service URL/API | Access is denied without an additional authorized role. |
| Root and existing authorized roles sign in | Their approved features continue working. |
| Staff grant revoked while logged in | Existing session invalidates; Customer Service access is removed. |
| Pending modules | Show clear unavailable state without exposing records or active actions. |
| Future rider scope tests | Regular and ended-enrollment riders visible; effective active/pending enrollments excluded; company-covered history excluded after enrollment ends. |
| Future restriction tests | Temporary/indefinite restrictions block new bookings; sign-in and wallet remain accessible; HR cannot enroll until restriction is resolved. |

The implemented role foundation is available independently of the future Rider Management, Booking, Wallet and Support Requests workflows.
