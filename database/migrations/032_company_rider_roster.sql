SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path=ev_ferry,pg_catalog;

ALTER TABLE company_ferry_memberships
 ADD COLUMN employee_name text CHECK(employee_name IS NULL OR btrim(employee_name)<>''),
 ADD COLUMN registered_at timestamptz,
 ADD COLUMN registered_by_account_id uuid REFERENCES accounts;
ALTER TABLE company_ferry_memberships ALTER COLUMN registered_at SET DEFAULT clock_timestamp();
ALTER TABLE rider_identity_challenges ADD COLUMN company_membership_id uuid REFERENCES company_ferry_memberships;
CREATE TABLE company_membership_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), membership_id uuid NOT NULL REFERENCES company_ferry_memberships,
 actor_account_id uuid REFERENCES accounts,
 event_type text NOT NULL CHECK(event_type IN ('registered','employee_updated','pending_phone_corrected','linked',
  'effective_dates_changed','ended','cancelled','linked_phone_changed')),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(), reason text,
 previous_effective daterange, new_effective daterange, change_summary jsonb,
 identity_challenge_id uuid REFERENCES rider_identity_challenges
);
ALTER TABLE company_membership_events ENABLE ROW LEVEL SECURITY;
CREATE INDEX company_membership_events_history ON company_membership_events(membership_id,occurred_at DESC,id DESC);
CREATE INDEX company_roster_effective ON company_ferry_memberships(company_id,lower(effective),id) WHERE cancelled_at IS NULL;
CREATE INDEX company_roster_registered ON company_ferry_memberships(company_id,registered_at DESC,id);
CREATE INDEX company_sponsored_bookings ON bookings(sponsoring_membership_id,departure_id) WHERE sponsoring_membership_id IS NOT NULL;
CREATE FUNCTION forbid_company_membership_event_revision() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog
 AS $$ BEGIN RAISE EXCEPTION 'Company enrollment history is append-only'; END $$;
CREATE TRIGGER company_membership_history_guard BEFORE UPDATE OR DELETE ON company_membership_events
 FOR EACH ROW EXECUTE FUNCTION forbid_company_membership_event_revision();

CREATE FUNCTION roster_company_writable(company uuid) RETURNS boolean LANGUAGE sql STABLE
 SET search_path=pg_catalog,ev_ferry AS $$ SELECT can_manage_company(company) $$;
CREATE FUNCTION roster_membership_current_or_future(m company_ferry_memberships) RETURNS boolean LANGUAGE sql STABLE
 SET search_path=pg_catalog,ev_ferry AS $$
 SELECT m.cancelled_at IS NULL AND m.effective && daterange(local_service_date(),NULL,'[)')
$$;
CREATE FUNCTION company_membership_json(m company_ferry_memberships) RETURNS jsonb LANGUAGE sql STABLE
 SET search_path=pg_catalog,ev_ferry AS $$
 SELECT jsonb_build_object('membershipId',m.id,'companyId',m.company_id,'companyName',c.name,'riderId',m.rider_id,
 'employeeName',coalesce(m.employee_name,CASE WHEN roster_membership_current_or_future(m) THEN a.display_name END,'Name not provided'),
 'phone',CASE WHEN roster_membership_current_or_future(m) AND a.phone_verified_at IS NOT NULL THEN a.phone ELSE m.registered_phone END,
 'startsOn',lower(m.effective),'lastServiceDay',CASE WHEN upper_inf(m.effective) THEN NULL ELSE upper(m.effective)-1 END,
 'enrollmentStatus',CASE WHEN m.cancelled_at IS NOT NULL THEN 'cancelled' WHEN m.effective @> local_service_date() THEN 'active'
 WHEN lower(m.effective)>local_service_date() THEN 'upcoming' ELSE 'ended' END,
 'onboardingStatus',CASE WHEN m.rider_id IS NULL THEN 'pending_verification'
 WHEN roster_membership_current_or_future(m) AND (a.disabled_at IS NOT NULL OR a.retired_at IS NOT NULL OR r.retired_at IS NOT NULL)
 THEN 'account_unavailable' ELSE 'linked' END,
 'registeredAt',m.registered_at,'linkedAt',m.linked_at,'offPeakApproved',m.off_peak_approved,
 'companyRetired',c.retired_at IS NOT NULL,'cancelledAt',m.cancelled_at)
 FROM companies c LEFT JOIN riders r ON r.id=m.rider_id LEFT JOIN accounts a ON a.id=r.account_id
 WHERE c.id=m.company_id
$$;
CREATE FUNCTION company_roster_records(company uuid) RETURNS TABLE (id uuid,profile jsonb) LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF NOT can_read_company(company) THEN RAISE insufficient_privilege; END IF;
 RETURN QUERY SELECT m.id,company_membership_json(m) FROM company_ferry_memberships m WHERE m.company_id=company;
 END $$;
CREATE FUNCTION company_roster_member(company uuid,membership uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF NOT can_read_company(company) THEN RAISE insufficient_privilege; END IF;
 RETURN (SELECT company_membership_json(m) FROM company_ferry_memberships m WHERE m.company_id=company AND m.id=membership);
 END $$;
CREATE FUNCTION company_roster_history(company uuid,membership uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF NOT can_read_company(company) THEN RAISE insufficient_privilege; END IF;
 IF NOT EXISTS(SELECT FROM company_ferry_memberships WHERE company_id=company AND id=membership) THEN RETURN NULL; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'eventType',e.event_type,'actorAccountId',e.actor_account_id,
 'actorName',CASE WHEN e.event_type='linked' THEN 'Rider' ELSE coalesce(a.display_name,'System') END,
 'occurredAt',e.occurred_at,'reason',e.reason,'previousEffective',e.previous_effective::text,
 'newEffective',e.new_effective::text,'changeSummary',e.change_summary) ORDER BY e.occurred_at DESC,e.id DESC)
 FROM company_membership_events e LEFT JOIN accounts a ON a.id=e.actor_account_id WHERE e.membership_id=membership),'[]'::jsonb);
 END $$;

-- Derive identity by current account phone, rather than a linked row's historical registration number.
CREATE FUNCTION company_enrollment_conflicts(membership uuid,number phone_e164,passenger uuid,dates daterange) RETURNS boolean
 LANGUAGE sql STABLE SET search_path=pg_catalog,ev_ferry AS $$
 SELECT EXISTS(SELECT FROM company_ferry_memberships m JOIN companies c ON c.id=m.company_id
 LEFT JOIN riders r ON r.id=m.rider_id LEFT JOIN accounts a ON a.id=r.account_id
 WHERE (membership IS NULL OR m.id<>membership) AND m.cancelled_at IS NULL AND c.retired_at IS NULL AND m.effective && dates
 AND (m.rider_id=passenger OR (m.rider_id IS NULL AND m.registered_phone=number)
 OR (m.rider_id IS NOT NULL AND a.phone=number AND a.retired_at IS NULL)))
$$;
CREATE FUNCTION guard_cross_company_enrollment() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE number phone_e164; passenger uuid;
 BEGIN
 IF NEW.cancelled_at IS NOT NULL THEN RETURN NEW; END IF;
 PERFORM lock_rider_identity();
 number:=NEW.registered_phone; passenger:=NEW.rider_id;
 IF passenger IS NOT NULL THEN
   SELECT a.phone INTO number FROM riders r JOIN accounts a ON a.id=r.account_id WHERE r.id=passenger;
 ELSE
   SELECT r.id INTO passenger FROM riders r JOIN accounts a ON a.id=r.account_id WHERE a.phone=number AND a.retired_at IS NULL AND r.retired_at IS NULL;
 END IF;
 IF company_enrollment_conflicts(NEW.id,number,passenger,NEW.effective) THEN
   RAISE EXCEPTION 'An overlapping company enrollment already exists' USING ERRCODE='23P01',CONSTRAINT='company_enrollment_conflict';
 END IF;
 RETURN NEW;
 END $$;
CREATE TRIGGER company_roster_overlap_guard BEFORE INSERT OR UPDATE OF rider_id,registered_phone,effective,cancelled_at
 ON company_ferry_memberships FOR EACH ROW EXECUTE FUNCTION guard_cross_company_enrollment();

CREATE FUNCTION record_company_membership_event() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE actor uuid:=actor_id(); why text:=nullif(current_setting('ev_ferry.roster_reason',true),'');
 BEGIN
 IF TG_OP='INSERT' THEN
   INSERT INTO company_membership_events(membership_id,actor_account_id,event_type,new_effective)
   VALUES(NEW.id,coalesce(actor,NEW.registered_by_account_id),'registered',NEW.effective);
   IF NEW.rider_id IS NOT NULL THEN
     INSERT INTO company_membership_events(membership_id,actor_account_id,event_type) VALUES(NEW.id,actor,'linked');
   END IF;
   RETURN NULL;
 END IF;
 IF OLD.rider_id IS NULL AND NEW.rider_id IS NOT NULL THEN
   INSERT INTO company_membership_events(membership_id,actor_account_id,event_type)
   VALUES(NEW.id,coalesce(actor,(SELECT account_id FROM riders WHERE id=NEW.rider_id)),'linked');
 END IF;
 IF NEW.employee_name IS DISTINCT FROM OLD.employee_name THEN
   INSERT INTO company_membership_events(membership_id,actor_account_id,event_type,change_summary)
   VALUES(NEW.id,actor,'employee_updated',jsonb_build_object('employeeName',NEW.employee_name,'previousEmployeeName',OLD.employee_name));
 END IF;
 IF NEW.registered_phone IS DISTINCT FROM OLD.registered_phone THEN
   INSERT INTO company_membership_events(membership_id,actor_account_id,event_type,reason,change_summary)
   VALUES(NEW.id,actor,'pending_phone_corrected',why,jsonb_build_object('phoneSuffix',right(NEW.registered_phone::text,4)));
 END IF;
 IF NEW.effective IS DISTINCT FROM OLD.effective THEN
   INSERT INTO company_membership_events(membership_id,actor_account_id,event_type,reason,previous_effective,new_effective)
   VALUES(NEW.id,actor,CASE WHEN current_setting('ev_ferry.roster_end',true)='true' THEN 'ended' ELSE 'effective_dates_changed' END,
   why,OLD.effective,NEW.effective);
 END IF;
 IF OLD.cancelled_at IS NULL AND NEW.cancelled_at IS NOT NULL THEN
   INSERT INTO company_membership_events(membership_id,actor_account_id,event_type,reason,previous_effective)
   VALUES(NEW.id,actor,'cancelled',why,OLD.effective);
 END IF;
 RETURN NULL;
 END $$;
CREATE TRIGGER company_membership_event AFTER INSERT OR UPDATE ON company_ferry_memberships
 FOR EACH ROW EXECUTE FUNCTION record_company_membership_event();

CREATE FUNCTION lock_roster_company(company uuid) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,ev_ferry AS $$
 BEGIN
 IF NOT roster_company_writable(company) THEN RAISE insufficient_privilege; END IF;
 PERFORM lock_rider_identity();
 PERFORM FROM accounts WHERE id=actor_id() FOR SHARE;
 IF NOT roster_company_writable(company) THEN RAISE insufficient_privilege; END IF;
 PERFORM lock_active_company_for_service(company);
 END $$;
CREATE FUNCTION lock_roster_member(company uuid,membership uuid) RETURNS company_ferry_memberships LANGUAGE plpgsql
 SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE m company_ferry_memberships;
 BEGIN
 PERFORM lock_roster_company(company);
 SELECT * INTO m FROM company_ferry_memberships WHERE id=membership AND company_id=company;
 IF m.id IS NOT NULL THEN
   PERFORM FROM accounts a LEFT JOIN riders r ON r.account_id=a.id
   WHERE (r.id=m.rider_id OR (m.rider_id IS NULL AND a.phone=m.registered_phone AND a.retired_at IS NULL))
   ORDER BY a.id FOR UPDATE OF a;
   SELECT * INTO m FROM company_ferry_memberships WHERE id=membership AND company_id=company FOR UPDATE;
 END IF;
 RETURN m;
 END $$;
CREATE FUNCTION roster_effective_dates(start_day date,last_day date) RETURNS daterange LANGUAGE plpgsql IMMUTABLE
 SET search_path=pg_catalog AS $$
 BEGIN
 IF start_day IS NULL OR (last_day IS NOT NULL AND last_day<start_day) THEN RAISE invalid_parameter_value; END IF;
 RETURN daterange(start_day,last_day+1,'[)');
 END $$;
CREATE FUNCTION create_company_roster_member(company uuid,employee text,number phone_e164,start_day date,last_day date)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE m company_ferry_memberships; dates daterange;
 BEGIN
 PERFORM lock_roster_company(company);
 IF employee IS NULL OR btrim(employee)='' OR number IS NULL OR start_day IS NULL OR start_day<local_service_date() THEN RAISE invalid_parameter_value; END IF;
 dates:=roster_effective_dates(start_day,last_day);
 SELECT * INTO m FROM company_ferry_memberships WHERE company_id=company AND registered_phone=number
 AND rider_id IS NULL AND cancelled_at IS NULL AND effective=dates AND employee_name=btrim(employee);
 IF FOUND THEN RETURN company_membership_json(m); END IF;
 INSERT INTO company_ferry_memberships(company_id,employee_name,registered_phone,effective,registered_by_account_id)
 VALUES(company,btrim(employee),number,dates,actor_id()) RETURNING * INTO m;
 RETURN company_membership_json(m);
 END $$;
CREATE OR REPLACE FUNCTION register_ferry_member(company uuid,phone_number phone_e164,effective_dates daterange)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE result uuid;
 BEGIN
 PERFORM lock_roster_company(company);
 INSERT INTO company_ferry_memberships(company_id,registered_phone,effective,registered_by_account_id)
 VALUES(company,phone_number,effective_dates,actor_id()) RETURNING id INTO result;
 RETURN result;
 END $$;
CREATE FUNCTION correct_pending_roster_phone(company uuid,membership uuid,number phone_e164,why text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ev_ferry AS $$
 DECLARE m company_ferry_memberships;
 BEGIN
 m:=lock_roster_member(company,membership);
 IF m.id IS NULL THEN RETURN NULL; END IF;
 IF NOT roster_membership_current_or_future(m) OR m.rider_id IS NOT NULL THEN PERFORM schedule_conflict('Only unlinked current or upcoming enrollments can change registration phone'); END IF;
 IF number IS NULL OR why IS NULL OR btrim(why)='' THEN RAISE invalid_parameter_value; END IF;
 IF m.registered_phone=number THEN RETURN company_membership_json(m); END IF;
 PERFORM set_config('ev_ferry.roster_reason',btrim(why),true);
 UPDATE company_ferry_memberships SET registered_phone=number WHERE id=m.id RETURNING * INTO m;
 PERFORM set_config('ev_ferry.roster_reason','',true);
 RETURN company_membership_json(m);
 END $$;
GRANT EXECUTE ON FUNCTION company_roster_records(uuid),company_roster_member(uuid,uuid),company_roster_history(uuid,uuid),
 create_company_roster_member(uuid,text,phone_e164,date,date),correct_pending_roster_phone(uuid,uuid,phone_e164,text)
 TO ev_ferry_runtime;
