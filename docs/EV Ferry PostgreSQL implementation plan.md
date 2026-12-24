# EV Ferry PostgreSQL implementation plan

Implement and verify the EV Ferry database using the approved 41-table design. This plan covers PostgreSQL migrations, database access controls, indexes, history retention, and tests. [Combined database ERD](<EV Ferry combined database ERD.md>)

## Migration order and checkpoints

| Stage | Work | Checkpoint |
| --- | --- | --- |
| 1. Database foundation | Select a supported PostgreSQL major version for the target and match it in local testing. Define versioned migrations, owner and runtime roles, and timestamp, service date, and monetary conventions. Create accounts, platform role grants, companies, and rider identities. | The migration chain builds a clean database. Runtime roles cannot alter schema or inspect restricted records. |
| 2. Fleet and timetable | Create buses and drivers before recurring departures reference their defaults. Add lines, shared stops, windows, route versions, recurring stop times, dated runs and stops, and fleet assignments. | Two simultaneous departures can coexist. Defaults, swaps, reschedules, detours, and cancellations preserve the appropriate dates and history. Overlapping bus or driver assignments are rejected. |
| 3. Company eligibility | Add HR memberships, phone-based ferry enrollments, commute assignments, and off-peak approval history. Link enrollment to a verified rider identity. | An account has one active company enrollment at a time and at most one active assignment per commute period. HR operations are company-scoped. |
| 4. Booking and ride records | Create fare schedules before paid bookings reference them. Add seat pools, bookings, replacement offers, rides, and scan events. Define database transactions for holds, boarding, departure confirmation, and offer acceptance. | Concurrent requests cannot reserve the same last seat. The booking, ride, and pickup/drop-off references agree with the actual dated run. |
| 5. Wallets and billing | Create KPay top-up records and provider events, wallet entries, overrun charges and disputes, company billing agreements, monthly invoices, and external payment records. Connect wallet checkout and seat reservation in one transaction. | A repeated top-up or charge cannot move money twice, and repeated invoicing creates one invoice per company and service month. |
| 6. Operations and final validation | Add operating cases, SOS audiences, notification delivery records, and administrative audit events. Complete cross-module access policies, test data, and query plan checks. | The run board and review queue can be queried. Alerts are deduplicated, scope tests pass, and representative queries have reviewed execution plans. |

## Database rules

- **Integrity.** Use explicit foreign keys, checks, and uniqueness rules. Use composite references to keep a booking’s pool and stop records on the same departure. Prevent overlapping fleet assignments, company enrollments, and same-period ferry assignments using range-based constraints where the target supports them, or serialized writes with equivalent tests. Validate chronological stop order and allowed status transitions in the write transactions. [PostgreSQL constraints](https://www.postgresql.org/docs/current/ddl-constraints.html)

- **Capacity and money.** Make all changes that affect capacity lock the same dated-run or seat-pool records in a consistent order. Check every occupied segment, then write the reservation and wallet debit atomically. A move between runs locks both in stable order. Process top-up events, cancellation credits, offer acceptance, and invoice generation idempotently. Keep the top-up credit even if a late checkout can no longer book the trip. [PostgreSQL locking](https://www.postgresql.org/docs/current/explicit-locking.html)

- **Access control.** Separate migration ownership from runtime roles. Use PostgreSQL grants and row-level security for company- and account-scoped records. Set actor context from authenticated server operations, and test pooled connections without leaked context. Run permission tests as the actual runtime roles. The application root administrator uses application permissions through a restricted database role. [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)

- **Soft deletion and history.** Add retirement or soft-deletion fields to applicable master records. Exclude retired records from future selection and retain references on existing runs, rides, and invoices. Use statuses for cancellations, skips, no-shows, and ended memberships. Preserve posted wallet entries and invoice payments, and write corrections as auditable adjustments or reversals.

## Index plan

| Query | Initial index or protection to verify |
| --- | --- |
| Upcoming runs and stops | Route pattern and scheduled start on dated runs. Stop and scheduled time on dated stops. Test the service-window join. |
| Bus and driver schedules | Assignment lookup by departure, bus, and driver with time bounds. Verify overlap checks under concurrent assignments. |
| Rosters and HR reports | Company and membership status for rosters; verified phone lookup for enrollment; sponsorship enrollment and ride date for covered trips. |
| Booking capacity and expiry | Departure, seat pool, and active status for reservations; expiry time for pending holds and offers. Validate segment overlap queries and the last-seat race. |
| Wallets, billing, and dispatch | Wallet and entry time; provider transaction reference; company and service month; open case status and time; notification recipient and publication time. |

Use partial indexes for active or pending subsets when they match the actual query predicates. Review plans on representative test data with `EXPLAIN ANALYZE` for safe test queries, and add indexes for the joins and checks the workload shows it needs. [PostgreSQL partial indexes](https://www.postgresql.org/docs/current/indexes-partial.html) · [PostgreSQL EXPLAIN](https://www.postgresql.org/docs/current/using-explain.html)

## Database test scenarios

| Scenario | Expected result |
| --- | --- |
| Build from scratch and upgrade | Every migration applies in order, and the upgrade retains existing test data and history. |
| Shared stop and dated exception | A Wednesday detour leaves other dates intact. A skipped booked stop remains traceable, and acceptance moves the booking only while the offer is valid. |
| Fleet overlap and replacement | The same bus or driver cannot cover overlapping runs. A smaller replacement is blocked until the capacity shortfall is resolved. |
| Company isolation | HR sees its own covered rides and exports, including historical rides after a job change. It cannot see other companies’ or employees’ private rides. |
| Capacity and scans | A→B and B→C can reuse capacity. Two requests for the last overlapping seat cannot both win. Repeated scans do not duplicate events, and confirmed stop departure releases no-show capacity. |
| Wallet checkout | A five-minute hold expires and releases its segments. Replayed KPay events credit once. A late funded checkout books only if all segments are available. Concurrent debits cannot overspend the wallet. |
| Extra charges and invoices | Fare boundaries at 4, 5, 10, and 11 stops calculate correctly. Disputes pause collection, corrections and cancellations credit once, and invoice retries produce one fixed-fee bill for the service month. |
| Alerts, role access, and retirement | Targeting gives each rider one in-app alert. Push retries preserve delivery history. Cross-company and out-of-assignment writes fail. Retired master records disappear from future selection while history remains readable. |

## Implementation handoff

Deliver a versioned migration sequence, deterministic test fixtures, automated database and concurrency tests, and a record of the index and access-policy checks. Start against a disposable PostgreSQL instance after implementation is authorized. Verify KPay merchant references and payment status handling before enabling live top-ups. Test simulated provider updates in the database suite.
