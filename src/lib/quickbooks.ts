import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { z } from "zod";
import { AppError } from "./errors";
import { isWellFormedToken, safeEqual } from "./tokens";
export const QUICKBOOKS_CALLBACK = "/quickbooks/callback";
export const QUICKBOOKS_SETTINGS = "/app/settings/quickbooks";
const TOKEN_ENDPOINT =
  "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";
export function quickBooksEnvironment() {
  return process.env.QUICKBOOKS_ENVIRONMENT === "production"
    ? "production"
    : "sandbox";
}
export function quickBooksConfigured() {
  return (
    !!process.env.QUICKBOOKS_CLIENT_ID &&
    !!process.env.QUICKBOOKS_CLIENT_SECRET &&
    !!process.env.APP_BASE_URL &&
    (process.env.SESSION_SIGNING_SECRET?.length ?? 0) >= 32 &&
    ["sandbox", "production"].includes(
      process.env.QUICKBOOKS_ENVIRONMENT ?? "",
    ) &&
    (process.env.APP_ENV !== "production" ||
      quickBooksEnvironment() === "production")
  );
}
export function quickBooksRedirectUri() {
  const origin = new URL(process.env.APP_BASE_URL ?? "http://localhost:3000");
  if (
    origin.protocol !== "https:" &&
    !(
      process.env.APP_ENV !== "production" &&
      ["localhost", "127.0.0.1"].includes(origin.hostname)
    )
  )
    throw new AppError(
      "PROVIDER_UNAVAILABLE",
      "QuickBooks requires a secure return address.",
    );
  return new URL(QUICKBOOKS_CALLBACK, origin.origin).href;
}
export const quickBooksCookieName = () =>
  process.env.APP_ENV === "production"
    ? "__Host-quickbooks_state"
    : "quickbooks_state";
export const quickBooksCookieOptions = () => ({
  httpOnly: true,
  secure: !["local", "test"].includes(process.env.APP_ENV ?? "local"),
  sameSite: "lax" as const,
  path: "/",
  maxAge: 600,
});
export function validQuickBooksState(state: string, cookie: string) {
  return (
    isWellFormedToken(state) &&
    isWellFormedToken(cookie) &&
    safeEqual(state, cookie)
  );
}
export function quickBooksAuthorizationUrl(state: string) {
  if (!quickBooksConfigured())
    throw new AppError(
      "PROVIDER_UNAVAILABLE",
      "QuickBooks is waiting for the Intuit app setup.",
    );
  if (!isWellFormedToken(state))
    throw new AppError("VALIDATION", "Invalid QuickBooks connection request.");
  const u = new URL("https://appcenter.intuit.com/connect/oauth2");
  u.search = new URLSearchParams({
    client_id: process.env.QUICKBOOKS_CLIENT_ID!,
    response_type: "code",
    scope: "com.intuit.quickbooks.accounting",
    redirect_uri: quickBooksRedirectUri(),
    state,
  }).toString();
  return u.href;
}
const tokens = z.object({
  access_token: z.string().min(1).max(16000),
  refresh_token: z.string().min(1).max(16000),
  expires_in: z.number().int().positive().max(86400),
  x_refresh_token_expires_in: z
    .number()
    .int()
    .positive()
    .max(5 * 366 * 86400),
});
export type QuickBooksTokens = z.infer<typeof tokens>;
const providerError = () =>
  new AppError(
    "PROVIDER_UNAVAILABLE",
    "QuickBooks could not verify this connection. Try connecting again.",
  );
export async function quickBooksTokenRequest(body: Record<string, string>) {
  try {
    const r = await fetch(TOKEN_ENDPOINT, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
      headers: {
        Authorization: `Basic ${Buffer.from(`${process.env.QUICKBOOKS_CLIENT_ID}:${process.env.QUICKBOOKS_CLIENT_SECRET}`).toString("base64")}`,
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(body),
    });
    if (!r.ok) throw providerError();
    return tokens.parse(await r.json());
  } catch {
    throw providerError();
  }
}
export async function quickBooksCompany(
  realmId: string,
  accessToken: string,
  environment: string,
) {
  if (!/^[0-9]{1,30}$/.test(realmId)) throw providerError();
  const host =
    environment === "production"
      ? "quickbooks.api.intuit.com"
      : "sandbox-quickbooks.api.intuit.com";
  try {
    const r = await fetch(
      `https://${host}/v3/company/${realmId}/companyinfo/${realmId}`,
      {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(20000),
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
        },
      },
    );
    if (!r.ok) throw providerError();
    const parsed = z
      .object({
        CompanyInfo: z.object({
          Id: z.string(),
          CompanyName: z.string().min(1).max(500),
        }),
      })
      .parse(await r.json());
    return parsed.CompanyInfo.CompanyName;
  } catch {
    throw providerError();
  }
}
export async function revokeQuickBooksToken(refreshToken: string) {
  try {
    const r = await fetch(
      "https://developer.api.intuit.com/v2/oauth2/tokens/revoke",
      {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(20000),
        headers: {
          Authorization: `Basic ${Buffer.from(`${process.env.QUICKBOOKS_CLIENT_ID}:${process.env.QUICKBOOKS_CLIENT_SECRET}`).toString("base64")}`,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ token: refreshToken }),
      },
    );
    if (!r.ok) throw providerError();
  } catch {
    throw new AppError(
      "PROVIDER_UNAVAILABLE",
      "QuickBooks could not revoke access. Retry disconnecting or revoke access in QuickBooks.",
    );
  }
}
function tokenKey() {
  const secret = process.env.SESSION_SIGNING_SECRET;
  if (!secret || secret.length < 32) throw providerError();
  return createHash("sha256")
    .update("shop-revenue:quickbooks:v1:" + secret)
    .digest();
}
export function sealQuickBooksTokens(value: QuickBooksTokens, context: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", tokenKey(), iv);
  cipher.setAAD(Buffer.from(context));
  const bytes = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"),
    cipher.final(),
  ]);
  return [
    "v1",
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    bytes.toString("base64url"),
  ].join(".");
}
export function openQuickBooksTokens(value: string, context: string) {
  try {
    const [v, iv, tag, bytes] = value.split(".");
    if (v !== "v1" || !iv || !tag || !bytes) throw providerError();
    const cipher = createDecipheriv(
      "aes-256-gcm",
      tokenKey(),
      Buffer.from(iv, "base64url"),
    );
    cipher.setAAD(Buffer.from(context));
    cipher.setAuthTag(Buffer.from(tag, "base64url"));
    return tokens.parse(
      JSON.parse(
        Buffer.concat([
          cipher.update(Buffer.from(bytes, "base64url")),
          cipher.final(),
        ]).toString("utf8"),
      ),
    );
  } catch {
    throw providerError();
  }
}
