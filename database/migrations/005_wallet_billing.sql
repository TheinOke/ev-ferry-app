DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ev_ferry_payment_worker') THEN
    CREATE ROLE ev_ferry_payment_worker NOLOGIN;
  END IF;
END
$$;
GRANT USAGE ON SCHEMA ev_ferry TO ev_ferry_payment_worker;

SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path = ev_ferry, pg_catalog;

CREATE TABLE rider_wallets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rider_id uuid NOT NULL UNIQUE REFERENCES riders,
  balance mmk_amount NOT NULL DEFAULT 0
);
CREATE TABLE wallet_top_ups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id uuid NOT NULL REFERENCES rider_wallets,
  checkout_booking_id uuid REFERENCES bookings,
  amount mmk_amount NOT NULL CHECK (amount > 0),
  provider_reference text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  credited_at timestamptz,
  CHECK (credited_at IS NULL OR provider_reference IS NOT NULL)
);
CREATE INDEX wallet_top_ups_history ON wallet_top_ups (wallet_id, created_at DESC);
CREATE TABLE top_up_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  top_up_id uuid NOT NULL REFERENCES wallet_top_ups,
  provider_event_id text NOT NULL UNIQUE CHECK (btrim(provider_event_id) <> ''),
  provider_reference text NOT NULL CHECK (btrim(provider_reference) <> ''),
  amount mmk_amount NOT NULL,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX top_up_events_attempt ON top_up_events (top_up_id);

CREATE TYPE overrun_status AS ENUM ('pending', 'disputed', 'collected', 'waived');
CREATE TABLE overrun_charges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL UNIQUE REFERENCES rides,
  fare_schedule_id uuid NOT NULL REFERENCES fare_schedules,
  rider_id uuid NOT NULL REFERENCES riders,
  amount mmk_amount NOT NULL,
  status overrun_status NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (amount > 0 OR status = 'waived')
);
CREATE INDEX overrun_rider_pending ON overrun_charges (rider_id, status, id);
CREATE TABLE charge_disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  overrun_charge_id uuid NOT NULL REFERENCES overrun_charges,
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  opened_at timestamptz NOT NULL DEFAULT now(),
  reviewer_account_id uuid REFERENCES accounts,
  resolved_at timestamptz,
  decision text,
  CHECK ((resolved_at IS NULL AND reviewer_account_id IS NULL AND decision IS NULL)
         OR (resolved_at IS NOT NULL AND reviewer_account_id IS NOT NULL AND decision IS NOT NULL))
);
CREATE UNIQUE INDEX charge_disputes_one_open ON charge_disputes (overrun_charge_id) WHERE resolved_at IS NULL;
CREATE INDEX charge_disputes_queue ON charge_disputes (opened_at) WHERE resolved_at IS NULL;

CREATE TYPE wallet_entry_kind AS ENUM ('top_up', 'fare', 'overrun', 'fare_credit', 'overrun_credit');
CREATE TABLE wallet_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id uuid NOT NULL REFERENCES rider_wallets,
  kind wallet_entry_kind NOT NULL,
  amount bigint NOT NULL CHECK (amount <> 0),
  top_up_id uuid REFERENCES wallet_top_ups,
  booking_id uuid REFERENCES bookings,
  overrun_charge_id uuid REFERENCES overrun_charges,
  reverses_entry_id uuid REFERENCES wallet_entries,
  posted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (
    (kind = 'top_up' AND amount > 0 AND top_up_id IS NOT NULL AND num_nonnulls(booking_id, overrun_charge_id, reverses_entry_id) = 0)
    OR (kind = 'fare' AND amount < 0 AND booking_id IS NOT NULL AND num_nonnulls(top_up_id, overrun_charge_id, reverses_entry_id) = 0)
    OR (kind = 'overrun' AND amount < 0 AND booking_id IS NOT NULL AND overrun_charge_id IS NOT NULL AND num_nonnulls(top_up_id, reverses_entry_id) = 0)
    OR (kind = 'fare_credit' AND amount > 0 AND booking_id IS NOT NULL AND reverses_entry_id IS NOT NULL AND num_nonnulls(top_up_id, overrun_charge_id) = 0)
    OR (kind = 'overrun_credit' AND amount > 0 AND overrun_charge_id IS NOT NULL AND reverses_entry_id IS NOT NULL AND top_up_id IS NULL)
  )
);
CREATE INDEX wallet_entries_history ON wallet_entries (wallet_id, posted_at DESC);
CREATE UNIQUE INDEX wallet_entries_single_topup ON wallet_entries (top_up_id) WHERE kind = 'top_up';
CREATE UNIQUE INDEX wallet_entries_single_fare ON wallet_entries (booking_id, kind) WHERE kind IN ('fare', 'fare_credit');
CREATE UNIQUE INDEX wallet_entries_single_overrun ON wallet_entries (overrun_charge_id) WHERE kind = 'overrun';
CREATE INDEX wallet_entries_reversals ON wallet_entries (reverses_entry_id) WHERE reverses_entry_id IS NOT NULL;

CREATE FUNCTION post_wallet_entry() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, ev_ferry
AS $$
BEGIN
  UPDATE rider_wallets SET balance = balance + NEW.amount WHERE id = NEW.wallet_id AND balance + NEW.amount >= 0;
  IF NOT FOUND THEN RAISE EXCEPTION 'Insufficient wallet balance'; END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER wallet_entry_updates_balance AFTER INSERT ON wallet_entries FOR EACH ROW EXECUTE FUNCTION post_wallet_entry();

CREATE FUNCTION forbid_financial_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$ BEGIN RAISE EXCEPTION 'Posted financial records are append-only'; END $$;
CREATE TRIGGER wallet_entries_append_only BEFORE UPDATE OR DELETE ON wallet_entries
FOR EACH ROW EXECUTE FUNCTION forbid_financial_revision();

CREATE FUNCTION settle_wallet_booking(booking uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE b bookings; run departures; a departure_stops; z departure_stops;
  wallet rider_wallets; charges uuid[]; extra bigint; run_id uuid;
BEGIN
  SELECT departure_id INTO STRICT run_id FROM bookings WHERE id = booking;
  run := lock_departure(run_id);
  SELECT * INTO STRICT b FROM bookings WHERE id = booking FOR UPDATE;
  IF b.sponsoring_membership_id IS NOT NULL OR b.departure_id <> run_id THEN RETURN false; END IF;
  IF b.status = 'confirmed' THEN RETURN true; END IF;
  IF b.status NOT IN ('held', 'expired') THEN RETURN false; END IF;
  SELECT * INTO STRICT a FROM departure_stops WHERE id = b.pickup_departure_stop_id;
  SELECT * INTO STRICT z FROM departure_stops WHERE id = b.dropoff_departure_stop_id;
  IF run.status NOT IN ('published', 'running') OR a.skipped_at IS NOT NULL OR z.skipped_at IS NOT NULL
     OR a.departed_at IS NOT NULL OR a.position >= z.position
     OR NOT coalesce(has_segment_capacity(b.seat_allocation_id, a.position, z.position, b.id), false) THEN
    UPDATE bookings SET status = 'expired' WHERE id = booking;
    RETURN false;
  END IF;
  SELECT * INTO wallet FROM rider_wallets WHERE rider_id = b.rider_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT array_agg(id), coalesce(sum(amount), 0) INTO charges, extra FROM (
    SELECT id, amount FROM overrun_charges WHERE rider_id = b.rider_id AND status = 'pending' ORDER BY id FOR UPDATE
  ) due;
  IF wallet.balance < b.quoted_fare + extra THEN RETURN false; END IF;
  IF b.quoted_fare > 0 THEN
    INSERT INTO wallet_entries (wallet_id, booking_id, kind, amount)
    VALUES (wallet.id, booking, 'fare', -b.quoted_fare);
  END IF;
  INSERT INTO wallet_entries (wallet_id, booking_id, kind, amount, overrun_charge_id)
  SELECT wallet.id, booking, 'overrun', -amount, id FROM overrun_charges WHERE id = ANY(charges);
  UPDATE overrun_charges SET status = 'collected' WHERE id = ANY(charges);
  UPDATE bookings SET status = 'confirmed' WHERE id = booking;
  RETURN true;
END
$$;

CREATE FUNCTION pay_booking(booking uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM bookings WHERE id = booking AND rider_id = own_rider()) THEN
    RAISE insufficient_privilege;
  END IF;
  RETURN settle_wallet_booking(booking);
END
$$;

CREATE FUNCTION start_wallet_top_up(total mmk_amount, booking uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE rider uuid := own_rider(); wallet_id uuid; result uuid;
BEGIN
  IF rider IS NULL OR (booking IS NOT NULL AND NOT EXISTS (
    SELECT FROM bookings WHERE id = booking AND rider_id = rider AND status = 'held'
      AND hold_expires_at > clock_timestamp() AND sponsoring_membership_id IS NULL
  )) THEN RAISE insufficient_privilege; END IF;
  INSERT INTO rider_wallets (rider_id) VALUES (rider) ON CONFLICT (rider_id) DO NOTHING;
  SELECT id INTO STRICT wallet_id FROM rider_wallets WHERE rider_id = rider;
  INSERT INTO wallet_top_ups (wallet_id, checkout_booking_id, amount) VALUES (wallet_id, booking, total)
  RETURNING id INTO result;
  RETURN result;
END
$$;

-- Only an integration worker may submit a payment it has independently verified.
CREATE FUNCTION record_successful_top_up(attempt uuid, event_key text, provider_ref text, paid mmk_amount) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE topup wallet_top_ups; run_id uuid; prior top_up_events;
BEGIN
  SELECT * INTO STRICT topup FROM wallet_top_ups WHERE id = attempt FOR UPDATE;
  IF topup.amount <> paid OR (topup.provider_reference IS NOT NULL AND topup.provider_reference <> provider_ref) THEN
    RAISE EXCEPTION 'Provider payment does not match the top-up';
  END IF;
  INSERT INTO top_up_events (top_up_id, provider_event_id, provider_reference, amount)
  VALUES (attempt, event_key, provider_ref, paid) ON CONFLICT (provider_event_id) DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO STRICT prior FROM top_up_events WHERE provider_event_id = event_key;
    IF prior.top_up_id <> attempt OR prior.provider_reference <> provider_ref OR prior.amount <> paid THEN
      RAISE EXCEPTION 'Provider event belongs to a different payment';
    END IF;
    RETURN;
  END IF;
  IF topup.credited_at IS NOT NULL THEN RETURN; END IF;
  IF topup.checkout_booking_id IS NOT NULL THEN
    SELECT departure_id INTO STRICT run_id FROM bookings WHERE id = topup.checkout_booking_id;
    PERFORM lock_departure(run_id);
  END IF;
  UPDATE wallet_top_ups SET provider_reference = provider_ref, credited_at = clock_timestamp() WHERE id = attempt;
  INSERT INTO wallet_entries (wallet_id, top_up_id, kind, amount)
  VALUES (topup.wallet_id, attempt, 'top_up', paid);
  IF topup.checkout_booking_id IS NOT NULL THEN PERFORM settle_wallet_booking(topup.checkout_booking_id); END IF;
END
$$;

CREATE FUNCTION price_overrun(trip rides, exit_stop uuid) RETURNS mmk_amount
LANGUAGE sql STABLE SET search_path = pg_catalog, ev_ferry
AS $$
  SELECT CASE WHEN actual.position <= booked.position THEN 0
         ELSE greatest(0, f.amount - b.quoted_fare) END
  FROM bookings b
  JOIN departure_stops pickup ON pickup.id = trip.pickup_stop_id
  JOIN departure_stops booked ON booked.id = trip.booked_dropoff_stop_id
  JOIN departure_stops actual ON actual.id = exit_stop
  JOIN fare_tiers f ON f.fare_schedule_id = b.fare_schedule_id AND f.stops @> (
    SELECT count(*)::integer FROM departure_stops s
    WHERE s.departure_id = trip.departure_id AND s.position > pickup.position
      AND s.position <= actual.position AND s.skipped_at IS NULL
  )
  WHERE b.id = trip.booking_id AND b.sponsoring_membership_id IS NULL
$$;

CREATE FUNCTION assess_overrun() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE difference mmk_amount; schedule uuid;
BEGIN
  difference := price_overrun(NEW, NEW.actual_dropoff_stop_id);
  IF coalesce(difference, 0) > 0 THEN
    SELECT fare_schedule_id INTO STRICT schedule FROM bookings WHERE id = NEW.booking_id;
    INSERT INTO overrun_charges (ride_id, fare_schedule_id, rider_id, amount)
    VALUES (NEW.id, schedule, NEW.rider_id, difference) ON CONFLICT (ride_id) DO NOTHING;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER rides_assess_overrun AFTER UPDATE OF actual_dropoff_stop_id ON rides
FOR EACH ROW WHEN (NEW.actual_dropoff_stop_id IS NOT NULL) EXECUTE FUNCTION assess_overrun();

CREATE FUNCTION dispute_charge(charge uuid, explanation text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE result uuid;
BEGIN
  UPDATE overrun_charges SET status = 'disputed' WHERE id = charge AND rider_id = own_rider()
    AND status IN ('pending', 'collected');
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  INSERT INTO charge_disputes (overrun_charge_id, reason) VALUES (charge, explanation) RETURNING id INTO result;
  RETURN result;
END
$$;

CREATE FUNCTION cancel_departure(run uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE trip departures;
BEGIN
  IF NOT is_dispatch() THEN RAISE insufficient_privilege; END IF;
  trip := lock_departure(run);
  IF trip.status = 'cancelled' THEN RETURN; END IF;
  IF trip.status NOT IN ('draft', 'published') THEN RAISE EXCEPTION 'Only unstarted departures can be cancelled'; END IF;
  PERFORM w.id FROM rider_wallets w
  WHERE EXISTS (
    SELECT FROM wallet_entries e JOIN bookings b ON b.id = e.booking_id
    WHERE e.wallet_id = w.id AND e.kind = 'fare' AND b.departure_id = run AND b.status = 'confirmed'
  ) ORDER BY w.id FOR UPDATE;
  INSERT INTO wallet_entries (wallet_id, booking_id, kind, amount, reverses_entry_id)
  SELECT e.wallet_id, e.booking_id, 'fare_credit', -e.amount, e.id
  FROM wallet_entries e JOIN bookings b ON b.id = e.booking_id
  WHERE e.kind = 'fare' AND b.departure_id = run AND b.status = 'confirmed';
  UPDATE booking_change_offers SET status = 'withdrawn', responded_at = clock_timestamp()
  WHERE status = 'pending' AND (original_departure_id = run OR proposed_departure_id = run);
  UPDATE bookings SET status = 'cancelled' WHERE departure_id = run AND status IN ('held', 'confirmed', 'expired');
  UPDATE departure_assignments SET superseded_at = clock_timestamp() WHERE departure_id = run AND superseded_at IS NULL;
  UPDATE departures SET status = 'cancelled' WHERE id = run;
END
$$;

CREATE TABLE company_billing_agreements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies,
  effective daterange NOT NULL CHECK (NOT isempty(effective) AND NOT lower_inf(effective)),
  monthly_fee mmk_amount NOT NULL,
  UNIQUE (id, company_id),
  EXCLUDE USING gist (company_id WITH =, effective WITH &&)
);
CREATE TABLE company_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies,
  agreement_id uuid NOT NULL,
  service_month date NOT NULL CHECK (extract(day FROM service_month) = 1),
  fixed_fee mmk_amount NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  paid_at timestamptz,
  UNIQUE (company_id, service_month),
  FOREIGN KEY (agreement_id, company_id) REFERENCES company_billing_agreements (id, company_id)
);
CREATE TABLE company_invoice_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES company_invoices,
  recorded_by_account_id uuid NOT NULL REFERENCES accounts,
  amount mmk_amount NOT NULL CHECK (amount > 0),
  payment_reference text NOT NULL CHECK (btrim(payment_reference) <> ''),
  paid_on date NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (invoice_id, payment_reference)
);
CREATE TRIGGER company_payments_append_only BEFORE UPDATE OR DELETE ON company_invoice_payments
FOR EACH ROW EXECUTE FUNCTION forbid_financial_revision();

CREATE FUNCTION generate_company_invoices(month_start date) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE created integer;
BEGIN
  IF NOT has_role('root_admin') THEN RAISE insufficient_privilege; END IF;
  IF extract(day FROM month_start) <> 1 OR month_start > local_service_date() THEN
    RAISE EXCEPTION 'Invoice month must start on the first day and cannot be in the future';
  END IF;
  INSERT INTO company_invoices (company_id, agreement_id, service_month, fixed_fee, paid_at)
  SELECT a.company_id, a.id, month_start, a.monthly_fee,
         CASE WHEN a.monthly_fee = 0 THEN clock_timestamp() END
  FROM company_billing_agreements a JOIN companies c ON c.id = a.company_id
  WHERE a.effective @> month_start AND (c.retired_at IS NULL OR local_service_date(c.retired_at) > month_start)
  ON CONFLICT (company_id, service_month) DO NOTHING;
  GET DIAGNOSTICS created = ROW_COUNT;
  RETURN created;
END
$$;

CREATE FUNCTION record_company_payment(invoice uuid, total mmk_amount, reference text, paid_date date) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
DECLARE bill company_invoices; receipt company_invoice_payments; settled bigint; result uuid;
BEGIN
  IF NOT has_role('root_admin') THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO STRICT bill FROM company_invoices WHERE id = invoice FOR UPDATE;
  SELECT * INTO receipt FROM company_invoice_payments WHERE invoice_id = invoice AND payment_reference = reference;
  IF FOUND THEN
    IF receipt.amount <> total OR receipt.paid_on <> paid_date THEN RAISE EXCEPTION 'Reference already recorded with different details'; END IF;
    RETURN receipt.id;
  END IF;
  SELECT coalesce(sum(amount), 0) INTO settled FROM company_invoice_payments WHERE invoice_id = invoice;
  IF total + settled > bill.fixed_fee OR paid_date > local_service_date() THEN RAISE EXCEPTION 'Invalid company payment'; END IF;
  INSERT INTO company_invoice_payments (invoice_id, amount, payment_reference, paid_on, recorded_by_account_id)
  VALUES (invoice, total, reference, paid_date, actor_id()) RETURNING id INTO result;
  IF total + settled = bill.fixed_fee THEN UPDATE company_invoices SET paid_at = clock_timestamp() WHERE id = invoice; END IF;
  RETURN result;
END
$$;

ALTER TABLE rider_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallet_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallet_top_ups ENABLE ROW LEVEL SECURITY;
ALTER TABLE overrun_charges ENABLE ROW LEVEL SECURITY;
ALTER TABLE charge_disputes ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_billing_agreements ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_invoice_payments ENABLE ROW LEVEL SECURITY;

CREATE POLICY wallet_read ON rider_wallets FOR SELECT USING (rider_id = own_rider() OR has_role('root_admin'));
CREATE POLICY entries_read ON wallet_entries FOR SELECT USING (EXISTS (SELECT FROM rider_wallets WHERE id = wallet_id));
CREATE POLICY topup_read ON wallet_top_ups FOR SELECT USING (EXISTS (SELECT FROM rider_wallets WHERE id = wallet_id));
CREATE POLICY overrun_read ON overrun_charges FOR SELECT USING (rider_id = own_rider() OR is_dispatch());
CREATE POLICY dispute_read ON charge_disputes FOR SELECT USING (EXISTS (SELECT FROM overrun_charges WHERE id = overrun_charge_id));
CREATE POLICY agreements_read ON company_billing_agreements FOR SELECT USING (can_read_company(company_id));
CREATE POLICY invoices_read ON company_invoices FOR SELECT USING (can_read_company(company_id));
CREATE POLICY invoice_payments_read ON company_invoice_payments FOR SELECT USING (EXISTS (
  SELECT FROM company_invoices WHERE id = invoice_id
));

GRANT SELECT ON rider_wallets, wallet_entries, wallet_top_ups, overrun_charges, charge_disputes,
  company_billing_agreements, company_invoices, company_invoice_payments TO ev_ferry_runtime;
GRANT EXECUTE ON FUNCTION pay_booking(uuid), start_wallet_top_up(mmk_amount, uuid), dispute_charge(uuid, text),
  cancel_departure(uuid), generate_company_invoices(date), record_company_payment(uuid, mmk_amount, text, date)
TO ev_ferry_runtime;
GRANT EXECUTE ON FUNCTION record_successful_top_up(uuid, text, text, mmk_amount) TO ev_ferry_payment_worker;
