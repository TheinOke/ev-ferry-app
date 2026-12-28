SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path = ev_ferry, pg_catalog;

CREATE INDEX admin_audit_events_recent ON admin_audit_events (occurred_at DESC, id DESC);
