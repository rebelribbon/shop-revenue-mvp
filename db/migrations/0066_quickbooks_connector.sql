-- Prepared connector only: connecting never exports invoices or moves money.
CREATE TABLE app.quickbooks_connection (
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(), business_id uuid NOT NULL REFERENCES app.business(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 created_by_user_id uuid REFERENCES app."user"(id),
 realm_id text NOT NULL CHECK(realm_id ~ '^[0-9]{1,30}$'),
 environment text NOT NULL CHECK(environment IN ('sandbox','production')),
 company_name text NOT NULL, tokens_ciphertext text NOT NULL,
 expires_at timestamptz NOT NULL, refresh_expires_at timestamptz NOT NULL,
 last_verified_at timestamptz NOT NULL DEFAULT now(), disconnected_at timestamptz,
 refresh_lock_id uuid, refresh_lock_until timestamptz,
 UNIQUE(business_id,id), UNIQUE(business_id)
);
CREATE TABLE app.quickbooks_oauth_attempt (
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(), business_id uuid NOT NULL REFERENCES app.business(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 created_by_user_id uuid REFERENCES app."user"(id), owner_id uuid NOT NULL REFERENCES app."user"(id),
 state_hash text NOT NULL UNIQUE CHECK(state_hash ~ '^[a-f0-9]{64}$'),
 environment text NOT NULL CHECK(environment IN ('sandbox','production')),
 expires_at timestamptz NOT NULL, consumed_at timestamptz,
 UNIQUE(business_id,id),
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '10 minutes')
);
SELECT app.apply_tenant_rls('app.quickbooks_connection');
SELECT app.apply_tenant_rls('app.quickbooks_oauth_attempt');
GRANT SELECT,INSERT,UPDATE,DELETE ON app.quickbooks_connection,app.quickbooks_oauth_attempt TO app_user;
GRANT SELECT ON app.quickbooks_connection,app.quickbooks_oauth_attempt TO admin_user;
CREATE POLICY quickbooks_owner ON app.quickbooks_connection AS RESTRICTIVE FOR ALL TO app_user
 USING (app.current_actor_type()='user' AND EXISTS (
  SELECT 1 FROM app.membership m WHERE m.business_id=quickbooks_connection.business_id
  AND m.user_id=app.current_actor_id() AND m.role='owner' AND m.status='active'))
 WITH CHECK (app.current_actor_type()='user' AND EXISTS (
  SELECT 1 FROM app.membership m WHERE m.business_id=quickbooks_connection.business_id
  AND m.user_id=app.current_actor_id() AND m.role='owner' AND m.status='active'));
CREATE POLICY quickbooks_attempt_owner ON app.quickbooks_oauth_attempt AS RESTRICTIVE FOR ALL TO app_user
 USING (owner_id=app.current_actor_id() AND app.current_actor_type()='user' AND EXISTS (
  SELECT 1 FROM app.membership m WHERE m.business_id=quickbooks_oauth_attempt.business_id
  AND m.user_id=app.current_actor_id() AND m.role='owner' AND m.status='active'))
 WITH CHECK (owner_id=app.current_actor_id() AND app.current_actor_type()='user' AND EXISTS (
  SELECT 1 FROM app.membership m WHERE m.business_id=quickbooks_oauth_attempt.business_id
  AND m.user_id=app.current_actor_id() AND m.role='owner' AND m.status='active'));
CREATE FUNCTION app.guard_quickbooks_attempt() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,app AS $$
BEGIN
 IF (NEW.id,NEW.business_id,NEW.owner_id,NEW.state_hash,NEW.environment,NEW.expires_at,NEW.created_at)
  IS DISTINCT FROM (OLD.id,OLD.business_id,OLD.owner_id,OLD.state_hash,OLD.environment,OLD.expires_at,OLD.created_at)
  OR (OLD.consumed_at IS NOT NULL AND NEW.consumed_at IS DISTINCT FROM OLD.consumed_at)
 THEN RAISE EXCEPTION 'IMMUTABLE: QuickBooks authorization attempt'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER quickbooks_attempt_identity BEFORE UPDATE ON app.quickbooks_oauth_attempt
 FOR EACH ROW EXECUTE FUNCTION app.guard_quickbooks_attempt();
