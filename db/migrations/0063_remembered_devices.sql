CREATE TABLE app.remembered_device (
 token_hash text PRIMARY KEY CHECK(length(token_hash)=64),
 auth_subject uuid NOT NULL,
 security_version integer NOT NULL CHECK(security_version>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '30 days')
);
CREATE INDEX remembered_device_account_idx ON app.remembered_device(auth_subject,expires_at);
ALTER TABLE app.remembered_device ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.remembered_device FORCE ROW LEVEL SECURITY;
REVOKE ALL ON app.remembered_device FROM PUBLIC,app_user,worker_user;
GRANT SELECT,INSERT,UPDATE,DELETE ON app.remembered_device TO admin_user;
CREATE POLICY remembered_device_server ON app.remembered_device FOR ALL TO admin_user USING(true) WITH CHECK(true);
