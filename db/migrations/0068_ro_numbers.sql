-- Readable RO numbers: each shop's ROs count up from 1001 in the order they
-- were opened (RO-1001, RO-1002, ...). The UUID stays the real key; the number
-- is for people (phone calls, paper, the customer's receipt).
CREATE TABLE app.job_number (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id uuid NOT NULL UNIQUE REFERENCES app.business(id),
 last_number integer NOT NULL CHECK (last_number >= 1000),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
SELECT app.apply_tenant_rls('app.job_number');
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON app.job_number TO app_user, worker_user, admin_user;
--> statement-breakpoint
ALTER TABLE app.job ADD COLUMN ro_number integer;
--> statement-breakpoint
-- Number existing ROs oldest first. The projection guard re-checks each row
-- against its cost event, which nothing here changes, so it is paused.
ALTER TABLE app.job DISABLE TRIGGER job_projection_guard;
--> statement-breakpoint
CREATE POLICY job_number_backfill ON app.job FOR ALL TO migration_owner USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY job_number_backfill ON app.job_number FOR ALL TO migration_owner USING (true) WITH CHECK (true);
--> statement-breakpoint
UPDATE app.job j SET ro_number = n.num
 FROM (SELECT id, business_id,
        1000 + row_number() OVER (PARTITION BY business_id ORDER BY created_at, id) AS num
       FROM app.job) n
 WHERE j.business_id = n.business_id AND j.id = n.id;
--> statement-breakpoint
INSERT INTO app.job_number(business_id, last_number)
 SELECT business_id, max(ro_number) FROM app.job GROUP BY business_id;
--> statement-breakpoint
DROP POLICY job_number_backfill ON app.job;
--> statement-breakpoint
DROP POLICY job_number_backfill ON app.job_number;
--> statement-breakpoint
ALTER TABLE app.job ENABLE TRIGGER job_projection_guard;
--> statement-breakpoint
ALTER TABLE app.job ALTER COLUMN ro_number SET NOT NULL;
--> statement-breakpoint
ALTER TABLE app.job ADD CONSTRAINT job_ro_number_unique UNIQUE (business_id, ro_number);
--> statement-breakpoint
-- New ROs take the shop's next number. The counter row lock serializes two
-- ROs opened at once; nobody can set or change the number by hand. Every RO
-- edit re-inserts the projection (ON CONFLICT DO UPDATE), so an RO that
-- already exists keeps its number instead of using up a new one.
CREATE FUNCTION app.assign_ro_number() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, app AS $$
DECLARE existing integer;
BEGIN
 SELECT j.ro_number INTO existing FROM app.job j
  WHERE j.business_id = NEW.business_id AND j.id = NEW.id;
 IF existing IS NOT NULL THEN
  NEW.ro_number := existing;
  RETURN NEW;
 END IF;
 INSERT INTO app.job_number(business_id, last_number) VALUES (NEW.business_id, 1001)
 ON CONFLICT (business_id) DO UPDATE SET last_number = job_number.last_number + 1,
  updated_at = now()
 RETURNING last_number INTO NEW.ro_number;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER job_assign_ro_number BEFORE INSERT ON app.job
 FOR EACH ROW EXECUTE FUNCTION app.assign_ro_number();
--> statement-breakpoint
CREATE FUNCTION app.keep_ro_number() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, app AS $$
BEGIN
 NEW.ro_number := OLD.ro_number;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER job_keep_ro_number BEFORE UPDATE ON app.job
 FOR EACH ROW EXECUTE FUNCTION app.keep_ro_number();
