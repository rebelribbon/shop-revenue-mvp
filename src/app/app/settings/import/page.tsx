import Link from "next/link";
import { CustomerImport } from "@/components/customer-import";
import { HydratedMain } from "@/components/hydrated-main";
import { requireOwnerView } from "@/server/views/shop";

export default async function CustomerImportPage() {
  const session = await requireOwnerView("/app/settings/import");
  return (
    <HydratedMain id="main-content" tabIndex={-1}>
      <Link href="/app/settings">← Settings</Link>
      <h1>Import customers & vehicles</h1>
      <p>
        Bring existing customer records into your shop. Download the template,
        choose your CSV, then review every row before saving.
      </p>
      <CustomerImport readOnly={session.actor.type === "support"} />
    </HydratedMain>
  );
}
