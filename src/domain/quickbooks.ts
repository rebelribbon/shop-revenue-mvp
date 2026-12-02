import { randomUUID } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { withTenant, type Actor, type TenantTx } from "@/db/tenant";
import {
  quickbooksConnection as connection,
  quickbooksOAuthAttempt as attempt,
} from "@/db/schema";
import { AppError } from "@/lib/errors";
import { hashToken, isWellFormedToken, newToken } from "@/lib/tokens";
import {
  quickBooksAuthorizationUrl,
  quickBooksEnvironment,
  quickBooksRedirectUri,
  quickBooksTokenRequest,
  quickBooksCompany,
  revokeQuickBooksToken,
  sealQuickBooksTokens,
  openQuickBooksTokens,
  type QuickBooksTokens,
} from "@/lib/quickbooks";
import { assertOwner } from "./membership";
import { audit, type RequestMeta } from "./records";
type Shop = { businessId: string; actor: Actor };
const expired = () =>
  new AppError(
    "VALIDATION",
    "That QuickBooks request expired or was already used. Start connecting again.",
  );
const cipherContext = (businessId: string, realmId: string, env: string) =>
  `${businessId}:${realmId}:${env}`;
async function requireAvailableConnection(tx: TenantTx) {
  await assertOwner(tx);
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${tx.businessId + ":quickbooks"},0))`,
  );
  const [current] = await tx
    .select({ id: connection.id })
    .from(connection)
    .where(
      and(
        eq(connection.businessId, tx.businessId),
        isNull(connection.disconnectedAt),
        gt(connection.refreshExpiresAt, sql`now()`),
      ),
    );
  if (current)
    throw new AppError(
      "CONFLICT",
      "This shop is already connected. Disconnect it before choosing a different QuickBooks company.",
    );
}
function savedTokens(shop: Shop, realmId: string, tokens: QuickBooksTokens) {
  const env = quickBooksEnvironment();
  return {
    environment: env,
    realmId,
    tokensCiphertext: sealQuickBooksTokens(
      tokens,
      cipherContext(shop.businessId, realmId, env),
    ),
    expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
    refreshExpiresAt: new Date(
      Date.now() + tokens.x_refresh_token_expires_in * 1000,
    ),
    updatedAt: new Date(),
  };
}
export async function beginQuickBooksConnection(shop: Shop, meta: RequestMeta) {
  const nonce = newToken(),
    url = quickBooksAuthorizationUrl(nonce.token);
  await withTenant(shop.businessId, shop.actor, async (tx) => {
    await requireAvailableConnection(tx);
    // One outstanding browser request per owner. Invalidate before generating
    // the next attempt; plaintext state never goes into an audit record.
    await tx
      .update(attempt)
      .set({ consumedAt: sql`clock_timestamp()` })
      .where(
        and(
          eq(attempt.businessId, shop.businessId),
          eq(attempt.ownerId, shop.actor.id!),
          isNull(attempt.consumedAt),
        ),
      );
    await tx.insert(attempt).values({
      businessId: shop.businessId,
      ownerId: shop.actor.id!,
      createdByUserId: shop.actor.id,
      stateHash: nonce.hash,
      environment: quickBooksEnvironment(),
      expiresAt: new Date(Date.now() + 599000),
    });
    await audit(tx, meta, {
      action: "quickbooks.connection_started",
      targetType: "business",
      targetId: shop.businessId,
      after: { environment: quickBooksEnvironment() },
    });
  });
  return { state: nonce.token, url };
}
export async function consumeQuickBooksAttempt(shop: Shop, state: string) {
  if (!isWellFormedToken(state)) throw expired();
  return withTenant(shop.businessId, shop.actor, async (tx) => {
    await assertOwner(tx);
    const [row] = await tx
      .update(attempt)
      .set({
        consumedAt: sql`clock_timestamp()`,
        updatedAt: sql`clock_timestamp()`,
      })
      .where(
        and(
          eq(attempt.businessId, shop.businessId),
          eq(attempt.ownerId, shop.actor.id!),
          eq(attempt.stateHash, hashToken(state)),
          eq(attempt.environment, quickBooksEnvironment()),
          isNull(attempt.consumedAt),
          gt(attempt.expiresAt, sql`now()`),
        ),
      )
      .returning({ id: attempt.id });
    if (!row) throw expired();
    return row;
  });
}
export async function finishQuickBooksConnection(
  shop: Shop,
  meta: RequestMeta,
  state: string,
  code: string | null,
  realmId: string | null,
) {
  if (
    code !== null &&
    (!code || code.length > 512 || !realmId || !/^[0-9]{1,30}$/.test(realmId))
  )
    throw expired();
  await consumeQuickBooksAttempt(shop, state); // Commit consumption before exchanging a one-use code.
  if (code === null) return { canceled: true };
  const tokens = await quickBooksTokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: quickBooksRedirectUri(),
  });
  const companyName = await quickBooksCompany(
    realmId!,
    tokens.access_token,
    quickBooksEnvironment(),
  );
  await withTenant(shop.businessId, shop.actor, async (tx) => {
    await requireAvailableConnection(tx);
    const value = {
      ...savedTokens(shop, realmId!, tokens),
      companyName,
      disconnectedAt: null,
      lastVerifiedAt: new Date(),
      refreshLockId: null,
      refreshLockUntil: null,
    };
    await tx
      .insert(connection)
      .values({
        businessId: shop.businessId,
        createdByUserId: shop.actor.id,
        ...value,
      })
      .onConflictDoUpdate({ target: connection.businessId, set: value });
    await audit(tx, meta, {
      action: "quickbooks.connected",
      targetType: "business",
      targetId: shop.businessId,
      after: { realmId, environment: quickBooksEnvironment() },
    });
  });
  return { canceled: false };
}
export async function quickBooksConnectionStatus(shop: Shop) {
  return withTenant(shop.businessId, shop.actor, async (tx) => {
    await assertOwner(tx);
    const [row] = await tx
      .select({
        companyName: connection.companyName,
        realmId: connection.realmId,
        environment: connection.environment,
        lastVerifiedAt: connection.lastVerifiedAt,
        disconnectedAt: connection.disconnectedAt,
        refreshExpiresAt: connection.refreshExpiresAt,
      })
      .from(connection)
      .where(eq(connection.businessId, shop.businessId));
    return row
      ? {
          ...row,
          connected: !row.disconnectedAt && row.refreshExpiresAt > new Date(),
        }
      : null;
  });
}
async function claimConnection(shop: Shop) {
  return withTenant(shop.businessId, shop.actor, async (tx) => {
    await assertOwner(tx);
    const [row] = await tx
      .select()
      .from(connection)
      .where(eq(connection.businessId, shop.businessId))
      .for("update");
    if (
      !row ||
      row.disconnectedAt ||
      row.environment !== quickBooksEnvironment() ||
      row.refreshExpiresAt <= new Date()
    )
      throw new AppError(
        "VALIDATION",
        "Connect this shop to QuickBooks again.",
      );
    if (row.refreshLockUntil && row.refreshLockUntil > new Date())
      throw new AppError(
        "CONFLICT",
        "A QuickBooks connection check is already running. Try again shortly.",
      );
    const lock = randomUUID();
    await tx
      .update(connection)
      .set({
        refreshLockId: lock,
        refreshLockUntil: new Date(Date.now() + 60000),
      })
      .where(eq(connection.id, row.id));
    return { row, lock };
  });
}
export async function checkQuickBooksConnection(
  shop: Shop,
  meta: RequestMeta,
  disconnect = false,
) {
  const { row, lock } = await claimConnection(shop);
  try {
    let tokens = openQuickBooksTokens(
      row.tokensCiphertext,
      cipherContext(shop.businessId, row.realmId, row.environment),
    );
    // Provider calls run outside a database transaction. The short lease keeps
    // parallel checks from refreshing the same rotating token twice.
    if (!disconnect && row.expiresAt.getTime() < Date.now() + 60000) {
      tokens = await quickBooksTokenRequest({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
      });
      await withTenant(shop.businessId, shop.actor, async (tx) => {
        await assertOwner(tx);
        await tx
          .update(connection)
          .set(savedTokens(shop, row.realmId, tokens))
          .where(
            and(
              eq(connection.id, row.id),
              eq(connection.refreshLockId, lock),
              isNull(connection.disconnectedAt),
            ),
          );
      });
    }
    const companyName = disconnect
      ? row.companyName
      : await quickBooksCompany(
          row.realmId,
          tokens.access_token,
          row.environment,
        );
    if (disconnect) await revokeQuickBooksToken(tokens.refresh_token);
    await withTenant(shop.businessId, shop.actor, async (tx) => {
      await assertOwner(tx);
      await tx
        .update(connection)
        .set({
          companyName,
          lastVerifiedAt: new Date(),
          ...(disconnect
            ? { disconnectedAt: new Date(), tokensCiphertext: "revoked" }
            : {}),
          updatedAt: new Date(),
        })
        .where(
          and(eq(connection.id, row.id), eq(connection.refreshLockId, lock)),
        );
      await audit(tx, meta, {
        action: disconnect ? "quickbooks.disconnected" : "quickbooks.verified",
        targetType: "business",
        targetId: shop.businessId,
        after: { environment: row.environment, realmId: row.realmId },
      });
    });
    return {
      message: disconnect
        ? "QuickBooks access revoked. No shop records were deleted."
        : "QuickBooks connection verified. No accounting records were exported.",
    };
  } finally {
    await withTenant(shop.businessId, shop.actor, (tx) =>
      tx
        .update(connection)
        .set({ refreshLockId: null, refreshLockUntil: null })
        .where(
          and(eq(connection.id, row.id), eq(connection.refreshLockId, lock)),
        ),
    );
  }
}
