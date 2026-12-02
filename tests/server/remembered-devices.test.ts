import { randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { withAdmin } from "@/db/admin";
import { consumeEmailCode, issueEmailCode } from "@/domain/email-security";
import { seedTenant } from "../helpers/fixtures";
const state = vi.hoisted(() => ({
  authSubject: "",
  sessionId: "",
  role: "staff",
  jar: new Map<string, { value: string; options: unknown }>(),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => state.jar.get(name),
    set: (name: string, value: string, options: unknown) =>
      state.jar.set(name, { value, options }),
    delete: (name: string) => state.jar.delete(name),
  }),
}));
vi.mock("@/server/auth/session", async (original) => ({
  ...(await original<typeof import("@/server/auth/session")>()),
  getIdentity: async () => ({
    authSubject: state.authSubject,
    email: "devices@example.test",
  }),
  getSessionState: async () => ({
    kind: "shop",
    session: { role: state.role },
  }),
}));
vi.mock("@/server/auth/supabase", async (original) => ({
  ...(await original<typeof import("@/server/auth/supabase")>()),
  supabaseServer: async () => ({
    auth: {
      getClaims: async () => ({
        data: {
          claims: { sub: state.authSubject, session_id: state.sessionId },
        },
        error: null,
      }),
      mfa: {
        getAuthenticatorAssuranceLevel: async () => ({
          data: { currentLevel: "aal1", nextLevel: "aal1" },
          error: null,
        }),
      },
    },
  }),
}));
import {
  clearSecondStep,
  grantEmailStep,
  grantPasswordStep,
  securityContext,
} from "@/server/auth/email-security";
import {
  forgetMyDevices,
  hasRememberedDevice,
  rememberVerifiedDevice,
  REMEMBERED_DEVICE_COOKIE,
} from "@/server/auth/remembered-device";
import { sessionNeedsMfa } from "@/server/auth/assurance";

beforeEach(() => {
  state.jar.clear();
  state.authSubject = randomUUID();
  state.sessionId = randomUUID();
  state.role = "staff";
});
it("requires an actual fresh second step, remembers later password sign-ins, and never grants owner assurance", async () => {
  const tenant = await seedTenant("Devices", { withStaff: true });
  state.authSubject = tenant.staff!.authSubject;
  await grantPasswordStep();
  await rememberVerifiedDevice();
  expect(state.jar.has(REMEMBERED_DEVICE_COOKIE)).toBe(false);
  const context = await securityContext();
  const code = await issueEmailCode(context, false),
    version = await consumeEmailCode(context, code);
  await grantEmailStep(context, version!);
  await rememberVerifiedDevice();
  const token = state.jar.get(REMEMBERED_DEVICE_COOKIE)!.value;
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  await clearSecondStep();
  state.sessionId = randomUUID();
  expect(await hasRememberedDevice(await securityContext())).toBe(false);
  await grantPasswordStep();
  expect(await hasRememberedDevice(await securityContext())).toBe(true);
  vi.stubEnv("APP_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://devices.supabase.co");
  try {
    expect(await sessionNeedsMfa()).toBe(false);
    state.role = "owner";
    expect(await sessionNeedsMfa()).toBe(true);
    expect(await sessionNeedsMfa(true)).toBe(true);
  } finally {
    vi.unstubAllEnvs();
  }
  state.role = "staff";
  await forgetMyDevices(context);
  state.jar.set(REMEMBERED_DEVICE_COOKIE, { value: token, options: {} });
  expect(await hasRememberedDevice(await securityContext())).toBe(false);
  const stored = await withAdmin(null, (tx) =>
    tx.execute(
      sql`select token_hash from app.remembered_device where auth_subject=${state.authSubject}::uuid`,
    ),
  );
  expect(stored.rows[0].token_hash).not.toBe(token);
});
