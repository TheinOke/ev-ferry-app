# Ferry Assignments

**Status:** Implemented in PostgreSQL migrations 037–040, the Express API and React dashboard. This module covers HR assignment of enrolled company riders to morning and evening service windows, pickup/drop-off stops, effective periods and assignment lifecycle.

The assignment directory includes compatible published pickups and repeating timetable previews. Planned pickups are labelled as unpublished. The rider-facing assignment API and boarding database safeguards are available; the Android commute screens are scheduled for the mobile implementation phase.

## 1. Features and business rules

Use the existing Company → Assignments destination (`#/assignments`). Root and Company HR manage ferry assignments using the company roster, dispatch-defined lines, service windows, route versions and stops. The company remains the owner of the rider's enrollment; the assignment determines where and in which commute window that employee is eligible to board.

| Feature | Behavior |
| --- | --- |
| Company selection | Root selects a company; HR selects only an assigned active company. Retired companies are root-readable history. |
| Assignment directory | List company employees for a selected Yangon service date, with morning and evening assignments side by side. Search employee name/phone and filter by line, assignment state and onboarding status. |
| Create morning assignment | Select enrolled employee, morning line/service window, ordered pickup and drop-off, start date and optional last eligible service day. |
| Create evening assignment | Select evening line/service window independently; pickup and drop-off may differ from the morning journey. |
| Route and stop selection | Show available commute windows, active route versions, ordered stops, and compatible pickup/drop-off combinations. Display the configured window times and matching timetable/departure information when available. |
| Schedule changes | HR may schedule a replacement assignment beginning on an effective service date. Retain prior assignment history and ride references. |
| End assignment | Remove future eligibility on a chosen first ineligible service date while keeping previously eligible service dates and completed rides. Cancel unused future assignments. |
| Enrollment integration | Assignment effective range must fit the company's enrollment range. Ended/cancelled enrollment ceases eligibility; the existing roster lifecycle trims/cancels dependent future assignments. |
| Onboarding | HR may prepare assignments for pending-verification or upcoming enrollments. Boarding becomes possible only after verified identity linkage and effective enrollment/assignment dates. |
| Service compatibility | Warn when a new route version, detour or unavailable departure cannot serve the assigned stop pair. Show compatible alternatives rather than silently changing the employee's assignment. |
| History and audit | Track assignment creation, replacement, effective end and cancellation, including actor, time and reason. Reuse administrative audit logging. |

### Approved commute behavior

- Each enrollment can have one effective morning assignment and one effective evening assignment for a service date. They can be independently assigned, changed or ended. An employee can have only a morning or only an evening assignment if their company needs that arrangement.
- HR selects a line and a service window. The assignment follows the window and physical pickup/drop-off stops across all compatible departures scheduled by dispatch. Vehicle and driver substitutions do not change rider eligibility.
- Multiple buses can depart within the same window, and employees from different companies can share a departure. A ferry employee can board an eligible departure without making a booking or paying individually, using the rider's verified QR identity during commute service.
- Ferry capacity is reserved by dispatch. Riders board in arrival order and can take the next compatible departure in their window when a ferry pool is full. HR assignment counts are planning information and do not reserve individual seats. Do not reject an assignment merely because the number of assigned employees is larger than one bus's seating capacity. Paid regular bookings and their guaranteed limited seat pool retain their approved behavior.
- Off-peak approval and off-peak booking are handled by the next Off-Peak Approvals and later Booking modules. An employee's assignment never grants free bookings by itself. Company billing continues under the fixed fee agreement.

### Permissions

| Capability | Root | Company HR | Dispatcher | Rider Support | Rider |
| --- | --- | --- | --- | --- | --- |
| View company assignments/history | All companies | Assigned companies | Operationally required assignment data | — | Own eligible assignments |
| Create/replace/end/cancel assignments | Active companies | Assigned active companies | — | — | — |
| Select commute windows and stops | Yes | Assigned company workspace | Manages source schedules and stops | — | — |
| Set bus capacity, weekly schedules or departure assignments | Yes | Read-only eligible service information | Yes | — | — |
| Approve off-peak use | Separate approval workflow | Separate approval workflow | — | — | — |
| Review system audit logs | Yes | — | — | — | — |

HR sees its company's employee names, applicable signup and assignment history. No private paid trips, wallets or other companies' rider lists are exposed through assignment queries. Dispatch retains access to operational data through its authorized scheduling and boarding features. Root can view retired-company assignment history; only active companies can mutate assignments.

### Effective date, route compatibility and assignment states

Assignment dates use the established PostgreSQL `daterange` model, inclusive start and exclusive upper bound; the UI shows an inclusive last eligible service day. An assignment effective 1–31 January is `[2027-01-01,2027-02-01)`. Null last day represents open-ended assignment subject to the membership end date. When enrollment has a finite end, default the assignment to that last eligible day and prevent dates extending beyond it. Use departure `service_date` for boarding, including overnight departures; use `local_service_date()` for current display and validation.

| State | Meaning |
| --- | --- |
| Unassigned | Selected employee has no effective assignment for this commute kind on the selected date. |
| Upcoming | Valid noncancelled assignment starts after today's service date. |
| Active | Assignment and enrollment are effective today and noncancelled. |
| Ended | Assignment's upper date bound is on or before today, or enrollment ended. |
| Cancelled | `cancelled_at` is set. |
| Pending boarding eligibility | Assignment exists but enrollment is unlinked or linked rider identity is unavailable. Display separately from date state. |
| Service review required | No currently active route version has the stop pair in the required order, or the configured line/window is unavailable. Display separately from date state. |

Existing `assign_ferry` validates an ordered stop pair on at least one active route pattern of the selected window. Preserve that rule while making compatibility visible. An assignment stores physical stop IDs and window identity. The HR form can display the version used to select stops and the other compatible active versions, but the version is not part of assignment eligibility. If a route loops through a physical stop more than once, only stop occurrences with a later valid drop-off occurrence qualify for boarding. Display repeated occurrences in route previews and use the actual departure stop ordering to determine eligible boarding. The current model uses physical stop pairs, so it does not support selecting a specific occurrence as a standing assignment.

Route version timing changes are controlled by dispatch. Current service windows carry the latest configuration; each route pattern has immutable `window_starts_at`/`window_ends_at` snapshots since migration 020. A published departure uses its actual route version, date and ordered departure stops, including detours and skipped stops. HR may see that some departures are incompatible with the assignment even if another active route version supports it. Warn when no current weekly timetable or published departure matches; assignment preparation may still proceed on an active compatible route. Actual Company Runs and mobile departure/boarding screens follow in their dedicated modules.

### Replacement and ending policy (proposed)

1. A new assignment starts today or later, within its current/upcoming company enrollment. Pending linked-company registration is allowed for planning; disabled or retired linked identities require resolution before new assignment creation.
2. For an existing morning/evening assignment, HR selects a replacement effective date and new service window/stop pair. In one transaction, end the old assignment at the first replacement service date (or cancel an unused future record if its effective range would be empty), then create a new assignment using the replacement range. Preserve the old assignment ID and original ride references. If later scheduled assignment periods overlap the requested range, return a conflict and show the affected periods for HR to resolve.
3. Show **End assignment** for an effective or scheduled assignment and **Cancel unused assignment** where applicable. End date is expressed as the last eligible day or immediate end. Keep the historical range and `cancelled_at` semantics established by the roster lifecycle. Existing `cancel_ferry_assignment()` currently sets cancellation time directly; extend its lifecycle guard to avoid bypassing historical service rules.
4. Already boarded riders may complete their existing ride and exit scan. If same-day service has already been used, normal changes should take effect on a later service date; exclude already used periods from retroactive editing. For an unused same-day assignment, immediate replacement/cancellation is permitted. A date-level assignment cannot represent a mid-day split within the same service date; HR must select a later effective date when today's assignment is already used.
5. A scheduled future or active-but-unused assignment can be changed without creating a conflicting period; prefer ID-preserving date truncation and a new replacement record, so history remains explicit. Repeating the same successful create/replace request should return the existing matching result or a clear conflict, never duplicate an effective commute assignment.

## 2. Data models

### Existing PostgreSQL records

| Table | Relevant fields | Purpose |
| --- | --- | --- |
| `companies` | `id`, `name`, `retired_at` | Employer and lifecycle. |
| `company_hr_memberships` | `company_id`, `account_id`, `revoked_at` | Company-scoped HR permissions. |
| `company_ferry_memberships` | `id`, `company_id`, `rider_id`, `registered_phone`, `employee_name`, `effective`, `linked_at`, `cancelled_at` | Company enrollment and effective dates. |
| `accounts`, `riders` | Shared verified rider ID and account status | A rider keeps the same identity across companies and regular service. |
| `lines` | `id`, `code`, `name`, `retired_at` | Bus line. |
| `service_windows` | `id`, `line_id`, `kind`, `starts_at`, `ends_at`, `retired_at` | Morning, evening or off-peak service configuration. |
| `route_patterns` | `id`, `service_window_id`, `version`, `name`, `window_starts_at`, `window_ends_at`, `retired_at` | Versioned routes and schedule-window snapshots. |
| `route_stops` | `route_pattern_id`, `stop_id`, `position` | Ordered physical stops. |
| `stops` | `id`, `name`, `latitude`, `longitude`, `retired_at` | Shared physical stops for lines and windows. |
| `weekly_departures`, `weekly_stop_times` | Route version, weekdays and scheduled offsets | Repeating planned departures. |
| `departures`, `departure_stops` | `service_date`, route version, actual stop order and scheduled/actual stop times | Dated run eligibility and detours. |
| `departure_assignments`, `departure_seat_allocations` | Run bus/driver and `pool`, `seat_limit` | Actual departure resources and ferry/regular seat pools. |
| `rides` | `ferry_assignment_id`, `sponsoring_membership_id`, rider and departure IDs, boarding/exit | Immutable link to the actual commute. |
| `company_membership_events`, `admin_audit_events` | Company enrollment and administrative changes | Existing audit and lifecycle history. |

### Existing `ferry_assignments` table

| Field | PostgreSQL type | Meaning |
| --- | --- | --- |
| `id` | UUID PK | Unique assignment record. |
| `membership_id` | UUID FK → `company_ferry_memberships` | Employee's specific company enrollment. |
| `service_window_id` | UUID FK → `service_windows` via composite FK | Selected line and commute window. |
| `kind` | `service_kind` | `morning` or `evening`; must match service window kind. |
| `pickup_stop_id` | UUID FK → `stops` | Selected physical pickup stop. |
| `dropoff_stop_id` | UUID FK → `stops` | Selected physical drop-off stop. |
| `effective` | DATERANGE | Inclusive start, exclusive end. |
| `cancelled_at` | TIMESTAMPTZ nullable | Withdrawal of unused assignment or lifecycle cancellation. |

Existing constraints include nonempty effective period, distinct pickup/drop-off stops, composite `(service_window_id, kind)` FK, unique `(id, membership_id)` for ride sponsorship integrity, and partial GiST exclusion preventing overlapping effective assignments of the same kind per membership. Keep these constraints. The current `guard_roster_assignment_range` trigger ensures noncancelled assignment ranges are contained by the membership. The module will strengthen write authorization, route validation and lifecycle transitions while preserving these existing data models.

No separate `line_id`, `bus_id`, `driver_id`, `departure_id` or rider ID is needed on `ferry_assignments`: these are resolved from the selected service window, employee enrollment and dated departure. This allows a dispatch replacement bus, multiple departures and common service for several companies.

### Proposed assignment history extensions

Add nullable legacy-compatible `created_at` and `created_by_account_id` to `ferry_assignments` and populate them on new records. Existing rows retain unknown timestamps/actors where evidence is unavailable. Add a small append-only `ferry_assignment_events` table to preserve action-specific history.

| Field | Type | Purpose |
| --- | --- | --- |
| `id` | UUID PK | Immutable event. |
| `assignment_id` | UUID FK → `ferry_assignments` | Assignment affected. |
| `related_assignment_id` | UUID FK nullable | New/old assignment when replacing, constrained to the same membership and commute kind. |
| `actor_account_id` | UUID FK → `accounts`, nullable for genuine system actions | Authorized HR/root initiator or enrollment lifecycle actor. |
| `event_type` | Constrained TEXT | `created`, `replaced`, `ended`, `cancelled`, `enrollment_adjusted`. |
| `occurred_at` | TIMESTAMPTZ | Database time. |
| `reason` | TEXT nullable | Required for replacement, end and cancellation. |
| `previous_effective`, `new_effective` | DATERANGE nullable | Effective-date transition. |
| `change_summary` | JSONB nullable | Selected window and stop identifiers, safe display labels and recorded window time snapshot at action time. |

Integrate with the existing audit trigger rather than exposing event-table writes to HR. `ferry_assignment_events` has RLS enabled, scoped read routines and append-only history protections. Record automatically shortened/cancelled assignments during company enrollment termination with the responsible actor and action context. Preserve `rides.ferry_assignment_id` even when assignment service has ended. Historical route/stop labels and times on assignment events describe the configuration at that action; historical actual travel times come from the departure and ride records.

### ERD

```mermaid
erDiagram
    COMPANIES ||--o{ COMPANY_HR_MEMBERSHIPS : grants
    ACCOUNTS ||--o{ COMPANY_HR_MEMBERSHIPS : receives
    COMPANIES ||--o{ COMPANY_FERRY_MEMBERSHIPS : enrolls
    RIDERS o|--o{ COMPANY_FERRY_MEMBERSHIPS : links
    COMPANY_FERRY_MEMBERSHIPS ||--o{ FERRY_ASSIGNMENTS : assigns
    LINES ||--o{ SERVICE_WINDOWS : configures
    SERVICE_WINDOWS ||--o{ FERRY_ASSIGNMENTS : selected
    SERVICE_WINDOWS ||--o{ ROUTE_PATTERNS : versions
    ROUTE_PATTERNS ||--o{ ROUTE_STOPS : orders
    STOPS ||--o{ ROUTE_STOPS : physical_stop
    STOPS ||--o{ FERRY_ASSIGNMENTS : pickup
    STOPS ||--o{ FERRY_ASSIGNMENTS : dropoff
    ROUTE_PATTERNS ||--o{ DEPARTURES : schedules
    DEPARTURES ||--o{ DEPARTURE_STOPS : contains
    DEPARTURES ||--o{ DEPARTURE_SEAT_ALLOCATIONS : capacity
    FERRY_ASSIGNMENTS ||--o{ FERRY_ASSIGNMENT_EVENTS : records
    FERRY_ASSIGNMENTS o|--o{ RIDES : authorizes
    DEPARTURES ||--o{ RIDES : carries
```

### Indexes and database access

| Index/constraint | Purpose |
| --- | --- |
| Existing GiST exclusion on `(membership_id, kind, effective)` where not cancelled | Enforce one effective morning/evening assignment. |
| Existing `ferry_assignments_window` partial index | Current assignment lookups by service window. |
| Existing `ferry_membership_roster`, `service_windows_line` | HR company and line selection. |
| Existing route stop and departure stop position/lookup indexes | Ordered pair selection and run compatibility checks. |
| Proposed `(membership_id, kind, lower(effective) DESC, id)` | Assignment history, upcoming changes and stable pagination. |
| Proposed `(assignment_id, occurred_at DESC, id DESC)` on events | Assignment change history. |
| Proposed rides index on non-null `ferry_assignment_id` | Check historical use and dependency blockers when ending/replacing. |

Assess the actual query plans before introducing further indexes. Use `EXPLAIN (ANALYZE, BUFFERS)` with representative roster size and multiple service windows. Existing PostgreSQL role functions `can_read_company`, `can_manage_company`, `actor_id`, actor transaction context and RLS remain the authorization foundation. Keep root/HR mutation functions narrowly granted with a fixed `search_path`. Validate company ownership of the membership and the assignment inside the database as well as the API. Existing broad read access to a rider's own membership must not expose any other company records.

## 3. Database queries and operations

These SQL examples describe the implemented assignment behavior. Parameters are bound via the existing repository and role-aware actor transaction. Company scope is required for all roster-oriented queries and mutations.

### 3.1 Directory with morning and evening assignments

Proposed `company_assignment_records(company, service_date)` combines the eligible roster for that date and each active commute assignment. The role-checked function uses an owner-visible, scoped projection so HR receives only company employee details.

```sql
SELECT m.id AS membership_id,
       m.employee_name,
       m.rider_id,
       am.id AS morning_assignment_id,
       am.service_window_id AS morning_window_id,
       am.pickup_stop_id AS morning_pickup_id,
       am.dropoff_stop_id AS morning_dropoff_id,
       pm.id AS evening_assignment_id,
       pm.service_window_id AS evening_window_id,
       pm.pickup_stop_id AS evening_pickup_id,
       pm.dropoff_stop_id AS evening_dropoff_id
FROM ev_ferry.company_ferry_memberships m
LEFT JOIN ev_ferry.ferry_assignments am
  ON am.membership_id = m.id AND am.kind = 'morning'
  AND am.cancelled_at IS NULL AND am.effective @> $2::date
LEFT JOIN ev_ferry.ferry_assignments pm
  ON pm.membership_id = m.id AND pm.kind = 'evening'
  AND pm.cancelled_at IS NULL AND pm.effective @> $2::date
WHERE m.company_id = $1::uuid
  AND ev_ferry.can_read_company(m.company_id)
  AND m.cancelled_at IS NULL AND m.effective @> $2::date
ORDER BY lower(coalesce(m.employee_name,'')),m.id
LIMIT $3 OFFSET $4;
```

Reuse the roster projection for company name, authorized phone, onboarding status and legacy display-name fallback. Join `service_windows`, `lines` and physical `stops` for display; include configured window label/time and assignment effective dates. Apply search and filters before pagination and derive total count from the same selection. Display unassigned morning/evening slots using the left joins. Assignment history is a separate scoped query over all assignments belonging to the selected membership, including ended/future/cancelled rows.

### 3.2 Available commute windows and compatible route stops

```sql
SELECT w.id AS service_window_id, w.kind, w.starts_at, w.ends_at,
       l.id AS line_id, l.code, l.name AS line_name,
       p.id AS route_version_id, p.version, p.name AS route_name,
       p.window_starts_at, p.window_ends_at,
       jsonb_agg(jsonb_build_object(
         'stopId', s.id, 'name', s.name, 'position', rs.position,
         'retired', s.retired_at IS NOT NULL
       ) ORDER BY rs.position) AS stops
FROM ev_ferry.service_windows w
JOIN ev_ferry.lines l ON l.id = w.line_id
JOIN ev_ferry.route_patterns p ON p.service_window_id = w.id
JOIN ev_ferry.route_stops rs ON rs.route_pattern_id = p.id
JOIN ev_ferry.stops s ON s.id = rs.stop_id
WHERE w.kind = $1::ev_ferry.service_kind
  AND w.kind IN ('morning','evening')
  AND w.retired_at IS NULL AND l.retired_at IS NULL
  AND p.retired_at IS NULL
GROUP BY w.id,l.id,p.id
ORDER BY l.code,w.starts_at,p.version DESC;
```

Expose only this service selection data to authorized company HR, using the selected company scope. Display the latest compatible route version first; include older active versions still configured for service. Prevent selected retired stops. A selected physical pair is valid when an active route has a pickup occurrence before an active drop-off occurrence:

```sql
SELECT DISTINCT p.id, p.version
FROM ev_ferry.route_patterns p
JOIN ev_ferry.route_stops a ON a.route_pattern_id = p.id
JOIN ev_ferry.route_stops b ON b.route_pattern_id = p.id AND b.position > a.position
JOIN ev_ferry.stops pickup ON pickup.id = a.stop_id
JOIN ev_ferry.stops dropoff ON dropoff.id = b.stop_id
WHERE p.service_window_id = $1::uuid AND p.retired_at IS NULL
  AND a.stop_id = $2::uuid AND b.stop_id = $3::uuid
  AND pickup.retired_at IS NULL AND dropoff.retired_at IS NULL
  AND a.stop_id <> b.stop_id;
```

This is a helper after company and active window/line/type checks. For the form, selecting a pickup limits drop-off choices to physical stops appearing later in at least one compatible version. If the selected pair is absent from the current route version or one or more planned departures, show which versions support it and a service warning. Do not assign a route-version FK to the employee.

### 3.3 Compatible dated departures

For an optional service preview, derive the actual pickup and drop-off from dated stop records. Existing company-run read scope already checks membership, assignment window and ordered non-skipped stops; use the same eligibility rule here for the selected pair, excluding cancelled and draft runs from available departure displays.

```sql
SELECT d.id, d.service_date, d.scheduled_start_at,
       a.scheduled_at AS pickup_at, b.scheduled_at AS dropoff_at,
       seats.seat_limit AS ferry_seat_limit
FROM ev_ferry.departures d
JOIN ev_ferry.route_patterns p ON p.id = d.route_pattern_id
JOIN ev_ferry.departure_seat_allocations seats ON seats.departure_id = d.id AND seats.pool = 'ferry'
JOIN LATERAL (
  SELECT pickup.id, pickup.position, pickup.scheduled_at
  FROM ev_ferry.departure_stops pickup
  WHERE pickup.departure_id = d.id AND pickup.stop_id = $2::uuid
    AND pickup.skipped_at IS NULL AND pickup.departed_at IS NULL
    AND EXISTS (
      SELECT FROM ev_ferry.departure_stops dropoff
      WHERE dropoff.departure_id = d.id AND dropoff.stop_id = $3::uuid
        AND dropoff.skipped_at IS NULL AND dropoff.position > pickup.position
    )
  ORDER BY pickup.position LIMIT 1
) a ON true
JOIN LATERAL (
  SELECT dropoff.scheduled_at
  FROM ev_ferry.departure_stops dropoff
  WHERE dropoff.departure_id = d.id AND dropoff.stop_id = $3::uuid
    AND dropoff.skipped_at IS NULL AND dropoff.position > a.position
  ORDER BY dropoff.position LIMIT 1
) b ON true
WHERE p.service_window_id = $1::uuid AND d.service_date = $4::date
  AND d.status IN ('published','running')
ORDER BY a.scheduled_at, d.id;
```

Date preview is informational, subject to live service changes. Do not return another employer's riders or individual bookings. If no published departures exist for that date, display a planning warning and use the repeating timetable details where available. The full Company Runs board remains a separate module. A ferry assignment does not guarantee that the displayed ferry seat limit has capacity at boarding.

### 3.4 Create assignment

The existing `assign_ferry(membership, service_window, pickup, dropoff, dates)` is the core routine. Extend or wrap it with full company scoping, employee identity eligibility, service-window lock, date validation and audit. Preserve existing compatible callers.

```sql
-- Proposed scoped wrapper; date inputs use inclusive UI last-service date.
SELECT ev_ferry.create_company_ferry_assignment(
    $1::uuid, -- company ID
    $2::uuid, -- membership ID
    $3::uuid, -- service window ID
    $4::uuid, -- pickup stop ID
    $5::uuid, -- drop-off stop ID
    $6::date, -- starts on
    $7::date  -- last service day or NULL
);
```

Internal operation:

1. Verify root/current company HR and active company. Acquire existing roster/identity coordination locks before reading target membership, then recheck scope and enrollment state. Lock relevant account identity for coordinated boarding eligibility. Support pending-verification/upcoming members for planning.
2. Build a valid date range with `roster_effective_dates`. Require first date today or later, containment in membership effective range and a nonempty period.
3. Lock the selected active `service_windows` row before validating against route changes/retirement. Verify active line and commute kind, active physical stops, and ordered pair on a compatible active version. The window determines kind; reject a requested kind inconsistent with the window.
4. Check the same membership and kind for overlapping noncancelled assignments. Return a specific conflict and require replacement workflow. Establish the existing GiST constraint as final concurrency protection.
5. Invoke the underlying `assign_ferry` routine to insert, set creation metadata, and save an assignment event/audit in the same transaction. No booking or capacity allocation record is created.

### 3.5 Replace/end/cancel assignment

```sql
-- Proposed operations, each locking and authorizing the membership and assignment.
SELECT ev_ferry.replace_company_ferry_assignment(
    $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid,
    $6::date, $7::date, $8::text
);
SELECT ev_ferry.end_company_ferry_assignment($1::uuid,$2::uuid,$3::date,$4::text);
SELECT ev_ferry.cancel_company_ferry_assignment($1::uuid,$2::uuid,$3::text);
```

The replacement parameters identify company, existing assignment, new window/pickup/drop-off, first replacement date, new last date and reason. End uses first ineligible service date and reason. Preview the effect of changed dates, upcoming assignment periods and historical usage before applying. Example historical-use check:

```sql
SELECT EXISTS (
  SELECT FROM ev_ferry.rides r JOIN ev_ferry.departures d ON d.id = r.departure_id
  WHERE r.ferry_assignment_id = $1::uuid AND d.service_date >= $2::date
) AS has_service_on_or_after_change;
```

For a replacement, validate same commute kind, replacement date within the original or adjacent valid enrollment period, ordered pair and new range before change. Under the same transaction lock, truncate the original at the new first date or cancel it if unused and entirely replaced; insert new assignment with its own ID. If new range conflicts with a later scheduled assignment, reject the entire transaction, including original range change. Record both assignment events and preserve IDs used by `rides`. An end/cancel does not alter sponsored paid-off-peak/personal booking records. No financial refund is due for assigned commute eligibility. Preserve past service dates and reject retroactive changes affecting a ride, including already boarded riders.

### 3.6 Concurrency and boarding safeguards

Existing `lock_roster_member`, `lock_rider_identity`, assignment range guard, route lifecycle guards and exclusion constraint are reusable. Ensure the existing `assign_ferry` and `cancel_ferry_assignment` entry points cannot bypass the new history and lifecycle rules. Coordinate assignment mutations with roster termination and dispatch route/window retirement, consistent with existing locking order. Dispatch route operations lock service-window rows; HR assignment writes obtain the roster/identity/account lock and then an appropriate service-window share lock. Avoid acquiring departure locks from those HR writes. Keep existing departure-first ordering for boarding and seat-capacity checks.

The current `board_rider` routine selects the ferry assignment by the rider, service date, service window and pickup stop, then requires a later non-skipped drop-off and available ferry capacity. The roster-sponsored boarding trigger already checks membership eligibility under the rider account share lock. Add or extend its ferry-specific validation to recheck **assignment eligibility** under that same lock: assignment is still noncancelled/effective, belongs to current sponsorship and has the correct service window, physical pickup and later valid drop-off for the actual run. This prevents a concurrent change from authorizing an outdated QR scan. Existing rides remain linked and exit scanning remains available after assignment end/replacement. Preserve existing paid-booking paths and duplicate boarding protections.

Also extend route/stop retirement coordination as needed to prevent removing the last compatible active route or selected physical stop while a current/future assignment depends on it. Existing route version retirement guards already protect the final active compatible version; revalidate with concurrent assignment operations. A new version can change stops or timing without invalidating compatible assignments or rewriting historical departures.

## 4. Proposed API routes

Follow the existing Express model, repository, service, controller, validation middleware, route and OpenAPI structure. The API paths use the normal dashboard `/api` proxy. Each company assignment route explicitly carries company ID and validates membership/assignment ownership. Reuse authorization for Root and Company HR, with independent scoped routing before the root-only company master router. The driver and rider mobile APIs will reuse these records and domain checks in the respective mobile modules.

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/companies/:companyId/assignments` | Paginated assignment directory by employee and selected date (morning/evening slots) |
| GET | `/companies/:companyId/assignments/options` | Authorized morning/evening lines, windows, versions and ordered stops |
| GET | `/companies/:companyId/assignments/compatible-departures` | Service preview for window, pickup/drop-off and date |
| GET | `/companies/:companyId/assignments/members/:membershipId` | Member's assignment list/history including upcoming periods |
| GET | `/companies/:companyId/assignments/:assignmentId` | Scoped assignment detail |
| GET | `/companies/:companyId/assignments/:assignmentId/history` | Assignment events and replacement links |
| POST | `/companies/:companyId/assignments` | Create an effective morning or evening assignment |
| GET | `/companies/:companyId/assignments/:assignmentId/change-preview?effectiveOn=YYYY-MM-DD` | Existing overlapping periods, ride-use and change blockers |
| POST | `/companies/:companyId/assignments/:assignmentId/replace` | Atomically end/replace existing assignment |
| POST | `/companies/:companyId/assignments/:assignmentId/end` | End membership-specific assignment effective range |
| POST | `/companies/:companyId/assignments/:assignmentId/cancel` | Cancel unused scheduled assignment |
| GET | `/rider/ferry-assignments` | Own effective and upcoming ferry assignments for mobile integration |

Directory query: `serviceDate` (default Yangon today), `search`, `lineId`, `assignmentStatus` (`assigned`, `morning_unassigned`, `evening_unassigned`, `unassigned`), `onboardingStatus`, `page`, `pageSize`. An employee can be found for current or future service dates; history queries retain ended/cancelled assignments. Options query: `kind=morning|evening`; optionally `lineId` for the selected line. Compatible departures query: `serviceWindowId`, `pickupStopId`, `dropoffStopId`, `serviceDate`. Return only company-authorized employee details and public service information.

### Create assignment example

```json
{
  "membershipId": "10000000-0000-4000-8000-000000000001",
  "serviceWindowId": "10000000-0000-4000-8000-000000000002",
  "pickupStopId": "10000000-0000-4000-8000-000000000003",
  "dropoffStopId": "10000000-0000-4000-8000-000000000004",
  "startsOn": "2027-01-01",
  "lastServiceDay": null
}
```

The response includes `assignmentId`, membership ID, kind derived from the selected window, line/window names and times, pickup/drop-off IDs and names, start/last service dates, assignment and onboarding states, and route compatibility warnings. A successful creation returns 201. Existing exact-date duplicate handling follows the validated mutation rules.

### Replace or end example

```json
{
  "serviceWindowId": "10000000-0000-4000-8000-000000000005",
  "pickupStopId": "10000000-0000-4000-8000-000000000006",
  "dropoffStopId": "10000000-0000-4000-8000-000000000007",
  "effectiveOn": "2027-02-01",
  "lastServiceDay": null,
  "reason": "Employee moved to a new pickup location"
}
```

Ending accepts `{ "firstIneligibleDate": "2027-02-01", "reason": "Employee changed commute arrangements" }`. Cancellation requires a reason. Return 401 for missing/invalid authentication, 403 for wrong role or company scope, 404 for an out-of-scope assignment/member lookup, 400 for invalid dates/input, and 409 for overlap, unavailable service, invalid state or ride-use blockers. An overlap result may identify conflicting assignment periods for this company member only. Example:

```json
{
  "code": "commute_assignment_conflict",
  "error": "This employee already has an effective morning assignment. Use Replace assignment to change it."
}
```

Swagger/OpenAPI documents assignment schemas, responses and security. Existing schedule endpoints and company CRUD access retain their authorization; assignment options use separate company-scoped access.

## 5. Flowcharts

### Assign employee to ferry service

```mermaid
flowchart TD
    A[HR or Root signs in] --> B[Select permitted company]
    B --> C[Open Assignments for service date]
    C --> D[Select employee and morning or evening]
    D --> E[Select line and service window]
    E --> F[Select pickup then valid later drop-off]
    F --> G[Set effective start and last service day]
    G --> H{Enrollment, scope, dates and route valid?}
    H -- No --> I[Show validation issue]
    H -- Yes --> J{Overlapping same-kind assignment?}
    J -- Yes --> K[Show existing assignment and replacement option]
    J -- No --> L[Save assignment and audit in transaction]
    L --> M{Employee identity linked and dates effective?}
    M -- No --> N[Assignment prepared for future eligibility]
    M -- Yes --> O[Employee eligible for compatible departures]
```

### Change or end an existing assignment

```mermaid
flowchart TD
    A[HR opens employee assignment] --> B[Select replacement or end date]
    B --> C[Preview overlapping periods and existing rides]
    C --> D{Historical use or conflicting period?}
    D -- Yes --> E[Choose another date or resolve conflict]
    D -- No --> F[Confirm reason and change]
    F --> G[Lock and revalidate membership, route and assignment]
    G --> H[Truncate old range or cancel unused record]
    H --> I{Replacement requested?}
    I -- Yes --> J[Insert new assignment with its own ID]
    I -- No --> K[Finish end operation]
    J --> L[Write change events and audit]
    K --> L
    L --> M[New eligibility follows service dates]
```

### QR boarding eligibility (future driver UI, existing database flow)

```mermaid
flowchart TD
    A[Driver confirms current departure and stop] --> B[Scan rider QR]
    B --> C{Account and company enrollment eligible?}
    C -- No --> D[Reject ferry boarding]
    C -- Yes --> E{Effective assignment matches run window and pickup?}
    E -- No --> D
    E -- Yes --> F{Valid later drop-off on actual run?}
    F -- No --> G[Show unavailable route or notify dispatch]
    F -- Yes --> H{Ferry seat pool has capacity?}
    H -- No --> I[Try next compatible departure]
    H -- Yes --> J[Accept boarding and create ride]
    J --> K[Exit QR scan completes existing ride]
```

## 6. UI sketch samples

Reuse the existing React/TypeScript dashboard, Tailwind design, sidebar, company selector, status badges, forms and table components. Use `#/assignments?company=<companyId>` for the directory. Proposed nested detail route `#/assignments/member/<membershipId>?company=<companyId>` retains the company scope and validates direct URL access. Keep company name and selected service date visible. An Assign Ferry shortcut on Company Rider Roster can open the same membership detail route; it must enforce the same permissions.

### A. Company → Assignments directory

```text
┌─────────────────────────────────────────────────────────────────────────────────────┐
│ Company / Assignments                            Company [Acme Myanmar ▾]          │
│ Service date [01 Jan 2027]                               [Assign employee]          │
│                                                                                     │
│ Morning assigned 108    Evening assigned 104    Missing commute assignment 17       │
│                                                                                     │
│ Search employee [_______________] Line [All ▾] Status [All ▾] [Search] [Clear]      │
│                                                                                     │
│ Employee       Onboarding        Morning assignment          Evening assignment     │
│ ─────────────────────────────────────────────────────────────────────────────────── │
│ May Thiri      Linked            Line A · 07:00–09:00        Line A · 17:00–19:00   │
│                                  Stop A → Stop C [View]      Stop C → Stop A [View]  │
│ Ko Min         Pending           Line B · 07:30–09:30        Unassigned [Assign]    │
│                                  Stop D → Stop E [View]                             │
│ Su Mon         Linked            Unassigned [Assign]         Line C · 16:30–18:30   │
│                                                              Stop X → Stop Y [View]  │
│                                                                                     │
│ 120 employees · Page 1 of 5                                        [Prev] [Next]    │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

The summary counts are based on selected company and service date, with morning and evening counted independently. A pending-verification assignment is shown as planned, with its onboarding status clearly visible. Search and filters retain selected company and service date. Missing assignment count means the employee lacks one or both commute assignments; the organization may intentionally assign only one.

### B. Assign morning ferry

```text
┌────────────────────────────────────────────────────────────────────┐
│ New morning ferry assignment                                 [×]  │
│ Company: Acme Myanmar                                             │
│ Employee  [May Thiri · Linked ▾]                                  │
│                                                                   │
│ Line *                 [Line A ▾]                                 │
│ Service window *       [Morning · 07:00–09:00 ▾]                   │
│ Route preview          [Version 2 · Morning route ▾]               │
│                                                                   │
│ Pickup stop *          [Stop A ▾]                                 │
│ Drop-off stop *        [Stop C ▾]                                 │
│                        Stop A ● ── Stop B ○ ── Stop C ●           │
│                                                                   │
│ Starts on *            [01 Jan 2027]                              │
│ Last service day       [           ]                             │
│                        [✓] No specified end date                 │
│                                                                   │
│ Compatible routes: Version 1 and Version 2                        │
│ Compatible pickup times (selected date): 07:15, 07:45, 08:15       │
│ Ferry boarding is subject to available commute capacity.          │
│                                            [Cancel] [Assign]      │
└────────────────────────────────────────────────────────────────────┘
```

Use a compact 16px checkbox under the last-service-day field, as in the corrected roster registration form. A route version selection controls the preview and stop options. The saved object references the service window and physical stops. Select pickup first, then show only valid later drop-off choices. Return incompatible-route or missing-service warnings before saving and repeat validation on the server.

### C. Employee ferry assignment detail

```text
┌────────────────────────────────────────────────────────────────────┐
│ ← Assignments   May Thiri                       Linked             │
│ Acme Myanmar                                                       │
│                                                                    │
│ Morning service  ● Active                         [Replace] [End]  │
│ Line A · 07:00–09:00                                              │
│ Pickup: Stop A       Drop-off: Stop C                              │
│ Effective: 01 Jan 2027 – Open-ended                                │
│                                                                    │
│ Evening service  ● Active                         [Replace] [End]  │
│ Line A · 17:00–19:00                                              │
│ Pickup: Stop C       Drop-off: Stop A                              │
│ Effective: 01 Jan 2027 – Open-ended                                │
│                                                                    │
│ Assignment history                                                 │
│ Period                 Line / Window       Stops           Status    │
│ 01 Oct–31 Dec 2026      Line B · Morning    D → C           Ended     │
│ 01 Jan 2027–∞          Line A · Morning    A → C           Active    │
└────────────────────────────────────────────────────────────────────┘
```

For an unassigned slot, show Assign Morning or Assign Evening. Future scheduled rows are displayed separately and can be cancelled if unused. Ended or cancelled assignments and retired company history are read-only. Show assignment history event actor, effective date changes, reason and related replacement assignment in an expandable row or detail panel.

### D. Replacement and effective change

```text
┌────────────────────────────────────────────────────────────────────┐
│ Replace morning assignment                                   [×] │
│ May Thiri — Acme Myanmar                                          │
│                                                                   │
│ Current: Line A · 07:00–09:00 · Stop A → Stop C                   │
│ New:     Line B · 07:30–09:30 · Stop D → Stop C                   │
│                                                                   │
│ Effective on *      [01 Feb 2027]                                │
│ Last service day    [           ] [✓] Open-ended                 │
│ Reason *            [Employee moved to a new pickup location____] │
│                                                                   │
│ Current assignment ends on 31 Jan 2027.                           │
│ Replacement begins on 01 Feb 2027.                               │
│ No overlapping future assignment or historical ride conflict.     │
│                                     [Cancel] [Confirm replacement]│
└────────────────────────────────────────────────────────────────────┘
```

If a conflict is found, identify the affected dates and let HR select a valid replacement date/range. Server rechecks before confirmation. Include pending, loading/empty, access-denied, validation, conflict and retry states throughout. Display service dates in Asia/Yangon and handle overnight service times using the existing versioned window/timetable representation.

## 7. Implementation and testing plan

| Order | Work and acceptance |
| --- | --- |
| 1. Database | Add assignment metadata/history, scoped functions, indexes, range and route guards. Test migration upgrade from 036, existing assignments, overlapping morning/evening ranges, retired line/window/stops, invalid stop order and enrollment containment. |
| 2. Domain integration | Strengthen existing assignment/cancellation and boarding guards. Test simultaneous assignment creation, replacement rollback, roster termination, route version retirement, detour ordering, historical rides, and concurrent assignment end versus QR boarding. Verify bus/driver replacement and shared company service. |
| 3. API | Implement models/validation/repository/service/controller/routes and Swagger. Verify company-specific read/write, root historical access, direct foreign assignment denial, route options, filters, duplicate retry and conflict handling. |
| 4. Admin UI | Replace Assignments placeholder, add company/date directory, assignment creation, stop selector, replace/end/cancel and history, plus roster shortcut. Test status display, validation, pending onboarding, company selector, direct route access and updates in the browser. |
| 5. Mobile contract | Verify own effective/future assignments and shared QR boarding rules through the API/database so Android commute UI can consume them at its roadmap stage. |

Run the existing PostgreSQL migrations and regression/concurrency tests in isolated Docker data, new module SQL tests, HTTP tests, browser tests and TypeScript builds before deploying. Include an employee with both commute periods, an employee with no assignment, pending verification, future membership, finite enrollment end, different companies sharing a single departure, no compatible departure, skipped pickup/drop-off, full ferry seat pool, overlapping same-kind assignment, valid adjacent replacement, future cancellation, and retained completed ride after assignment end. Test the authorization boundary through API and PostgreSQL runtime roles directly.

### Implemented assignment decisions

1. HR may prepare assignments before phone verification or enrollment start; boarding requires verified linked identity and effective enrollment/assignment dates.
2. Assignments identify the service window and physical stop pair; route-version compatibility informs selection and boarding but does not tie commuters to an individual version or specific bus.
3. Replacements use effective service dates and new assignment records, preserving used periods and historical ride references. Changes affecting an already used same-day assignment require a later service date.
4. Capacity remains a dispatch-controlled building block and boarding-time validation, with available departure information and warnings visible to HR.

After Ferry Assignments, the approved roadmap proceeds to **Off-Peak Approvals**, then **Company Runs**.
