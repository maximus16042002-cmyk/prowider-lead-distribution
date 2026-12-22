-- Prowider lead distribution: tables and rules enforced by PostgreSQL itself.
-- Safe to run again: everything uses IF NOT EXISTS / OR REPLACE.

CREATE TABLE IF NOT EXISTS services (
  id    smallint PRIMARY KEY,
  name  text NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS providers (
  id             smallint PRIMARY KEY,
  name           text NOT NULL UNIQUE,
  email          text NOT NULL,
  is_active      boolean NOT NULL DEFAULT true,
  monthly_quota  integer NOT NULL DEFAULT 10 CHECK (monthly_quota >= 0)
);

CREATE TABLE IF NOT EXISTS provider_services (
  provider_id  smallint NOT NULL REFERENCES providers(id),
  service_id   smallint NOT NULL REFERENCES services(id),
  PRIMARY KEY (provider_id, service_id)
);

-- Who gets the leads of each service.
--   mandatory: gets every lead of the service
--   rotation:  shares the remaining places, in order of "position"
-- The foreign key means a rule can only name a provider who offers the service.
CREATE TABLE IF NOT EXISTS allocation_rules (
  service_id   smallint NOT NULL,
  provider_id  smallint NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('mandatory', 'rotation')),
  position     smallint NOT NULL,
  PRIMARY KEY (service_id, provider_id),
  UNIQUE (service_id, kind, position),
  FOREIGN KEY (provider_id, service_id) REFERENCES provider_services (provider_id, service_id)
);

-- Where each service's rotation stopped. Stored here so a restart does not lose it.
CREATE TABLE IF NOT EXISTS rotation_state (
  service_id     smallint PRIMARY KEY REFERENCES services(id),
  last_position  smallint NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS leads (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_name   text NOT NULL,
  mobile          text NOT NULL CHECK (mobile ~ '^[6-9][0-9]{9}$'),
  city            text NOT NULL,
  service_id      smallint NOT NULL REFERENCES services(id),
  description     text NOT NULL,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'allocated')),
  pending_reason  text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  allocated_at    timestamptz,
  -- The duplicate enquiry rule.
  CONSTRAINT leads_mobile_service_unique UNIQUE (mobile, service_id)
);
CREATE INDEX IF NOT EXISTS leads_pending_idx ON leads (id) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS lead_assignments (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lead_id      bigint NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  provider_id  smallint NOT NULL REFERENCES providers(id),
  slot         smallint NOT NULL CHECK (slot BETWEEN 1 AND 3),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lead_id, provider_id),  -- a provider never gets the same lead twice
  UNIQUE (lead_id, slot)          -- never more than three providers
);
CREATE INDEX IF NOT EXISTS lead_assignments_provider_idx ON lead_assignments (provider_id, id DESC);

-- First day of the current month in India, used as the quota period.
CREATE OR REPLACE FUNCTION current_month() RETURNS date LANGUAGE sql STABLE AS
$$ SELECT date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')::date $$;

-- One row per provider per calendar month.
CREATE TABLE IF NOT EXISTS provider_quota (
  provider_id  smallint NOT NULL REFERENCES providers(id),
  month        date NOT NULL,
  quota        integer NOT NULL,
  used         integer NOT NULL DEFAULT 0,
  PRIMARY KEY (provider_id, month),
  CONSTRAINT provider_quota_not_exceeded CHECK (used >= 0 AND used <= quota)
);

-- An "allocated" lead must have exactly three assignments and a "pending" one none.
-- Checked when the transaction commits, so a half-finished allocation cannot be saved.
CREATE OR REPLACE FUNCTION check_lead_is_complete() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  the_lead  bigint := CASE WHEN TG_TABLE_NAME = 'leads' THEN (to_jsonb(NEW)->>'id')::bigint
                           ELSE (COALESCE(to_jsonb(NEW), to_jsonb(OLD))->>'lead_id')::bigint END;
  the_status text;
  assigned   integer;
BEGIN
  SELECT status INTO the_status FROM leads WHERE id = the_lead;
  IF NOT FOUND THEN RETURN NULL; END IF;  -- the lead was deleted
  SELECT count(*) INTO assigned FROM lead_assignments WHERE lead_id = the_lead;
  IF assigned <> (CASE the_status WHEN 'allocated' THEN 3 ELSE 0 END) THEN
    RAISE EXCEPTION 'lead % is % but has % assignments', the_lead, the_status, assigned
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS leads_complete ON leads;
CREATE CONSTRAINT TRIGGER leads_complete AFTER INSERT OR UPDATE ON leads
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_lead_is_complete();
DROP TRIGGER IF EXISTS assignments_complete ON lead_assignments;
CREATE CONSTRAINT TRIGGER assignments_complete AFTER INSERT OR UPDATE OR DELETE ON lead_assignments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_lead_is_complete();

-- One email per assignment. The row is written in the same transaction as the
-- assignment, and the email is sent afterwards, so a failed email cannot lose a lead.
CREATE TABLE IF NOT EXISTS notifications (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id  bigint NOT NULL UNIQUE REFERENCES lead_assignments(id) ON DELETE CASCADE,
  status         text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed')),
  attempts       integer NOT NULL DEFAULT 0,
  last_error     text,
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_unsent_idx ON notifications (id) WHERE status <> 'sent';

CREATE TABLE IF NOT EXISTS subscriptions (
  provider_id   smallint PRIMARY KEY REFERENCES providers(id),
  status        text NOT NULL DEFAULT 'inactive' CHECK (status IN ('inactive', 'active')),
  activated_at  timestamptz
);

CREATE TABLE IF NOT EXISTS payments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id   smallint NOT NULL REFERENCES providers(id),
  amount_paise  integer NOT NULL CHECK (amount_paise > 0),
  currency      text NOT NULL DEFAULT 'INR',
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed')),
  failure_reason text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
-- At most one open payment per provider, so clicking Subscribe twice is harmless.
CREATE UNIQUE INDEX IF NOT EXISTS payments_one_pending ON payments (provider_id) WHERE status = 'pending';

-- Events we accepted. The primary key is what makes a repeated webhook harmless.
CREATE TABLE IF NOT EXISTS payment_events (
  event_id     text PRIMARY KEY,
  payment_id   uuid NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  type         text NOT NULL,
  outcome      text NOT NULL,
  payload      jsonb NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now()
);

-- Every webhook call, including the ones we refused.
CREATE TABLE IF NOT EXISTS webhook_log (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id     text,
  result       text NOT NULL,
  http_status  smallint NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app_settings (
  id                    boolean PRIMARY KEY DEFAULT true CHECK (id),
  fail_notifications    boolean NOT NULL DEFAULT false
);
