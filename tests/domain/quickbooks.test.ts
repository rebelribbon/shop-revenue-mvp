import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { withTenant } from "@/db/tenant";
import {
  auditEvent,
  quickbooksConnection,
  quickbooksOAuthAttempt,
} from "@/db/schema";
import {
  beginQuickBooksConnection,
  consumeQuickBooksAttempt,
  finishQuickBooksConnection,
  quickBooksConnectionStatus,
  checkQuickBooksConnection,
} from "@/domain/quickbooks";
import {
  quickBooksConfigured,
  quickBooksAuthorizationUrl,
  openQuickBooksTokens,
  sealQuickBooksTokens,
  validQuickBooksState,
} from "@/lib/quickbooks";
import { newToken } from "@/lib/tokens";
import { meta, seedTenant } from "../helpers/fixtures";
const tokens = {
  access_token: "fixture-access",
  refresh_token: "fixture-refresh",
  expires_in: 3600,
  x_refresh_token_expires_in: 8640000,
};
const shop = (t: Awaited<ReturnType<typeof seedTenant>>) => ({
  businessId: t.businessId,
  actor: t.owner.actor,
});
const provider = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubEnv("QUICKBOOKS_CLIENT_ID", "fixture-client");
  vi.stubEnv("QUICKBOOKS_CLIENT_SECRET", "fixture-client-secret");
  vi.stubEnv("QUICKBOOKS_ENVIRONMENT", "sandbox");
  vi.stubEnv("APP_BASE_URL", "https://shop.example.test");
  vi.stubEnv(
    "SESSION_SIGNING_SECRET",
    "fixture-encryption-secret-at-least-32-chars",
  );
  vi.stubGlobal("fetch", provider);
  provider.mockReset();
  provider.mockImplementation(
    async (url) =>
      new Response(
        JSON.stringify(
          String(url).includes("companyinfo")
            ? { CompanyInfo: { Id: "1", CompanyName: "Real sandbox shop" } }
            : tokens,
        ),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it("requires real app configuration and binds encrypted tokens to their shop, realm and environment", () => {
  expect(quickBooksConfigured()).toBe(true);
  const nonce = newToken().token,
    url = new URL(quickBooksAuthorizationUrl(nonce));
  expect(url.searchParams.get("state")).toBe(nonce);
  expect(url.searchParams.get("redirect_uri")).toBe(
    "https://shop.example.test/quickbooks/callback",
  );
  expect(validQuickBooksState(nonce, newToken().token)).toBe(false);
  expect(validQuickBooksState(nonce, nonce)).toBe(true);
  const sealed = sealQuickBooksTokens(tokens, "shop:realm:sandbox");
  expect(sealed).not.toContain(tokens.refresh_token);
  expect(openQuickBooksTokens(sealed, "shop:realm:sandbox")).toEqual(tokens);
  expect(() => openQuickBooksTokens(sealed, "other:realm:sandbox")).toThrow();
  vi.stubEnv("QUICKBOOKS_CLIENT_SECRET", "");
  expect(quickBooksConfigured()).toBe(false);
  expect(() => quickBooksAuthorizationUrl(nonce)).toThrow(/Intuit app/);
});
it("exchanges each owner-bound state once, verifies the actual company, and keeps credentials out of status and audit", async () => {
  const t = await seedTenant("QuickBooks"),
    s = shop(t),
    a = await beginQuickBooksConnection(s, meta());
  const [stored] = await withTenant(s.businessId, s.actor, (tx) =>
    tx.select().from(quickbooksOAuthAttempt),
  );
  expect(stored.stateHash).not.toBe(a.state);
  expect(stored.stateHash).toHaveLength(64);
  const results = await Promise.allSettled(
    [1, 2].map(() =>
      finishQuickBooksConnection(
        s,
        meta(),
        a.state,
        "one-use-code",
        "987654321",
      ),
    ),
  );
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(
    provider.mock.calls.filter(([u]) => String(u).includes("bearer")),
  ).toHaveLength(1);
  const status = await quickBooksConnectionStatus(s);
  expect(status).toMatchObject({
    connected: true,
    companyName: "Real sandbox shop",
    realmId: "987654321",
  });
  const events = await withTenant(s.businessId, s.actor, (tx) =>
    tx.select().from(auditEvent),
  );
  for (const secret of [
    tokens.access_token,
    tokens.refresh_token,
    a.state,
    "one-use-code",
  ]) {
    expect(JSON.stringify(status)).not.toContain(secret);
    expect(JSON.stringify(events)).not.toContain(secret);
  }
  await expect(beginQuickBooksConnection(s, meta())).rejects.toThrow(
    /already connected/,
  );
});
it("rejects another shop, staff, replay, cancellation and failed code exchanges", async () => {
  const a = await seedTenant("QuickBooks A", { withStaff: true }),
    b = await seedTenant("QuickBooks B"),
    s = shop(a),
    n = await beginQuickBooksConnection(s, meta());
  await expect(consumeQuickBooksAttempt(shop(b), n.state)).rejects.toThrow();
  await expect(
    consumeQuickBooksAttempt(
      { businessId: a.businessId, actor: a.staff!.actor },
      n.state,
    ),
  ).rejects.toThrow();
  await finishQuickBooksConnection(s, meta(), n.state, null, null);
  expect(provider).not.toHaveBeenCalled();
  await expect(consumeQuickBooksAttempt(s, n.state)).rejects.toThrow(
    /already used/,
  );
  const failed = await beginQuickBooksConnection(s, meta());
  provider.mockResolvedValue(
    new Response("provider-secret-body", { status: 400 }),
  );
  await expect(
    finishQuickBooksConnection(s, meta(), failed.state, "failed-code", "123"),
  ).rejects.toThrow(/could not verify/);
  await expect(
    finishQuickBooksConnection(s, meta(), failed.state, "failed-code", "123"),
  ).rejects.toThrow(/already used/);
  expect(await quickBooksConnectionStatus(s)).toBeNull();
});
it("serializes rotating-token refreshes and disconnects at the provider before clearing saved access", async () => {
  const t = await seedTenant("QuickBooks refresh"),
    s = shop(t),
    n = await beginQuickBooksConnection(s, meta());
  await finishQuickBooksConnection(s, meta(), n.state, "fresh-code", "123");
  await withTenant(s.businessId, s.actor, (tx) =>
    tx
      .update(quickbooksConnection)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(quickbooksConnection.businessId, s.businessId)),
  );
  provider.mockClear();
  const rotated = {
    ...tokens,
    access_token: "rotated-access",
    refresh_token: "rotated-refresh",
  };
  provider.mockImplementation(
    async (url) =>
      new Response(
        JSON.stringify(
          String(url).includes("companyinfo")
            ? { CompanyInfo: { Id: "1", CompanyName: "Real sandbox shop" } }
            : rotated,
        ),
        { status: 200 },
      ),
  );
  await checkQuickBooksConnection(s, meta());
  const [row] = await withTenant(s.businessId, s.actor, (tx) =>
    tx.select().from(quickbooksConnection),
  );
  expect(
    openQuickBooksTokens(row.tokensCiphertext, `${s.businessId}:123:sandbox`),
  ).toEqual(rotated);
  expect(row.refreshLockId).toBeNull();
  provider.mockResolvedValue(new Response("", { status: 200 }));
  await checkQuickBooksConnection(s, meta(), true);
  expect(await quickBooksConnectionStatus(s)).toMatchObject({
    connected: false,
  });
  expect(
    provider.mock.calls.some(([u]) => String(u).endsWith("/tokens/revoke")),
  ).toBe(true);
});
