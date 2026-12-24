SET LOCAL ROLE ev_ferry_owner;
SET LOCAL search_path = ev_ferry, pg_catalog;

ALTER TABLE lines ADD COLUMN description text;
GRANT INSERT (description), UPDATE (description) ON lines TO ev_ferry_runtime;

CREATE FUNCTION guard_line_retirement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
BEGIN
  IF EXISTS (
    SELECT FROM route_patterns p JOIN service_windows w ON w.id = p.service_window_id
    WHERE w.line_id = OLD.id AND p.retired_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Retire the active routes before retiring this line'
      USING ERRCODE = '23514', CONSTRAINT = 'line_has_active_routes';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER line_retirement_guard BEFORE UPDATE OF retired_at ON lines
FOR EACH ROW WHEN (OLD.retired_at IS NULL AND NEW.retired_at IS NOT NULL)
EXECUTE FUNCTION guard_line_retirement();

-- Serialize route creation/reactivation with retirement of its parent line.
CREATE FUNCTION guard_active_route_line() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, ev_ferry
AS $$
BEGIN
  IF NEW.retired_at IS NULL THEN
    PERFORM FROM lines l JOIN service_windows w ON w.line_id = l.id
    WHERE w.id = NEW.service_window_id AND l.retired_at IS NULL FOR SHARE OF l;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'An active route requires an active line'
        USING ERRCODE = '23514', CONSTRAINT = 'route_requires_active_line';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER active_route_line_guard BEFORE INSERT OR UPDATE OF service_window_id, retired_at ON route_patterns
FOR EACH ROW EXECUTE FUNCTION guard_active_route_line();
