import Link from "next/link";
import { HydratedMain } from "@/components/hydrated-main";
import { ActionForm } from "@/components/action-form";
import { withTenant } from "@/db/tenant";
import { getBusinessProfile } from "@/domain/business-profile";
import { resolveAuthorizationPolicy } from "@/domain/shop-authorization";
import { STARTER_APPROVAL_WORDING } from "@/lib/shop-approval";
import { requireOwnerView } from "@/server/views/shop";
import { enableShopAuthorizationAction } from "@/server/actions/shop-authorization";
export default async function ApprovalSettings() {
  const s = await requireOwnerView("/app/settings/approval");
  const current = await withTenant(s.businessId, s.actor, async (tx) =>
    resolveAuthorizationPolicy(
      tx,
      (await getBusinessProfile(tx)).jurisdictionCode,
    ),
  );
  return (
    <HydratedMain id="main-content" tabIndex={-1}>
      <p>
        <Link href="/app/settings?section=documents">
          All estimate settings
        </Link>
      </p>
      <h1>Customer approval wording</h1>
      <p>
        Review and choose the terms your customers sign. Saved versions remain
        attached to the estimates that used them.
      </p>
      {current && <p className="notice ok">Approval wording is enabled.</p>}
      {s.actor.type !== "support" && (
        <ActionForm
          action={enableShopAuthorizationAction}
          submitLabel="Save approval wording"
          variant="primary"
        >
          <label htmlFor="approval-body">Approval wording</label>
          <textarea
            id="approval-body"
            name="body"
            defaultValue={current?.body ?? STARTER_APPROVAL_WORDING}
            minLength={20}
            maxLength={8000}
            rows={8}
            required
          />
          <label>
            <input type="checkbox" name="confirmed" required />I reviewed this
            wording and choose it for my shop.
          </label>
        </ActionForm>
      )}
    </HydratedMain>
  );
}
