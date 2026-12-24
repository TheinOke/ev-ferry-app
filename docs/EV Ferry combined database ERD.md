# EV Ferry combined database ERD

This draft combines the six reviewed EV Ferry modules into one database design for PostgreSQL. The diagram groups 41 proposed tables by module and shows how their keys connect.

## Entity relationship diagram

Select a table to see its purpose, foreign keys, and the records that reference it. A required foreign key must point to an existing record. An optional foreign key applies only to relevant cases, such as a ride with a booking.

[Open the interactive ERD](<EV Ferry combined database ERD.html>)

## Rules that span modules

- `departures` identifies the dated run; bus and driver swaps change its assignment history. `departure_stops` carries its actual published plan, including skipped or added stops.

- `bookings` reserves segments in one seat pool. `rides` records who actually boarded and links to the booking or ferry assignment. Sponsorship records the company that covered the trip at the time.

- Checkout top-ups fund the rider wallet. The booking transaction reserves all required segments and debits the wallet together. Companies receive separate monthly fixed-fee invoices.

- Preserve historical references. Retire master records when appropriate, retain operational statuses, and use ledger corrections for posted financial records.

## PostgreSQL validation plan

- Verify keys and constraints, date and assignment overlap, scope of role access, segment capacity under concurrent requests, payment retries, and retained history after retirement. Check index plans with representative data.

- Verify the KPay merchant integration before building the top-up connection.
