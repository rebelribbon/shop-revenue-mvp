import Link from "next/link";
import { HydratedMain } from "@/components/hydrated-main";
import { ShopWorkflowSettings } from "@/components/shop-workflow-settings";
import { withTenant } from "@/db/tenant";
import { getShopWorkflow } from "@/domain/shop-workflow";
import { requireOwnerView } from "@/server/views/shop";
export default async function WorkflowSettingsPage() {
  const s = await requireOwnerView("/app/settings/workflow");
  const initial = await withTenant(s.businessId, s.actor, getShopWorkflow);
  return (
    <HydratedMain id="main-content" tabIndex={-1}>
      <p>
        <Link href="/app/settings">All settings</Link>
      </p>
      <h1>Parts pricing & customer details</h1>
      <ShopWorkflowSettings
        initial={initial}
        readOnly={s.actor.type === "support"}
      />
    </HydratedMain>
  );
}
