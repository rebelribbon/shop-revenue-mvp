ALTER TABLE app.business ADD COLUMN workflow_settings jsonb NOT NULL DEFAULT '{}'::jsonb
 CHECK (jsonb_typeof(workflow_settings) = 'object');
GRANT UPDATE(workflow_settings) ON app.business TO app_user;
CREATE FUNCTION app.guard_workflow_settings() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,app AS $$
BEGIN
 IF NEW.workflow_settings IS DISTINCT FROM OLD.workflow_settings AND
   (app.current_actor_type()<>'user' OR NOT EXISTS (
     SELECT 1 FROM app.membership WHERE business_id=NEW.id
     AND user_id=app.current_actor_id() AND role='owner' AND status='active'))
 THEN RAISE EXCEPTION 'INVALID_TRANSITION: only the owner can change workflow settings'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER workflow_settings_guard BEFORE UPDATE OF workflow_settings ON app.business
 FOR EACH ROW EXECUTE FUNCTION app.guard_workflow_settings();
