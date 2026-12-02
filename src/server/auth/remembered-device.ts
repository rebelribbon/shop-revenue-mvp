import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { sql } from "drizzle-orm";
import { withAdmin } from "@/db/admin";
import {
  securityPreference,
  type SecurityContext,
} from "@/domain/email-security";
import { getSessionState } from "./session";
import { AUTH_COOKIE_OPTIONS } from "./supabase";
import {
  hasPasswordStep,
  hasEmailStep,
  hasFreshAuthenticatorStep,
  securityContext,
} from "./email-security";

export const REMEMBERED_DEVICE_COOKIE = "sr_remembered_device";
const SECONDS = 30 * 24 * 60 * 60;
const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");

// Called only after a successful server-side second-step challenge. A device
// never replaces a password or grants fresh approval for owner money actions.
export async function rememberVerifiedDevice() {
  const state = await getSessionState();
  if (
    state.kind !== "shop" ||
    !["staff", "technician"].includes(state.session.role)
  )
    return;
  const context = await securityContext();
  if (!(await hasPasswordStep(context))) return;
  if (
    !(await hasEmailStep(context, true)) &&
    !(await hasFreshAuthenticatorStep(context))
  )
    return;
  const preference = await securityPreference(context.authSubject);
  if (!preference.method || preference.version < 1) return;
  const token = randomBytes(32).toString("base64url");
  await withAdmin(null, (tx) =>
    tx.execute(sql`insert into app.remembered_device(token_hash,auth_subject,security_version,expires_at)
    values(${hash(token)},${context.authSubject}::uuid,${preference.version},now()+interval '30 days')`),
  );
  (await cookies()).set(REMEMBERED_DEVICE_COOKIE, token, {
    ...AUTH_COOKIE_OPTIONS,
    maxAge: SECONDS,
  });
}

export async function hasRememberedDevice(context: SecurityContext) {
  if (!(await hasPasswordStep(context))) return false;
  const token = (await cookies()).get(REMEMBERED_DEVICE_COOKIE)?.value;
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
  const preference = await securityPreference(context.authSubject);
  return withAdmin(null, async (tx) => {
    const r = await tx.execute(sql`select 1 from app.remembered_device
      where token_hash=${hash(token)} and auth_subject=${context.authSubject}::uuid
      and security_version=${preference.version} and revoked_at is null and expires_at>now()`);
    return r.rows.length === 1;
  });
}

export async function forgetMyDevices(
  context: Pick<SecurityContext, "authSubject">,
) {
  await withAdmin(null, (tx) =>
    tx.execute(sql`update app.remembered_device set revoked_at=now()
    where auth_subject=${context.authSubject}::uuid and revoked_at is null`),
  );
  (await cookies()).delete(REMEMBERED_DEVICE_COOKIE);
}
