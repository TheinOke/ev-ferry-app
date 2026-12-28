# Regular Riders Management

**Status:** Implemented across PostgreSQL migrations 026–031, the API and Admin Dashboard. This document covers rider identity, registration, profiles, and booking restrictions within Customer Service → Riders.

The registration and phone-change flows use the existing development OTP preview. Public self-registration returns its preview OTP; staff-assisted verification delivers the code through the isolated API server preview channel, while the staff dashboard displays only the verification request ID and status. Live SMS delivery and the Android screens remain dependent on the mobile authentication integration.

## 1. Features and business rules

| Feature | Behavior |
| --- | --- |
| Rider directory | Search by name or phone; paginate and filter by booking access, phone verification and registration date. Show only riders within Customer Service scope. |
| Rider details | Display rider ID, name, phone, verification, registration date, booking access and restriction history. |
| Staff-assisted registration | Rider Support enters name and phone and initiates an OTP challenge. The rider verifies their phone through the rider app. The profile becomes active after successful verification. |
| Self-registration | Android riders can enter their name and phone, verify an OTP, and sign in. Use the same registration service as assisted registration. |
| Edit rider profile | Update display name with validation and audit. Preserve the existing rider and account IDs. |
| Change phone | Verify the new number with a purpose-specific OTP. Apply the change atomically, retain identity and history, revoke existing sessions and sign-in challenges, and record the change. |
| Restrict booking access | Require a reason and choose a temporary expiry date/time or indefinite duration. The restriction is effective immediately. |
| Lift restriction | Require a resolution reason and retain the original restriction and actor. Expired restrictions become inactive automatically. |
| Company transition | A rider with an effective active company enrollment leaves the Customer Service directory; an ended enrollment restores access. HR enrollment must be rejected while the rider has an unresolved active restriction. |
| Audit and history | Record assisted registration, profile edits, verified phone changes, restrictions and lifts; preserve historical records. |

### Authorization and scope

Root and Rider Support can enter the Customer Service workspace. The regular rider directory is limited to riders without an active company enrollment, including effective pending phone-based HR enrollment. Rider Support cannot access active company riders through a direct URL, search, API call or stale cached record. A rider enrolled with a company is excluded even if they also book personally paid trips. Historical company-sponsored bookings and rides remain company records after enrollment ends.

Root retains access to Users & Roles and Audit Log. HR manages its own enrollment roster. Dispatch handles operational review and disputes. A Rider Support user holding additional staff roles must still satisfy the permissions of the workspace and operation being used.

### Restriction semantics

| Rider operation | With an effective booking restriction |
| --- | --- |
| OTP sign-in, profile and wallet access | Allowed |
| View existing bookings and ride history | Allowed |
| Board using an existing confirmed booking | Allowed |
| Accept an offer replacing an existing booking | Allowed, under the replacement rules |
| Finish checkout for a still-valid hold created before restriction | Proposed to allow until the original five-minute hold expires |
| Start a new booking | Blocked |
| Reacquire an expired hold after restriction began | Blocked; a late KPay top-up still credits the wallet |
| Receive automatic credits and dispute an extra fare | Allowed under the relevant workflows |
| Enroll in a company | Blocked until Rider Support lifts the restriction or it expires |

An account booking restriction is independent of `accounts.disabled_at`, the existing root-controlled authentication status. Restriction expiry uses the database clock. A company transition does not remove restrictions from history. Proposed handling for an existing future company enrollment is to accept only a temporary restriction ending by the enrollment's start in Asia/Yangon time. If a later enrollment is submitted while a restriction is active, require resolution first. Revalidate when an enrollment becomes active or is claimed; these rules prevent an indefinite restriction conflicting with a scheduled HR transfer.

Booking cancellation, wallet transaction viewing and dispute submission will use the approved later Customer Service modules. In the rider detail UI, show those tabs as pending until available.

## 2. Data models

### Existing PostgreSQL records

| Table | Relevant fields | Purpose |
| --- | --- | --- |
| `accounts` | `id`, `display_name`, `phone`, `phone_verified_at`, `session_version`, `disabled_at`, `created_at`, `retired_at` | Common login identity and account lifecycle. Phone is normalized E.164 and unique among non-retired accounts. |
| `riders` | `id`, `account_id`, `created_at`, `retired_at` | Unique passenger profile per account. Reuse for regular and company trips. |
| `account_roles` | `account_id`, `role`, `granted_at`, `revoked_at` | Staff access. The passenger role is derived from the rider profile. |
| `company_ferry_memberships` | `id`, `company_id`, `rider_id`, `registered_phone`, `linked_at`, `effective`, `cancelled_at` | Identifies active, pending and ended enrollment. |
| `companies` | `id`, `retired_at` | Company lifecycle and eligibility. |
| `sign_in_challenges` | `phone`, `account_id`, `code_digest`, `expires_at`, `attempts`, `consumed_at` | Existing OTP sign-in challenge. |
| `admin_audit_events` | `id`, `actor_account_id`, `resource`, `operation`, `record_id`, `occurred_at` | Existing administrative audit history. |
| `rider_wallets`, `bookings`, `rides` | Rider FK and original transaction identifiers | Established financial and trip history associated with the same rider identity. |

Regular rider is an eligibility classification, derived from the absence of active company enrollment. Avoid an extra regular-rider role, duplicated account or separate rider type column. Reuse existing account/rider soft-retirement rules. Root-only global account disablement and retirement remain distinct management operations.

### New table `rider_restrictions`

| Field | Type | Rules and meaning |
| --- | --- | --- |
| `id` | UUID PK | Restriction identifier |
| `rider_id` | UUID FK → riders | Restricted rider |
| `reason` | TEXT | Required reason |
| `starts_at` | TIMESTAMPTZ | Database-generated start |
| `expires_at` | TIMESTAMPTZ nullable | Temporary end; null means indefinite |
| `created_by_account_id` | UUID FK → accounts | Authorized staff actor |
| `lifted_at` | TIMESTAMPTZ nullable | Manual resolution time |
| `lifted_by_account_id` | UUID FK → accounts nullable | Actor who lifted |
| `lift_reason` | TEXT nullable | Required on manual lift |

Proposed constraints: nonblank reason; expiry strictly after start; lift time at or after start; lift timestamp, actor and reason populated together; no overlapping effective restriction periods per rider. Keep rows for history and use a timestamp-derived status (`active`, `expired`, `lifted`). A lifted row retains its original expiry. No scheduled activation in this module.

### New table `rider_identity_challenges`

Store registration and phone-change workflows independently from sign-in challenges, whose existing FK requires an account to exist before OTP issuance. This design permits verifying a previously unknown number without creating an unverified rider account.

| Field | Type | Rules and meaning |
| --- | --- | --- |
| `id` | UUID PK | Opaque challenge ID |
| `purpose` | ENUM | `register_rider` or `change_rider_phone` |
| `phone` | `phone_e164` | Number being verified |
| `display_name` | TEXT nullable | Registration draft name; required for registration |
| `rider_id` | UUID FK nullable | Required for phone change |
| `expected_account_phone` | `phone_e164` nullable | Current number when change was requested; for stale-operation detection |
| `expected_session_version` | INTEGER nullable | Target account version for phone changes |
| `requested_by_account_id` | UUID FK nullable | Staff initiator, if assisted |
| `code_digest` | BYTEA | Keyed digest, stored only in private database access |
| `attempts` | SMALLINT | Failed and successful verification attempts; limit five |
| `created_at`, `expires_at` | TIMESTAMPTZ | Proposed five-minute OTP validity |
| `consumed_at`, `revoked_at` | TIMESTAMPTZ nullable | Single-use or superseded challenge |
| `result_rider_id` | UUID FK nullable | Verified result for history; avoid replaying identity changes |

One challenge is usable per purpose and destination at a time. Issue and reissue under a phone-key lock; a replacement invalidates the previous challenge. Enforce attempt limits, resend throttling and per-number/client rate limiting. The mobile app receives an opaque challenge ID, purpose and expiry; the OTP goes to the number via the configured SMS provider. The current OTP implementation is a development preview. Reuse its cryptographic and validation patterns with purpose/challenge-bound digests, and maintain preview behavior only in isolated development/testing. Staff-facing responses never expose the code or digest.

### Proposed rider identity change history

`rider_identity_events` records `id`, `rider_id`, `event_type` (`registered`, `profile_updated`, `phone_changed`), nullable `initiated_by_account_id`, `subject_account_id`, nullable `challenge_id`, `occurred_at` and a minimal safe change summary. This provides attribution for self-service registration and mobile OTP completion even when the standard administrative audit trigger has no authenticated staff actor. Phone history should be masked in general UI; access to full historical identifiers is restricted to authorized root investigations if operationally needed. Do not record OTPs or digests in history. Administrative events are also written through the existing audit mechanism where an authenticated initiating actor is established. Append-only history and restrictions are retained according to the project's retention policy.

```mermaid
erDiagram
    ACCOUNTS ||--o| RIDERS : has
    ACCOUNTS ||--o{ ACCOUNT_ROLES : granted
    RIDERS ||--o{ RIDER_RESTRICTIONS : subject
    ACCOUNTS ||--o{ RIDER_RESTRICTIONS : creates
    ACCOUNTS o|--o{ RIDER_RESTRICTIONS : lifts
    ACCOUNTS o|--o{ RIDER_IDENTITY_CHALLENGES : initiates
    RIDERS o|--o{ RIDER_IDENTITY_CHALLENGES : changes
    RIDERS ||--o{ RIDER_IDENTITY_EVENTS : history
    RIDER_IDENTITY_CHALLENGES o|--o{ RIDER_IDENTITY_EVENTS : verifies
    RIDERS o|--o{ COMPANY_FERRY_MEMBERSHIPS : enrolls
    RIDERS ||--o| RIDER_WALLETS : owns
    RIDERS ||--o{ BOOKINGS : requests
    RIDERS ||--o{ RIDES : takes
```

### Indexes and constraints

| Index | Purpose |
| --- | --- |
| Existing `accounts_live_phone` | Unique active account phone and exact search |
| Existing unique rider `account_id` | Reuse profile during concurrent registration |
| Existing membership exclusion and pending-phone indexes | Per-rider and pending-phone eligibility |
| `rider_restrictions(rider_id, starts_at DESC, id)` | Restriction history and latest state |
| GiST exclusion on rider and effective restriction range | Prevent concurrent overlapping restrictions |
| `rider_identity_challenges(phone, purpose, created_at DESC)` | OTP challenge lookup and rate limits |
| `rider_identity_challenges(rider_id, created_at DESC)` | Phone-change workflow history |
| `rider_identity_events(rider_id, occurred_at DESC, id DESC)` | Stable identity history pagination |

Use the existing `btree_gist` extension. For the exclusion constraint, an effective interval is `tstzrange(starts_at, LEAST(expires_at, lifted_at), '[)')`; a null end represents an open interval. Existing live-phone and membership indexes support exact lookup. Benchmark normalized name and partial phone search with `EXPLAIN (ANALYZE, BUFFERS)`; add a name/phone text search index only if the actual directory scale requires one.

## 3. Database queries and operations

The following SQL examples document the implemented behavior. Restricted functions are exposed through the existing actor-transaction repository convention, using trusted actor context, schema-qualified objects and fixed search paths. New tables have row-level security and runtime callers use purpose-specific functions.

### 3.1 Directory and booking state

```sql
SELECT r.id AS rider_id, a.display_name, a.phone,
       a.phone_verified_at IS NOT NULL AS phone_verified,
       r.created_at AS registered_at,
       CASE WHEN a.disabled_at IS NOT NULL THEN 'inactive'
            WHEN block.id IS NOT NULL THEN 'restricted'
            ELSE 'allowed' END AS booking_access,
       block.id AS restriction_id, block.expires_at
FROM ev_ferry.riders r
JOIN ev_ferry.accounts a ON a.id = r.account_id
LEFT JOIN LATERAL (
    SELECT rr.id, rr.expires_at
    FROM ev_ferry.rider_restrictions rr
    WHERE rr.rider_id = r.id AND rr.starts_at <= statement_timestamp()
      AND rr.lifted_at IS NULL
      AND (rr.expires_at IS NULL OR rr.expires_at > statement_timestamp())
    LIMIT 1
) block ON true
WHERE (ev_ferry.has_role('root_admin') OR ev_ferry.has_role('rider_support'))
  AND r.retired_at IS NULL AND a.retired_at IS NULL
  AND NOT EXISTS (
      SELECT 1 FROM ev_ferry.company_ferry_memberships m
      JOIN ev_ferry.companies c ON c.id = m.company_id
      WHERE m.cancelled_at IS NULL AND c.retired_at IS NULL
        AND m.effective @> ev_ferry.local_service_date()
        AND (m.rider_id = r.id OR
             (m.rider_id IS NULL AND m.registered_phone = a.phone))
  )
  AND ($1::text = '' OR strpos(lower(a.display_name), lower($1)) > 0
       OR strpos(a.phone::text, $1) > 0)
ORDER BY lower(a.display_name), r.id
LIMIT $2 OFFSET $3;
```

Wrap the scope in a narrowly granted owner-visible function such as `customer_service_rider_records()`, as the current company RLS filters can otherwise hide a membership. The same scope check must precede all detail and mutation operations. Apply explicit status filters to the shared query before pagination and use the same predicates for count. Show phone numbers only to the authorized directory audience.

### 3.2 Review restriction history

```sql
SELECT id, reason, starts_at, expires_at, created_by_account_id,
       lifted_at, lifted_by_account_id, lift_reason,
       CASE WHEN lifted_at IS NOT NULL THEN 'lifted'
            WHEN expires_at <= statement_timestamp() THEN 'expired'
            ELSE 'active' END AS status
FROM ev_ferry.rider_restrictions
WHERE rider_id = $1::uuid
ORDER BY starts_at DESC, id DESC;
```

This is an internal query after role and scope verification. The same query must refuse an out-of-scope rider even if the ID is valid.

### 3.3 Apply and lift a restriction

Proposed transaction routines `restrict_regular_rider(rider, expires_at, reason)` and `lift_regular_rider_restriction(rider, restriction, reason)`:

1. Authenticate root or Rider Support; take the common identity lock and recheck live eligibility including company enrollment.
2. Validate rider/account status, reason and expiry; ensure any future enrollment is compatible with the requested restriction.
3. Check for an existing effective restriction. If already active, return conflict and its current state; if expired, allow a new record.
4. Insert with database actor/start or atomically update lift fields on the effective record. Use the overlap constraint as a final defense. Append audit event in the same transaction.
5. Return the effective state and history. Repeat lift requests against an already lifted/expired record return a clear conflict or idempotent current state without another audit transition.

```sql
-- Internal INSERT, only after the authorization and locking checks.
INSERT INTO ev_ferry.rider_restrictions
    (rider_id, reason, starts_at, expires_at, created_by_account_id)
VALUES ($1, btrim($2), clock_timestamp(), $3, ev_ferry.actor_id())
RETURNING id;

-- Internal lift, with a locked and scope-verified rider.
UPDATE ev_ferry.rider_restrictions
SET lifted_at = clock_timestamp(), lifted_by_account_id = ev_ferry.actor_id(),
    lift_reason = btrim($3)
WHERE id = $2 AND rider_id = $1 AND lifted_at IS NULL
  AND (expires_at IS NULL OR expires_at > clock_timestamp())
RETURNING id;
```

### 3.4 Enforce booking restrictions at the database boundary

Existing migration 021 `require_active_rider` and boarding trigger enforce global account activity. Add a separate routine `require_rider_booking_access` for new bookings. Avoid calling it on existing confirmed boarding, ordinary checkout settlement for valid pre-existing holds, or accepted replacement offers. In addition to API checks, enforce in `request_booking` and database paths that create a new booking or reacquire an expired hold, including `settle_wallet_booking` (migration 006). For a restricted rider with an expired hold and late payment, persist top-up normally and leave the money in their wallet, without reacquiring capacity or collecting the fare. Reuse the existing wallet and departure locks and avoid changing booking status or balances through direct support writes.

```sql
SELECT EXISTS (
    SELECT 1 FROM ev_ferry.rider_restrictions rr
    WHERE rr.rider_id = $1 AND rr.starts_at <= clock_timestamp()
      AND rr.lifted_at IS NULL
      AND (rr.expires_at IS NULL OR rr.expires_at > clock_timestamp())
) AS booking_restricted;
```

Use the existing transaction lock order for booking and payment paths, coordinating with the rider/account identity lock. A trigger may guard new booking INSERT as a secondary defense; status transitions need their own distinction between new capacity and existing reservations. Test concurrency for restriction versus new reservation, late payment and HR enrollment to ensure only permissible outcomes commit.

### 3.5 Registration and phone changes

- Check registration eligibility after normalized phone input and again at successful OTP verification. If an account exists, use that identity after verifying ownership; create a rider profile only if absent. If the rider already exists, return an appropriate existing-registration/sign-in outcome. Do not reset staff roles, wallet, enrollment, or trips.
- If a pending HR enrollment matches the verified phone, route the user to the approved company enrollment/claim process, with the same account and rider where already linked. A Rider Support registration initiation for such a phone is outside scope. Public responses should avoid revealing company membership or another person's account existence before verification. Disabled and retired account lifecycle rules from Users & Roles continue to apply.
- Issue a challenge without changing identity data. Within a single successful verification transaction, consume the challenge, look up or create account, set verified timestamp, link/create rider profile (unique account FK), and write identity history. After registration, prompt sign-in with the existing OTP flow; registration verification itself does not issue staff access tokens.
- Staff-assisted and self-registration share the OTP verification and account creation logic. Staff can see pending, expired or completed requests within their allowed scope. Failed or expired challenges leave no orphan rider profile. Resend invalidates the prior OTP.
- For phone changes, verify the destination number belongs to the holder and remains available. Recheck target scope, current phone, expected account version and initiating staff's current authority at completion. Apply existing `change_account_identity_phone` protections, including active-driver assignment constraints, then set `phone_verified_at` in the same transaction after successful OTP proof. Keep the same IDs and invalidate old sessions once. Do not link a pending company membership for someone else's phone or merge two existing accounts automatically.
- Proposed shared-staff-account handling: where a rider's identity also carries elevated staff access, direct privileged identity changes through Root Users & Roles with the same new-number verification requirement. Ordinary dual rider/driver accounts retain the existing active-driver protections.

The current `register_ferry_member` and `claim_ferry_membership` routines must enforce the restriction check when HR enrollment is created and linked. Guard pending memberships by phone, linked memberships by rider identity, and recheck on changes to effective dates. Use a consistent lock for normalized phone and account/rider identity across registration, phone change, restriction, enrollment and claim. For changes affecting two phone numbers, acquire phone locks in a stable order. Retain the existing driver/account lock ordering for account changes; choose and document the full cross-domain lock order before implementation, then test competing transactions. Do not rely on preflight checks or UI visibility alone.

## 4. Proposed API routes

Reuse the Express API and dashboard API proxy. Customer Service routes require verified Root/Rider Support access, then target scope authorization. Use existing error/body validation conventions. Return 401 for unavailable authentication, 403 for missing role, 404 for a scoped rider lookup outside the regular-rider workspace, 409 for conflicting state or phone already bound, 400 for invalid input, and 429 for OTP throttling. Public registration should use neutral responses before ownership verification.

| Method | Route | Caller | Purpose |
| --- | --- | --- | --- |
| GET | `/customer-service/riders` | Root, Rider Support | Directory; `search`, `bookingAccess`, `phoneVerified`, `registeredFrom`, `registeredTo`, `page`, `pageSize` |
| GET | `/customer-service/riders/:riderId` | Root, Rider Support | Profile and effective booking restriction |
| PATCH | `/customer-service/riders/:riderId` | Root, Rider Support | Edit display name |
| GET | `/customer-service/riders/:riderId/restrictions` | Root, Rider Support | Restriction history |
| POST | `/customer-service/riders/:riderId/restrictions` | Root, Rider Support | Apply restriction |
| POST | `/customer-service/riders/:riderId/restrictions/:restrictionId/lift` | Root, Rider Support | Lift current restriction |
| POST | `/customer-service/registrations` | Root, Rider Support | Start assisted registration |
| GET | `/customer-service/registrations` | Root, Rider Support | List permitted assisted requests and their status |
| GET | `/customer-service/identity-challenges/:challengeId` | Root, Rider Support | Refresh an authorized registration or phone-change request status |
| POST | `/customer-service/registrations/:challengeId/resend` | Root, Rider Support | Reissue OTP with throttling and scope recheck |
| POST | `/customer-service/riders/:riderId/phone-change` | Root, Rider Support | Start verified phone change |
| POST | `/customer-service/phone-changes/:challengeId/resend` | Root, Rider Support | Reissue a new-phone verification challenge |
| POST | `/auth/rider-registration` | Public rider app | Start self-registration OTP |
| POST | `/auth/rider-registration/:challengeId/resend` | Public rider app | Reissue registration OTP |
| POST | `/auth/rider-registration/:challengeId/verify` | Public rider app | Verify OTP, create/reuse rider identity |
| POST | `/auth/rider-phone-change/:challengeId/verify` | Rider app, possession of issued challenge and OTP | Complete authorized new-number verification |
| POST | `/auth/sign-in`, `/auth/verify-otp` | Rider/staff | Existing login routes |
| GET | `/rider/me` | Authenticated rider | Own profile and effective booking access for mobile |

### Example requests

```json
{
  "fullName": "May Thiri",
  "phone": "+959123456789"
}
```

OTP verification body `{"otp":"123456"}` is accepted only against the issued, unexpired challenge with attempt limits. The code shown is an illustrative value. A successful registration returns `riderId`, `status` and continuation instruction for ordinary sign-in.

```json
{
  "reason": "Repeated failure to follow booking policy",
  "expiresAt": "2027-01-07T17:00:00+06:30"
}
```

For an indefinite restriction, send `expiresAt: null`. Lift body contains a required `reason`. Phone-change initiation body contains `newPhone`. Directory response uses existing pagination style with `items`, `page`, `pageSize`, and `total`. Rider detail returns `id`, `accountId`, `fullName`, `phone`, `phoneVerified`, `registeredAt`, `accountStatus`, `bookingAccess` and nullable `activeRestriction` (id, reason, start, expiry). Public verify responses exclude unrelated staff roles, company data and private OTP metadata.

## 5. Flowcharts

### Rider registration

```mermaid
flowchart TD
    A[Android self-registration or staff assistance] --> B[Enter rider name and phone]
    B --> C[Validate number and scope]
    C --> D[Issue purpose-bound OTP]
    D --> E[Rider verifies OTP on Android]
    E --> F{Valid and unused?}
    F -- No --> G[Retry within limits or request new code]
    F -- Yes --> H[Lock identity and check current records]
    H --> I{Company enrollment?}
    I -- Yes --> J[Continue company enrollment workflow]
    I -- No --> K[Reuse verified account or create account]
    K --> L[Create or reuse single rider profile]
    L --> M[Save identity history and consume OTP]
    M --> N[Rider signs in]
    N --> O[Regular rider appears in Customer Service]
```

### Restriction and booking

```mermaid
flowchart TD
    A[Staff opens regular rider profile] --> B{Eligible rider and authorized actor?}
    B -- No --> C[Reject operation]
    B -- Yes --> D[Enter reason and duration]
    D --> E[Lock, validate enrollment and active restrictions]
    E --> F[Save restriction and audit]
    F --> G[Rider attempts new booking]
    G --> H{Effective restriction?}
    H -- Yes --> I[Booking blocked with reason or support guidance]
    H -- No --> J[Proceed to booking validation]
    F --> K[Expiry or authorized manual lift]
    K --> L[Booking access restored]
    F --> M[HR attempts enrollment]
    M --> H2{Restriction resolved?}
    H2 -- No --> N[Reject enrollment and route to Rider Support]
    H2 -- Yes --> O[Allow enrollment if otherwise valid]
```

## 6. UI sketch

Reuse the existing React/TypeScript dashboard shell, forms, status badges, Tailwind and pagination. Keep Customer Service → Riders (`#/customer-service/riders`) as the entry point. Use a detail route with rider UUID so authorized users can return from a profile. No external UI assets are required for these sketches.

### A. Regular Riders directory

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ Customer Service / Riders                              [+ Register rider]  │
│                                                                              │
│ Search name or phone [________________]  Access [All ▾]  Verified [All ▾]    │
│                                    [Search] [Clear]                          │
│                                                                              │
│ Rider            Phone          Verified   Booking access   Registered      │
│ ──────────────────────────────────────────────────────────────────────────── │
│ May Thiri        +959••••6789   Yes        ● Allowed        23 Dec 2026     │
│ Ko Min           +959••••4321   Yes        ● Restricted     19 Dec 2026     │
│ Su Mon           +959••••1122   Yes        ● Allowed        15 Dec 2026     │
│                                                               [View each]   │
│                                                                              │
│ 3 riders · Page 1 of 1                                      [Prev] [Next]  │
└──────────────────────────────────────────────────────────────────────────────┘
```

### B. Rider details and restriction history

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ ← Riders                                                                    │
│ Ko Min                                 ● Restricted     [Lift restriction] │
│ +959••••4321 · Verified                  [Edit name] [Change phone]         │
│                                                                              │
│ [Profile] [Restrictions] [Bookings · Later] [Rides · Later] [Wallet · Later] │
│                                                                              │
│ Booking restriction                                                         │
│ Reason: Repeated failure to follow booking policy                           │
│ Type: Temporary                                                             │
│ Starts: 27 Dec 2026, 10:00 AM    Expires: 7 Jan 2027, 5:00 PM                │
│ Applied by: Rider Support staff                                             │
│                                                                              │
│ Restriction history                                                         │
│ Date            Reason                Duration            Status            │
│ 27 Dec 2026     Booking policy        Until 7 Jan          Active            │
│ 01 Dec 2026     Booking policy        24 hours             Expired           │
└──────────────────────────────────────────────────────────────────────────────┘
```

### C. Apply restriction

```text
┌────────────────────────────────────────────────┐
│ Restrict booking access                    [×] │
│ Rider: Ko Min                                  │
│                                                │
│ Reason *                                      │
│ [___________________________________________] │
│                                                │
│ Duration *                                    │
│ (●) Temporary  ( ) Indefinite                  │
│ Expiry date [07 Jan 2027] Time [17:00]          │
│                                                │
│ New bookings will be blocked. Sign-in, wallet  │
│ access and confirmed bookings remain available.│
│                         [Cancel] [Restrict]   │
└────────────────────────────────────────────────┘
```

### D. Staff-assisted registration

```text
┌────────────────────────────────────────────────┐
│ Register rider                                 │
│ Name *    [May Thiri_______________________]   │
│ Phone *   [+959123456789___________________]   │
│                                                │
│                   [Cancel] [Send verification]│
│                                                │
│ Pending verification                           │
│ Rider must verify the code on their device.    │
│ Expires: 4:58                     [Resend OTP] │
│                                     [Close]   │
└────────────────────────────────────────────────┘
```

Provide loading, empty, validation, server-error, access-denied and expired challenge states. Status is derived from the server; refresh on mutation and page focus. Date/time entry and display use explicit Asia/Yangon local time, and the API uses timestamps with time zone. Disabling a button in the UI is supplementary to API and database enforcement.

## 7. Implementation and test plan

| Order | Work and acceptance |
| --- | --- |
| 1. Database | Add new tables, constraints, indexes, RLS and grants; implement scoped read/write functions and audits. Test clean migration and upgrade from 025, duplicate phones/accounts, expiry, manual lift, overlap and unauthorized access. |
| 2. Integration | Update new-booking and expired-hold recovery rules, and HR registration/claim guards. Test existing confirmed boarding, valid held checkout, top-up credit, restriction/enrollment races and future enrollment. |
| 3. API | Implement rider repository/service/controllers/routes, validators and OpenAPI. Test root/support grants, dispatcher/HR denial, ID-based scope, profile change and authenticated actor auditing. Test valid, expired, replayed, wrong-purpose and exhausted OTPs; phone conflict and session revocation. |
| 4. Admin UI | Replace Riders placeholder, build list, detail, create, edit, change phone, restrict and lift workflows; verify OTP status without exposing codes. Test route access, filter/pagination, dialogs and mutation refresh. |
| 5. Rider identity endpoints | Test self and assisted registration from an API client, verify existing company/mobile authentication still works, and preserve contracts for Android integration. Android UI implementation is a separate mobile workstream. |

Before completion, run the existing PostgreSQL regression suite and concurrent booking/wallet checks, new module SQL tests, HTTP integration tests against isolated Docker data, browser UI tests and both TypeScript builds. Test any historical enrolled rider, pending HR phone, company closure, restricted/expired rider and simultaneous role revocation. Verify database permissions through the runtime role as well as API role checks.

### Implemented design decisions

1. Permit completion of a pre-restriction booking hold only until its original expiry; prevent reacquisition when expired.
2. Allow temporary restrictions before a scheduled future enrollment only if they expire by that enrollment's start, preventing conflicting indefinite restrictions.
3. Use an independent purpose-bound registration/phone-change OTP challenge and require ordinary sign-in after registration. Retain full identity and history across a verified phone change.

