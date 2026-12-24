BEGIN;
SET LOCAL search_path = ev_ferry, pg_catalog;
\ir fixtures/service.sql
\ir fixtures/bookable.sql
INSERT INTO accounts (display_name) VALUES ('Root admin') RETURNING id AS administrator \gset
INSERT INTO account_roles (account_id, role) VALUES (:'administrator', 'root_admin');
INSERT INTO companies (code, name) VALUES ('billed', 'Billed Company') RETURNING id AS billed \gset
INSERT INTO company_billing_agreements (company_id, effective, monthly_fee)
VALUES (:'billed', daterange('2020-01-01', NULL), 100000);

SELECT publish_departure(:'run');
SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'passenger1', true);
SELECT request_booking(:'run', :'a', :'b') AS booking \gset
SELECT start_wallet_top_up(1000, :'booking') AS top_up \gset
RESET ROLE;
UPDATE bookings SET hold_expires_at = clock_timestamp() - interval '1 second' WHERE id = :'booking';
SET LOCAL ROLE ev_ferry_payment_worker;
SELECT record_successful_top_up(:'top_up', 'test-event', 'test-reference', 1000);
SELECT record_successful_top_up(:'top_up', 'test-event', 'test-reference', 1000);
SELECT record_successful_top_up(:'top_up', 'test-event-2', 'test-reference', 1000);
RESET ROLE;

DO $$
BEGIN
  IF (SELECT count(*) FROM wallet_entries) <> 2
     OR (SELECT balance FROM rider_wallets) <> 500
     OR (SELECT status FROM bookings) <> 'confirmed' THEN
    RAISE EXCEPTION 'Late top-up did not settle exactly once';
  END IF;
  IF has_function_privilege('ev_ferry_api', 'ev_ferry.record_successful_top_up(uuid,text,text,ev_ferry.mmk_amount)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Runtime can assert unverified KPay success';
  END IF;
  IF (SELECT array_agg(amount ORDER BY n) FROM unnest(ARRAY[4,5,10,11]) n JOIN fare_tiers ON stops @> n)
      <> ARRAY[500,1000,1000,1500]::bigint[]::mmk_amount[] THEN
    RAISE EXCEPTION 'Fare boundaries incorrect';
  END IF;
END
$$;

SET LOCAL ROLE ev_ferry_api;
SELECT set_config('ev_ferry.account_id', :'dispatcher', true);
SELECT cancel_departure(:'run');
SELECT cancel_departure(:'run');
SELECT set_config('ev_ferry.account_id', :'administrator', true);
SELECT generate_company_invoices('2026-01-01');
SELECT generate_company_invoices('2026-01-01');
SELECT id AS invoice FROM company_invoices \gset
SELECT record_company_payment(:'invoice', 100000, 'TEST-BANK-REFERENCE', '2026-01-01');
SELECT record_company_payment(:'invoice', 100000, 'TEST-BANK-REFERENCE', '2026-01-01');
RESET ROLE;

DO $$
BEGIN
  IF (SELECT count(*) FROM wallet_entries WHERE kind = 'fare_credit') <> 1
     OR (SELECT balance FROM rider_wallets) <> 1000
     OR (SELECT count(*) FROM company_invoices WHERE paid_at IS NOT NULL) <> 1
     OR (SELECT count(*) FROM company_invoice_payments) <> 1 THEN
    RAISE EXCEPTION 'Cancellation or company billing retries failed';
  END IF;
END
$$;
ROLLBACK;
