import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getSessionState } from "@/server/auth/session";
import { sessionNeedsMfa } from "@/server/auth/assurance";
import { getRequestMeta } from "@/server/request";
import { finishQuickBooksConnection } from "@/domain/quickbooks";
import {
  QUICKBOOKS_SETTINGS,
  quickBooksCookieName,
  quickBooksCookieOptions,
  quickBooksRedirectUri,
  validQuickBooksState,
} from "@/lib/quickbooks";
function outcome(value: string) {
  const r = NextResponse.redirect(
    new URL(`${QUICKBOOKS_SETTINGS}?result=${value}`, quickBooksRedirectUri()),
    303,
  );
  r.headers.set("Cache-Control", "no-store");
  r.headers.set("Referrer-Policy", "no-referrer");
  return r;
}
export async function GET(request: Request) {
  const state = await getSessionState();
  if (
    state.kind !== "shop" ||
    state.session.role !== "owner" ||
    state.session.actor.type !== "user" ||
    (await sessionNeedsMfa())
  )
    return outcome("sign-in");
  const p = new URL(request.url).searchParams,
    jar = await cookies(),
    nonce = p.get("state") ?? "";
  if (
    p.getAll("state").length !== 1 ||
    !validQuickBooksState(nonce, jar.get(quickBooksCookieName())?.value ?? "")
  )
    return outcome("expired");
  let response: NextResponse;
  try {
    const canceled = p.get("error") === "access_denied",
      code = p.get("code");
    if (
      p.getAll("code").length > 1 ||
      p.getAll("realmId").length > 1 ||
      p.getAll("error").length > 1 ||
      (code && p.has("error")) ||
      (!code && !canceled)
    )
      throw new Error("Invalid callback");
    const result = await finishQuickBooksConnection(
      state.session,
      await getRequestMeta(),
      nonce,
      code,
      p.get("realmId"),
    );
    response = outcome(result.canceled ? "canceled" : "connected");
  } catch {
    response = outcome("error");
  }
  response.cookies.set(quickBooksCookieName(), "", {
    ...quickBooksCookieOptions(),
    maxAge: 0,
  });
  return response;
}
