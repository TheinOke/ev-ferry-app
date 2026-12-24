# EV Ferry app

EV Ferry will manage employee commutes and public bus trips. Riders use QR codes to board, while dispatchers manage service and company HR teams manage their own employees’ ferry assignments.

## In scope

- **Bus service.** Dispatch can schedule multiple departures on a line within a service window. Employees from different companies can share a morning or evening run, and each company can keep its own office hours. HR assigns riders to a line and service window. The rider’s QR code is valid on any eligible departure within that window, including when dispatch replaces a bus.

- **Commute capacity.** Dispatch reserves commute seats for ferry riders and makes a limited pool available for regular bookings. A confirmed regular booking guarantees a seat. Eligible ferry riders board in arrival order within the capacity reserved for them. Riders who cannot board can take the next departure on their assigned line within the same time window.

| Rider and trip | Boarding arrangement | Payment |
| --- | --- | --- |
| Ferry rider, morning or evening commute | HR assigns the rider to a line and service window. The driver scans the rider’s QR code at boarding. | The company pays an agreed fixed fee. No individual booking is required. |
| Ferry rider with HR approval, off-peak trip | The rider can book any off-peak route and presents a QR code at boarding. | Included in the company’s fixed fee. The rider pays nothing at booking. |
| Regular booking | Any rider, including a ferry rider traveling outside their eligibility, can book morning, evening, and off-peak departures and presents a QR code at boarding. | The rider pays from their EV Ferry wallet and uses KPay to top it up. When a rider goes beyond the booked stop, the extra charge is the difference between the actual and booked fares, collected at the next booking. Collection pauses while the charge is under review. |

- **Regular fares.** Every line uses the same stop-count tiers at launch. Trips of 1–4 stops cost 500, 5–10 stops cost 1,000, and 11 or more stops cost 1,500. The app uses the same fare schedule to compare the booked and actual drop-off stops when calculating an extra charge.

- **Off-peak seats.** Approved ferry riders and regular riders book from the same seat pool on each run. The first rider to confirm a booking gets the available seat.

- **Drivers.** Scan the rider’s QR code at boarding and admit eligible riders. Scan the same QR code again as the rider exits to record the actual drop-off stop. The app uses that stop for HR ride history and compares it with the booked stop for regular riders’ extra charges.

- **Missing exit scans.** The app flags the ride for dispatcher review. The actual drop-off stop stays unknown until the dispatcher confirms it. Apply an extra charge only if the dispatcher confirms that a regular rider went beyond the booked stop.

- **Root user.** Has access to all admin functions.

- **Dispatcher.** Creates, updates, and deletes buses, lines, stops, drivers, and routes for morning, evening, and off-peak service. Can send SOS alerts to riders and access the control room.

- **Control room.** The first version gives dispatchers a run board with trip status and a list of rides flagged for review. Regular riders can dispute an extra charge in the app, and the dispute goes to the dispatcher for review. Riders can keep booking during the review. The app pauses collection of the disputed charge.

- **Overpayment credit.** If a dispatcher correction reduces an extra charge that the rider already paid, the app credits the overpayment toward the rider’s next booking.

- **Company HR.** Manages its own ferry rider roster and assignments to lines and service windows, approves its ferry riders for off-peak service, sees relevant morning and evening runs and assigned pickup and drop-off stops, and downloads boarding and drop-off history for today, this week, or this month for rides covered by its company.

- **Routes by service window.** Dispatch defines an ordered stop list for each line’s morning, evening, and off-peak windows. HR chooses suitable lines and service windows for each rider from the published service.

| Line A example | Time window | Stop order |
| --- | --- | --- |
| Morning | 7:00–9:00 a.m. | A → B → C |
| Off-peak | Between the commute windows | A → D → E |
| Evening | 5:00–7:00 p.m. | C → B → A |

- **Company invoices.** The app generates a monthly invoice for each company on the first day of the service month using its agreed fixed fee. The fee covers morning and evening service and HR-approved off-peak rides.

- **Launch platforms.** Build Android apps for riders and drivers first. The admin portal runs on the web.

## Database design and implementation

1. Design the database together one module at a time. Review each module’s entities, relationships, and business rules in an entity relationship diagram (ERD), then combine the modules into one ERD.

2. After the ERD is agreed and implementation is authorized, apply the design in PostgreSQL. Plan indexes around the queries each module needs. Define database access controls, including company data isolation. Decide which records support soft deletion and how historical rides and billing records keep their references.

3. Test the PostgreSQL schema with representative data. Verify relationships, constraints, access controls, soft deletion, and index behavior.

Database design and PostgreSQL implementation planning are complete. Implementation is paused at the user’s request.

### Module 1 · Lines, Stops, and Scheduling

**Shared stops.** Each physical stop has one record. Multiple lines and service windows can reference it. Each route defines its own order for the stops it serves.

**Proposed PostgreSQL tables**

| Proposed table | What one row stores | Example |
| --- | --- | --- |
| `lines` | One public service line and its display code or name. | Line A. |
| `service_windows` | One line’s operating window, with its service type and start and end times. | Line A morning, 7:00–9:00 a.m. |
| `stops` | One physical stop, with its name and location. Routes can reuse it. | Stop A. |
| `route_patterns` | One version of the route for a service window. Past versions preserve the route a run used. | Line A morning route. |
| `route_stops` | One stop’s position in a route pattern. Links the pattern to the shared stop. | Stop A is first on the morning route and last on the evening route, in separate rows. |
| `weekly_departures` | One repeating timetable entry. It references a route pattern and specifies which weekdays it runs. It also stores the default bus and driver. | Weekdays at 7:15 a.m. with Bus 12 and Driver A. |
| `weekly_stop_times` | The scheduled time for one route stop on one weekly departure. | Stop B is scheduled for 7:25 a.m. on the 7:15 run. |
| `departures` | One run on a specific service date. It references its route pattern and, when applicable, the weekly entry it came from. It carries the run status. | Wednesday’s 7:15 run, rescheduled or cancelled if needed. |
| `departure_stops` | One physical stop on a dated departure, with its stop order, scheduled time, and status. It can reference the original route stop when copied from the weekly timetable. | Wednesday skips Stop B and adds Stop D. The skipped row stays available for affected bookings. |

For Line A, the same Stop A record appears first in the morning route A → B → C and last in the evening route C → B → A. The position belongs to the route stop.

**Weekly timetable and date exceptions.** Dispatch sets repeating departures by weekday and time. For a particular date, dispatch can add a departure, reschedule an existing departure, or cancel it. Draft design: reschedule or cancel the dated departure while keeping its identity for bookings and ride history. The weekly timetable continues to apply on other dates. Dispatch sets a scheduled time at every stop. Riders see the time for their pickup stop on the dated departure. The draft keeps a copy of those stop times on the dated run so a one-off edit affects only that date. Dispatch can also detour a single run by skipping or adding a stop. Proposed design: keep a skipped departure stop on the record with a skipped status, so an existing booking can still reference the original stop.

**Detour notifications.** Notify riders whose bookings use a skipped pickup or drop-off stop. Dispatch can offer a replacement stop or departure. Keep the original booking unchanged until the rider accepts the replacement offer in the app. Record the offer and response for history.

**Proposed PostgreSQL design and checks**

- Keep one dated run per weekly departure and service date. Different timetable entries can share a scheduled start time. Use foreign keys for stop references and unique positions within each route pattern and dated run. Validate that scheduled times follow the published stop order.

- Index upcoming runs by service window and scheduled departure, and upcoming pickups by stop and scheduled time. Check those queries against representative data once the schema is applied.

- Restrict timetable and detour changes to authorized dispatchers and administrators. Expose published schedules to riders, and keep rider and company records behind their own access rules. Record who changed a dated run and when.

- Retire lines, stops, recurring schedules, and route patterns from future use through soft deletion where applicable. Preserve history and references. Keep cancelled runs and skipped stops as explicit statuses so affected bookings can still reference them.

- Test shared stops, duplicate prevention, time order, date-specific rescheduling and cancellation, detour isolation, notification targeting, access restrictions, and historical references after retirement.

### Module 2 · Fleet and Driver Assignments

The departure defines the service riders see. Each dated departure has one bus operating it at a time. If two buses leave at the same time, dispatch creates separate departures with separate seat counts and bookings. Dispatch sets a default bus and driver on each weekly departure. When a dated departure is created from the timetable, it gets a dated assignment from those defaults. Dispatch can override either resource for that date. A fleet assignment records which bus and driver operate a departure. Replacing either creates a new assignment and keeps the previous assignment available for history. The dated departure, bookings, and QR eligibility continue to refer to the same run.

| Proposed table | What one row stores |
| --- | --- |
| `buses` | One physical vehicle, including its fleet number, seating capacity, and operational status. |
| `drivers` | One driver profile and its operational status, linked to the account used in the driver app. |
| `departure_assignments` | A bus and driver assigned to one dated departure, with the time period when the assignment applies and a record of replacements. |

Example: Bus 12 and Driver A are assigned to Line A’s Wednesday 7:15 run. If Bus 31 replaces Bus 12, dispatch records the change on the assignment. Riders still see the same scheduled run.

**Replacement capacity.** Before confirming a bus swap, dispatch must resolve any shortfall against confirmed bookings and the applicable ferry seat allocation. A smaller bus can be assigned once the shortfall is resolved.

**Proposed PostgreSQL design and checks**

- Link each dated assignment to its departure, bus, and driver. Prevent double-booking a bus or driver across overlapping dated runs. Keep assignment history when either changes, with the change time and the person who made it.

- Index a departure’s assignments and upcoming assignments by bus and driver. Enforce a valid seating capacity and a unique fleet number.

- Restrict fleet and assignment changes to authorized dispatchers and administrators. Give a driver access to the operating details and boarding functions for their assigned runs. Remove retired buses and drivers from future selection through soft deletion while keeping historical references.

- Test weekly defaults, date overrides, overlapping assignments, bus and driver swaps, capacity shortfalls, driver access, and retention of historical assignments.

### Module 3 · Company HR and Rider Eligibility

**Draft tables**

| Proposed table | What one row stores |
| --- | --- |
| `companies` | One employer that participates in EV Ferry. Monthly invoice terms will be covered in the billing module. |
| `company_hr_memberships` | A company-scoped HR role for an account. This membership sets which company records the HR user can access. |
| `riders` | A rider profile associated with an account. Bookings and ride history refer to the rider profile. |
| `company_ferry_memberships` | An employee’s company enrollment. HR registers the employee’s phone number before sign-in. The enrollment links to the rider profile when the employee signs in and verifies that number with an OTP. The draft stores current off-peak approval on this enrollment and keeps a record of approval changes. |
| `ferry_assignments` | A ferry enrollment’s assignment to a service window, with the assigned pickup and drop-off stops and effective dates. The service window identifies the line. |

Each enrolled rider can have one active morning assignment and one active evening assignment at a time. HR selects the line and service window for each. A rider can use an eligible departure on the assigned line and window, subject to ferry capacity. If HR approves off-peak access, the rider can book any off-peak route at no charge. An employee can use the same account to pay for a regular trip outside their ferry eligibility. Fare and boarding privileges depend on the trip and the rider’s current eligibility. Companies share service, while HR roster, assignment, and ride-history access stays scoped to the HR user’s company.

**Company enrollment history.** A rider can have only one active company ferry enrollment at a time. Ending an enrollment retains its past assignments and rides. Changing jobs can start a new company enrollment on the same rider profile.

**HR reporting.** Company HR can view and export rides covered by that company, including assigned commutes and approved off-peak trips. Privately paid trips are outside HR reports. The booking and ride tables will retain the company enrollment that covered the trip, so a later change of employer does not move prior ride records to a different company.

**Proposed PostgreSQL design and checks**

- Prevent overlapping company enrollments for a rider and overlapping assignments within the same commute period. Check that the assigned pickup comes before the drop-off on the selected route.

- Index the company roster, verified phone lookup for enrollment, and active assignments. In the ride module, index company-covered history by company and ride date for HR reports.

- Enforce company scope for HR updates and exports. Restrict enrollment linking to an account that has verified the registered number. Keep approval changes and record who made them.

- End enrollments and assignments rather than deleting ride references. Use soft deletion for company and profile records where applicable, while preserving historical references.

- Test sign-in linking for new and existing riders, duplicate enrollment and assignment prevention, changes of employer, off-peak approval, regular bookings on an employee account, and company isolation in reports and exports.

### Module 4 · Bookings, Seat Capacity, and Boarding

**Draft tables**

| Proposed table | What one row stores |
| --- | --- |
| `departure_seat_allocations` | A dated departure’s seat limits by rider pool. Commute runs have a ferry pool and a limited regular booking pool. Off-peak runs use a single shared pool. |
| `bookings` | One rider’s reservation on a dated departure, including its pickup and drop-off stop records, booking type, and status. A paid booking confirms after the wallet debit and capacity reservation succeed together. If the wallet is short, checkout can hold the seat for five minutes while the rider tops up. An approved off-peak booking confirms without payment if capacity is available. |
| `booking_change_offers` | One replacement stop or departure offered by dispatch for an affected booking. Store the original and proposed run and stops, the dispatcher, the expiry time, status, and the rider’s response. |
| `rides` | One actual ride. It starts when the driver accepts the boarding scan. It links to a booking for reserved trips or a ferry assignment for an assigned commute. An exit scan records where the rider got off. |
| `ride_events` | A boarding, exit, or dispatcher correction event, including the dated run, stop, time, and responsible driver or dispatcher. |

A company-covered ride carries the enrollment that covered it. A paid regular ride is personal, even when the same account has a ferry enrollment. The driver checks the rider’s booking or ferry eligibility on the current dated run at boarding. An eligible ferry commuter boards in arrival order within the reserved capacity without making a booking.

**Capacity by route segment.** A booking reserves capacity on each segment from its pickup through its drop-off. Capacity is available again starting at the drop-off stop. For example, a booking from A to B can share a seat with a booking from B to C. Confirmation must check every segment in the rider’s pool together to prevent two bookings from taking the same remaining capacity.

**Checkout seat hold.** Riders can start a KPay wallet top-up from checkout. Hold the requested segments for five minutes and release them at expiry. Pending holds and confirmed bookings count against the same segment capacity.

**Capacity alert at a booked drop-off.** If a rider has no exit scan at the booked stop and the next segment is full, prompt the driver to confirm who is still aboard. If there is still a seat shortfall, alert dispatch. The occupancy check is separate from the exit record and does not by itself create an extra charge.

**Driver stop confirmation.** On the assigned dated run, the driver confirms the current stop in the app. Present the scheduled stop order and any detours. Boarding and exit scans reference the confirmed dated stop record. Both scans require an active connection so the system can validate and record the action.

**Missed pickup.** When the driver confirms departure from a pickup stop, mark confirmed bookings at that stop without a boarding scan as no-shows and release their capacity for subsequent segments. Preserve their booking records. A skipped pickup on a detour follows the notification and replacement-offer workflow rather than the no-show workflow.

**Proposed PostgreSQL design and checks**

- Ensure a booking’s pickup and drop-off belong to the same dated departure and follow stop order. Apply capacity checks and booking changes together in a database transaction. Run expiry, confirmation, and boarding through the same capacity controls so concurrent requests cannot sell the last seat twice.

- Index active reservations by departure, seat pool, and stop range; pending holds by expiry; and ride history by rider and by sponsoring company enrollment and date. Test availability at commonly booked stops using representative data.

- Accept boarding, exit, and stop confirmations from an authorized driver on the dated assignment. Require the active stop to match the scan’s recorded stop. Keep correction history with the responsible account and make retried scans safe from duplicate events.

- Keep paid, expired, cancelled, and no-show booking records and actual ride events for history. Use status changes for operational outcomes and retain references to retired master records.

- Test segment reuse, simultaneous requests for the last seat, checkout expiry, wallet debit and seat confirmation races, repeat scans, missed pickup versus skipped stop, missing exits and capacity alerts, and company-scoped ride history.

### Module 5 · Fares, Rider Wallets, and Company Billing

**Draft tables**

| Proposed table | What one row stores |
| --- | --- |
| `fare_schedules` | One effective version of the app’s fare rules. Every line uses the same schedule at launch. A regular booking records the version and quoted fare. |
| `fare_tiers` | One stop-count range and price in a fare schedule. Launch tiers are 500 for 1–4 stops, 1,000 for 5–10, and 1,500 for 11 or more. |
| `rider_wallets` | A rider’s balance account for top-ups, fare deductions, and credits. |
| `wallet_entries` | One posted movement, such as a top-up, a booking debit, a cancellation credit, or an overpayment credit. Each movement references its source. |
| `wallet_top_ups` | One KPay attempt to add funds to a wallet, including amount, provider reference, status, and timestamps. |
| `top_up_events` | A provider update or reconciliation result recorded against a top-up attempt. A duplicate update must not post the wallet credit twice. |
| `overrun_charges` | An extra charge linked to the ride and original fare schedule. Any collection is recorded as a wallet debit linked to the next paid booking. |
| `charge_disputes` | A rider’s dispute about an overrun charge, including status and the dispatcher’s decision. Collection pauses during review. |
| `company_billing_agreements` | A company’s fixed fee and when it applies. The fee covers assigned commutes and approved off-peak rides. |
| `company_invoices` | One company’s monthly bill, with the billing period, the fee used, and the invoice status. |
| `company_invoice_payments` | An external payment recorded against a company invoice, with amount, payment date, reference, and the administrator who recorded it. |

Use the fare version from the original booking to compare the booked distance in stops with the actual ride. If a booking of 4 stops cost 500 and the rider went 6 stops, the actual fare is 1,000 and the extra charge is 500. A dispatcher correction that reduces an already-paid charge creates a credit toward the next booking.

KPay funds the rider wallet. Booking charges are wallet debits. Confirm a paid booking and debit its wallet together so a failed reservation does not spend the rider’s balance. Each company is invoiced on the first day of the month for that month’s service using its agreed fixed fee.

**Top-up and booking.** Every successful KPay top-up posts one wallet credit. If it was started from checkout, use the wallet to complete the booking once sufficient funds are available. If the hold expires first, complete the original booking only if it is still bookable and all segments can be reserved together. If it cannot be booked, preserve the top-up in the wallet for later use. Retried provider updates must neither duplicate the top-up credit nor debit the booking twice.

**Dispatcher cancellation.** When dispatch cancels a departure, return affected riders’ paid fares to their wallets. Keep the cancelled booking and link the credit to it so retries cannot credit the fare twice.

**Company settlement.** Companies pay outside EV Ferry. An administrator records the payment against its invoice in the web portal.

**Proposed PostgreSQL design and checks**

- Enforce one monthly invoice per company and snapshot the service period, fee, and agreement used. Ensure stop-count tiers have no overlapping ranges within the same fare schedule.

- Make wallet entries append-only and trace each entry to its source. Apply the booking’s capacity reservation and wallet debit in the same transaction. Prevent concurrent debits from spending the same funds and duplicate top-up events from crediting the wallet twice.

- Index wallet history by wallet and date, top-ups by provider reference, open charges by rider and status, and invoices by company and service month.

- Restrict company payment recording and wallet adjustments to authorized accounts. Audit the source and actor. Preserve posted receipts, invoices, and wallet movements. Track corrections through adjustments or reversals and use soft deletion where applicable for master records.

- Test fares at 4, 5, 10, and 11 stops, duplicate and delayed KPay updates, wallet spending races, disputed and corrected charges, cancellation credit, invoice generation retries, and external payment recording.

### Module 6 · Operations, Alerts, and Access Control

**Draft tables**

| Proposed table | What one row stores |
| --- | --- |
| `accounts` | An application identity and account status. Rider, driver, and HR records link to this identity. |
| `account_roles` | A platform-level role grant, such as root administrator or dispatcher. Company HR access still comes from the scoped membership in Module 3. |
| `operations_cases` | A missing exit scan or capacity shortfall awaiting dispatcher review, with a run or ride reference, status, assigned reviewer, and resolution. Charge disputes come from their own table and appear in the same review queue. |
| `service_alerts` | A dispatcher’s SOS or service announcement, including its message, audience, publication time, and status. Dispatch can target all riders, one line, or one dated departure. |
| `notifications` | A rider-facing message from an alert or a targeted event, such as a skipped stop, linked to an account and source. |
| `notification_devices` | One registered Android device used to deliver push notifications to an account. |
| `notification_deliveries` | One push delivery for a notification and device, with its delivery status. |
| `admin_audit_events` | A sensitive administrative action, recording the actor, time, affected record, and outcome. |

**Access boundaries.** The root application role can manage all operations. Dispatch manages service, fleet, operating incidents, and alerts. HR access is limited to its company and its covered trips. Drivers get their assigned runs and scan actions. Riders get their own bookings, rides, wallet, and applicable alerts.

**Control room.** Use the dated departures and assignments for the run board. Use operations cases and charge disputes for the review queue.

**Departure SOS audience.** Include riders with active bookings on the dated departure, riders currently aboard, and eligible ferry commuters assigned to the departure’s line and service window even if they have not booked or boarded. If a rider qualifies in more than one way, send one alert to their account. SOS alerts appear in the rider app and are sent by Android push. Store the in-app notification independently from its push delivery status.

**Replacement offer hold.** Hold capacity on the proposed segments until the rider accepts, declines, or the offer expires. If accepted before expiry, apply the booking change and convert the hold to a reservation in one transaction. A declined or expired offer releases its capacity and preserves the offer history.

**Proposed PostgreSQL design and checks**

- Enforce one in-app alert per recipient and source event and keep push delivery and retries separate. Index the rider inbox by account and publication time, active alerts by audience, and open operations cases by status and date.

- Tie operational cases and audit events to the affected run, ride, or action as applicable. Restrict alert publishing, case resolution, role grants, and audit reads by role. Use the root administrator role in the application with a restricted database connection.

- Revoke inactive role grants and retire stale push devices from future use. Preserve cases, offer decisions, and audit events for history.

- Test audience targeting and deduplication, push failure and retry, role and company isolation, valid offer acceptance and expiry, and concurrent offers claiming the last seat.

[Combined database ERD](<EV Ferry combined database ERD.md>)

[PostgreSQL implementation plan](<EV Ferry PostgreSQL implementation plan.md>)

## Before implementation

- Use the approved combined ERD and PostgreSQL implementation plan when development is authorized. Select the target PostgreSQL version before applying migrations.

- Verify KPay integration and reconciliation capabilities from merchant documentation when designing the provider connection.



## Deferred

- Additional fare calculation methods can be added after launch. Every line uses the same stop-count tiers for the first release.
