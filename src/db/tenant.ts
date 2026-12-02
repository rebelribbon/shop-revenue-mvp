// The only module (with db/admin.ts) allowed to open database connections for
// tenant data (Section 9; enforced by the ESLint rule in eslint.config.mjs).
//
// Every unit of work runs inside withTenant(): one transaction that first runs
// SET LOCAL for the tenant and actor, so pooled connections never carry context
// forward. Outside withTenant, RLS returns zero rows from tenant tables.
import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import { AppError, isRetryableDatabaseError } from "@/lib/errors";
import * as schema from "./schema";

export type ActorType = "user" | "customer" | "system" | "support" | "internal";

export type Actor = {
  type: ActorType;
  // user.id for users, internal_user.id for internal/support, null for system/customer
  id: string | null;
  // Verified Supabase Auth subject of the signed-in person, when there is one.
  authSubject?: string | null;
  supportSessionId?: string | null;
};

type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export type TenantTx = Tx & {
  readonly businessId: string;
  readonly actor: Actor;
};

export type RuntimeRole = "app" | "worker";

// Public Supabase Root 2021 CA, obtained from the project SSL settings.
// Scope the additional trust anchor to the hosted Supabase admin connection.
const supabaseRootCa = `-----BEGIN CERTIFICATE-----
MIIDxDCCAqygAwIBAgIUbLxMod62P2ktCiAkxnKJwtE9VPYwDQYJKoZIhvcNAQEL
BQAwazELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5l
dyBDYXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJh
c2UgUm9vdCAyMDIxIENBMB4XDTIxMDQyODEwNTY1M1oXDTMxMDQyNjEwNTY1M1ow
azELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5ldyBD
YXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJhc2Ug
Um9vdCAyMDIxIENBMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqQXW
QyHOB+qR2GJobCq/CBmQ40G0oDmCC3mzVnn8sv4XNeWtE5XcEL0uVih7Jo4Dkx1Q
DmGHBH1zDfgs2qXiLb6xpw/CKQPypZW1JssOTMIfQppNQ87K75Ya0p25Y3ePS2t2
GtvHxNjUV6kjOZjEn2yWEcBdpOVCUYBVFBNMB4YBHkNRDa/+S4uywAoaTWnCJLUi
cvTlHmMw6xSQQn1UfRQHk50DMCEJ7Cy1RxrZJrkXXRP3LqQL2ijJ6F4yMfh+Gyb4
O4XajoVj/+R4GwywKYrrS8PrSNtwxr5StlQO8zIQUSMiq26wM8mgELFlS/32Uclt
NaQ1xBRizkzpZct9DwIDAQABo2AwXjALBgNVHQ8EBAMCAQYwHQYDVR0OBBYEFKjX
uXY32CztkhImng4yJNUtaUYsMB8GA1UdIwQYMBaAFKjXuXY32CztkhImng4yJNUt
aUYsMA8GA1UdEwEB/wQFMAMBAf8wDQYJKoZIhvcNAQELBQADggEBAB8spzNn+4VU
tVxbdMaX+39Z50sc7uATmus16jmmHjhIHz+l/9GlJ5KqAMOx26mPZgfzG7oneL2b
VW+WgYUkTT3XEPFWnTp2RJwQao8/tYPXWEJDc0WVQHrpmnWOFKU/d3MqBgBm5y+6
jB81TU/RG2rVerPDWP+1MMcNNy0491CTL5XQZ7JfDJJ9CCmXSdtTl4uUQnSuv/Qx
Cea13BX2ZgJc7Au30vihLhub52De4P/4gonKsNHYdbWjg7OWKwNv/zitGDVDB9Y2
CMTyZKG3XEu5Ghl1LEnI3QmEKsqaCLv12BnVjbkSeZsMnevJPs1Ye6TjjJwdik5P
o/bKiIz+Fq8=
-----END CERTIFICATE-----`;

const pools = new Map<string, { pool: pg.Pool; db: Db }>();

function connectionFor(role: RuntimeRole | "admin") {
  const url = {
    app: process.env.DATABASE_URL_APP,
    worker: process.env.DATABASE_URL_WORKER,
    admin: process.env.DATABASE_URL_ADMIN,
  }[role];
  if (!url)
    throw new Error(`Database URL for the ${role} role is not configured`);
  let entry = pools.get(url);
  if (!entry) {
    const parsed = new URL(url);
    const hostedAdmin =
      role === "admin" &&
      (parsed.hostname.endsWith(".pooler.supabase.com") ||
        /^db\.[a-z0-9]+\.supabase\.co$/.test(parsed.hostname));
    if (hostedAdmin) {
      // pg connection-string SSL options otherwise override the explicit CA.
      for (const key of ["sslmode", "sslcert", "sslkey", "sslrootcert", "ssl"])
        parsed.searchParams.delete(key);
    }
    const pool = new pg.Pool({
      connectionString: hostedAdmin ? parsed.toString() : url,
      ...(hostedAdmin
        ? { ssl: { ca: supabaseRootCa, rejectUnauthorized: true } }
        : {}),
      max: Number(process.env.DATABASE_POOL_MAX ?? 10),
    });
    pool.on("error", () => {
      // Idle client errors are surfaced on the next checkout; never crash the process.
    });
    entry = { pool, db: drizzle(pool, { schema }) };
    pools.set(url, entry);
  }
  return entry;
}

// Shared by db/admin.ts; not exported from the package surface for app code.
export function dbForRole(role: RuntimeRole | "admin"): Db {
  return connectionFor(role).db;
}

// Queue maintenance uses the worker pool only; tenant data still uses withTenant.
export const maintenancePool = () => connectionFor("worker").pool;

// Tests only: the shared pool itself, to probe for context leaking across requests.
export const poolForRole = (role: RuntimeRole | "admin") =>
  connectionFor(role).pool;

export async function closePools() {
  const all = [...pools.values()];
  pools.clear();
  await Promise.all(all.map((p) => p.pool.end()));
}

const defaultRole = (): RuntimeRole =>
  process.env.DB_RUNTIME_ROLE === "worker" ? "worker" : "app";

export type TxOptions = {
  role?: RuntimeRole | "admin";
  retries?: number;
  // View-as writes exactly one kind of row: its own audit events. This lifts the
  // READ ONLY transaction; restrictive RLS still rejects every other support write.
  supportAudit?: boolean;
};

// Opens a transaction, sets the context with set_config(..., is_local => true)
// (the parameterised form of SET LOCAL), then runs fn. Support view-as runs in a
// READ ONLY transaction, and restrictive RLS policies reject support writes too.
export async function runInContext<T>(
  businessId: string | null,
  actor: Actor,
  fn: (tx: Tx) => Promise<T>,
  opts: TxOptions = {},
): Promise<T> {
  const db = dbForRole(opts.role ?? defaultRole());
  const readOnly = actor.type === "support" && !opts.supportAudit;
  const maxRetries = opts.retries ?? 3;
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.transaction(
        async (tx) => {
          await tx.execute(sql`SELECT
            set_config('app.business_id', ${businessId ?? ""}, true),
            set_config('app.actor_type', ${actor.type}, true),
            set_config('app.actor_id', ${actor.id ?? ""}, true),
            set_config('app.auth_subject', ${actor.authSubject ?? ""}, true)`);
          return fn(tx);
        },
        readOnly ? { accessMode: "read only" } : undefined,
      );
    } catch (err) {
      if (attempt < maxRetries && isRetryableDatabaseError(err)) continue;
      if (attempt >= maxRetries && isRetryableDatabaseError(err)) {
        throw new AppError(
          "CONFLICT",
          "Someone else changed this at the same time. Please try again.",
        );
      }
      throw err;
    }
  }
}

export async function withTenant<T>(
  businessId: string,
  actor: Actor,
  fn: (tx: TenantTx) => Promise<T>,
  opts: TxOptions = {},
): Promise<T> {
  if (!businessId) throw new Error("withTenant requires a business id");
  return runInContext(
    businessId,
    actor,
    (tx) =>
      fn(Object.assign(Object.create(tx), { businessId, actor }) as TenantTx),
    opts,
  );
}

// Worker-only: global work with no tenant (webhook routing, cache). RLS still
// applies; tenant tables return nothing here.
export async function withGlobalWorker<T>(
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  return runInContext(null, { type: "system", id: null }, fn, {
    role: "worker",
  });
}

// ---------------------------------------------------------------------------
// SECURITY DEFINER resolvers: the only queries that run without tenant context.
// ---------------------------------------------------------------------------

export type MembershipRow = {
  userId: string;
  userStatus: string;
  membershipId: string;
  businessId: string;
  role: "owner" | "staff" | "technician";
  status: "invited" | "active" | "removed";
  businessStatus: string;
};

export async function resolveMemberships(
  authSubject: string,
): Promise<MembershipRow[]> {
  const { rows } = await connectionFor("app").pool.query(
    `SELECT user_id AS "userId", user_status AS "userStatus", membership_id AS "membershipId",
            business_id AS "businessId", role, status, business_status AS "businessStatus"
       FROM app.resolve_memberships($1)`,
    [authSubject],
  );
  return rows;
}

export type InviteRow = {
  membershipId: string;
  businessId: string;
  role: "owner" | "staff" | "technician";
  inviteEmail: string | null;
  invitePhoneE164: string | null;
  inviteExpiresAt: Date | null;
  businessName: string;
};

export async function resolveInvite(
  tokenHash: string,
): Promise<InviteRow | null> {
  const { rows } = await connectionFor("app").pool.query(
    `SELECT membership_id AS "membershipId", business_id AS "businessId", role, invite_email AS "inviteEmail",
            invite_phone_e164 AS "invitePhoneE164", invite_expires_at AS "inviteExpiresAt",
            business_name AS "businessName"
       FROM app.resolve_invite($1)`,
    [tokenHash],
  );
  return rows[0] ?? null;
}

export async function ingestWebhookEvent(input: {
  provider: "stripe" | "twilio" | "postmark";
  providerEventId: string;
  eventType: string;
  payload: unknown;
}): Promise<{ eventId: string; duplicate: boolean }> {
  const { rows } = await connectionFor("app").pool.query(
    `SELECT event_id AS "eventId", duplicate FROM app.ingest_webhook_event($1, $2, $3, $4)`,
    [
      input.provider,
      input.providerEventId,
      input.eventType,
      JSON.stringify(input.payload),
    ],
  );
  return rows[0];
}

// Check the business-profile and document-setup fields used by the workspace. LIMIT 0
// validates the deployed schema and app-role grants without reading tenant data.
// A connection-only ping would report healthy when a migration is missing.
// Only log fixed stage labels and recognized error codes, never driver messages,
// SQL, connection URLs or arbitrary error properties.
async function healthProbe(
  stage: string,
  role: "app" | "admin",
  probe: () => Promise<unknown>,
): Promise<void> {
  try {
    await probe();
  } catch (error) {
    const codes: string[] = [];
    const knownCodes =
      /^(?:[0-9A-Z]{5}|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|ERR_TLS_CERT_ALTNAME_INVALID|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|CERT_HAS_EXPIRED)$/;
    let cause: unknown = error;
    for (let depth = 0; depth < 5; depth++) {
      if (!cause || typeof cause !== "object") break;
      const item = cause as { code?: unknown; cause?: unknown };
      if (typeof item.code === "string" && knownCodes.test(item.code))
        codes.push(item.code);
      cause = item.cause;
    }
    console.error(
      JSON.stringify({
        event: "health.database_probe_failed",
        stage,
        role,
        configured: Boolean(
          role === "app"
            ? process.env.DATABASE_URL_APP
            : process.env.DATABASE_URL_ADMIN,
        ),
        codes,
      }),
    );
    throw error;
  }
}

export async function pingDatabase(): Promise<void> {
  await healthProbe("app_inspection_settings_grant", "app", async () => {
    const result = await connectionFor("app").db.execute(
      sql`select has_column_privilege(current_user, 'app.business', 'inspection_media_requirements', 'UPDATE') as ready`,
    );
    if (result.rows[0]?.ready !== true)
      throw new Error("Inspection settings write privilege is missing.");
  });
  await healthProbe("app_job_read_model", "app", () =>
    connectionFor("app").db.select().from(schema.jobRecord).limit(0),
  );
  await healthProbe("app_booking_slots", "app", () =>
    connectionFor("app").db.execute(
      sql`select id,starts_at from app.booking_slot limit 0`,
    ),
  );
  await healthProbe("admin_remembered_devices", "admin", () =>
    connectionFor("admin").db.execute(
      sql`select auth_subject,token_hash from app.remembered_device limit 0`,
    ),
  );
  await healthProbe("app_quickbooks_connector", "app", () =>
    connectionFor("app")
      .db.select({ id: schema.quickbooksConnection.id })
      .from(schema.quickbooksConnection)
      .limit(0),
  );
  await healthProbe("app_business", "app", () =>
    connectionFor("app").db.select().from(schema.business).limit(0),
  );
  await healthProbe("app_authorization_terms", "app", () =>
    connectionFor("app")
      .db.select()
      .from(schema.shopAuthorizationTerms)
      .limit(0),
  );
  await healthProbe("admin_account_security", "admin", () =>
    connectionFor("admin").db.execute(
      sql`select auth_subject, method, version from app.account_security limit 0`,
    ),
  );
  await healthProbe("admin_email_second_step", "admin", () =>
    connectionFor("admin").db.execute(
      sql`select auth_subject, session_id, code_hash from app.email_second_step limit 0`,
    ),
  );
  await healthProbe("admin_onboarding_progress", "admin", () =>
    connectionFor("admin").db.execute(
      sql`select auth_subject, step, draft, version from app.onboarding_progress limit 0`,
    ),
  );
}
