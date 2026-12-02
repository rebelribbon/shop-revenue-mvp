"use server";
import { cookies } from "next/headers";
import { getSessionState } from "@/server/auth/session";
import { assertSessionAssurance } from "@/server/auth/assurance";
import { getRequestMeta } from "@/server/request";
import { AppError } from "@/lib/errors";
import {
  quickBooksCookieName,
  quickBooksCookieOptions,
} from "@/lib/quickbooks";
import {
  beginQuickBooksConnection,
  checkQuickBooksConnection,
} from "@/domain/quickbooks";
import { toActionError } from "./define";
export async function manageQuickBooksAction(
  operation: "connect" | "check" | "disconnect",
) {
  const meta = await getRequestMeta();
  try {
    const state = await getSessionState();
    if (
      state.kind !== "shop" ||
      state.session.role !== "owner" ||
      state.session.actor.type !== "user"
    )
      throw new AppError(
        "FORBIDDEN",
        "Only the shop owner can manage QuickBooks.",
      );
    await assertSessionAssurance();
    if (!["connect", "check", "disconnect"].includes(operation))
      throw new AppError("VALIDATION", "Choose a QuickBooks action.");
    if (operation === "connect") {
      const result = await beginQuickBooksConnection(state.session, meta);
      (await cookies()).set(
        quickBooksCookieName(),
        result.state,
        quickBooksCookieOptions(),
      );
      return {
        ok: true as const,
        data: { url: result.url, message: "Opening QuickBooks…" },
      };
    }
    return {
      ok: true as const,
      data: {
        ...(await checkQuickBooksConnection(
          state.session,
          meta,
          operation === "disconnect",
        )),
        url: null,
      },
    };
  } catch (error) {
    return {
      ok: false as const,
      error: toActionError(error, meta, "quickbooks"),
    };
  }
}
