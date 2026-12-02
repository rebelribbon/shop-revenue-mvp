-- Relational current-job projection. The append-only cost/activity history remains
-- the authority; the projection is maintained in the same transaction.
CREATE TABLE app.job (
 id uuid PRIMARY KEY,
 business_id uuid NOT NULL REFERENCES app.business(id),
 created_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 created_by_user_id uuid REFERENCES app."user"(id),
 customer_id uuid NOT NULL,
 vehicle_id uuid,
 service_asset_id uuid,
 advisor_user_id uuid REFERENCES app."user"(id),
 title text NOT NULL,
 version_id uuid NOT NULL,
 costed_at timestamptz NOT NULL,
 data jsonb NOT NULL CHECK(jsonb_typeof(data)='object'),
 UNIQUE(business_id,id),
 FOREIGN KEY(business_id,customer_id) REFERENCES app.customer(business_id,id),
 FOREIGN KEY(business_id,customer_id,vehicle_id) REFERENCES app.vehicle(business_id,customer_id,id),
 FOREIGN KEY(business_id,customer_id,service_asset_id) REFERENCES app.asset(business_id,customer_id,id),
 FOREIGN KEY(business_id,version_id) REFERENCES app.activity(business_id,id),
 CHECK ((vehicle_id IS NOT NULL) <> (service_asset_id IS NOT NULL))
);
CREATE INDEX job_recent_idx ON app.job(business_id,costed_at DESC,version_id DESC);
CREATE INDEX job_customer_idx ON app.job(business_id,customer_id,costed_at DESC);
CREATE POLICY job_backfill_reader ON app.activity FOR SELECT TO migration_owner USING(true);
INSERT INTO app.job(id,business_id,created_at,updated_at,created_by_user_id,customer_id,vehicle_id,service_asset_id,advisor_user_id,title,version_id,costed_at,data)
 SELECT DISTINCT ON (a.business_id,a.subject_id)
 a.subject_id,a.business_id,
 min(a.occurred_at) OVER(PARTITION BY a.business_id,a.subject_id),a.occurred_at,a.created_by_user_id,
 (a.data->>'customerId')::uuid,(a.data->>'vehicleId')::uuid,(a.data->>'serviceAssetId')::uuid,
 (a.data->>'advisorUserId')::uuid,a.summary,a.id,a.occurred_at,a.data
 FROM app.activity a WHERE a.kind='job.costed' AND a.subject_type='job'
 ORDER BY a.business_id,a.subject_id,a.occurred_at DESC,a.id DESC;
DROP POLICY job_backfill_reader ON app.activity;
SELECT app.apply_tenant_rls('app.job');
GRANT SELECT,INSERT ON app.job TO app_user;
GRANT UPDATE(title,version_id,costed_at,data,advisor_user_id,updated_at) ON app.job TO app_user;
GRANT SELECT ON app.job TO worker_user,admin_user;
CREATE POLICY job_assignment_read ON app.job AS RESTRICTIVE FOR SELECT TO app_user
 USING(app.current_actor_type() IS DISTINCT FROM 'user' OR
 EXISTS(SELECT 1 FROM app.membership m WHERE m.business_id=job.business_id
   AND m.user_id=app.current_actor_id() AND m.status='active'
   AND (m.role='owner' OR m.can_manage_team)) OR
 (EXISTS(SELECT 1 FROM app.membership m WHERE m.business_id=job.business_id
   AND m.user_id=app.current_actor_id() AND m.status='active' AND m.role='staff')
  AND EXISTS(SELECT 1 FROM app.customer c WHERE c.business_id=job.business_id AND c.id=job.customer_id)) OR
 EXISTS(SELECT 1 FROM app.job_assignment a WHERE a.business_id=job.business_id
   AND a.job_id=job.id AND a.user_id=app.current_actor_id()));
CREATE FUNCTION app.guard_job_projection() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,app AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM app.activity a WHERE a.business_id=NEW.business_id
  AND a.id=NEW.version_id AND a.subject_id=NEW.id AND a.subject_type='job' AND a.kind='job.costed'
  AND a.data=NEW.data AND a.summary=NEW.title AND a.occurred_at=NEW.costed_at
  AND (a.data->>'customerId')::uuid=NEW.customer_id
  AND (a.data->>'vehicleId')::uuid IS NOT DISTINCT FROM NEW.vehicle_id
  AND (a.data->>'serviceAssetId')::uuid IS NOT DISTINCT FROM NEW.service_asset_id
  AND (a.data->>'advisorUserId')::uuid IS NOT DISTINCT FROM NEW.advisor_user_id)
 THEN RAISE EXCEPTION 'INVALID_TRANSITION: job projection must match its recorded cost event'; END IF;
 IF TG_OP='UPDATE' AND (NEW.business_id,NEW.id,NEW.customer_id,NEW.vehicle_id,NEW.service_asset_id,NEW.created_at,NEW.created_by_user_id)
   IS DISTINCT FROM (OLD.business_id,OLD.id,OLD.customer_id,OLD.vehicle_id,OLD.service_asset_id,OLD.created_at,OLD.created_by_user_id)
 THEN RAISE EXCEPTION 'IMMUTABLE: job identity cannot change'; END IF;
 IF TG_OP='UPDATE' AND (NEW.costed_at,NEW.version_id)<(OLD.costed_at,OLD.version_id)
 THEN RAISE EXCEPTION 'INVALID_TRANSITION: job projection cannot move backwards'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER job_projection_guard BEFORE INSERT OR UPDATE ON app.job FOR EACH ROW EXECUTE FUNCTION app.guard_job_projection();
CREATE FUNCTION app.project_job_cost() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,app AS $$
BEGIN
 IF NEW.kind='job.costed' AND NEW.subject_type='job' THEN
  INSERT INTO app.job(id,business_id,created_at,created_by_user_id,customer_id,vehicle_id,service_asset_id,advisor_user_id,title,version_id,costed_at,data)
  VALUES(NEW.subject_id,NEW.business_id,NEW.occurred_at,NEW.created_by_user_id,
   (NEW.data->>'customerId')::uuid,(NEW.data->>'vehicleId')::uuid,(NEW.data->>'serviceAssetId')::uuid,
   (NEW.data->>'advisorUserId')::uuid,NEW.summary,NEW.id,NEW.occurred_at,NEW.data)
  ON CONFLICT(business_id,id) DO UPDATE SET title=excluded.title,version_id=excluded.version_id,
   costed_at=excluded.costed_at,data=excluded.data,advisor_user_id=excluded.advisor_user_id,updated_at=clock_timestamp()
  WHERE (excluded.costed_at,excluded.version_id)>(job.costed_at,job.version_id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER project_job_cost AFTER INSERT ON app.activity FOR EACH ROW EXECUTE FUNCTION app.project_job_cost();
REVOKE ALL ON FUNCTION app.guard_job_projection(),app.project_job_cost() FROM PUBLIC;
