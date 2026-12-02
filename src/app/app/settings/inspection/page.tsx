import { HydratedMain } from "@/components/hydrated-main";
import { ActionForm } from "@/components/action-form";
import { withTenant } from "@/db/tenant";
import { getInspectionMediaRequirements } from "@/domain/inspection-media-settings";
import { saveInspectionMediaRequirementsAction } from "@/server/actions/inspection-media-settings";
import { requireShopSession } from "@/server/views/shop";
import Link from "next/link";

export default async function InspectionSettingsPage() {
  const session = await requireShopSession("/app/settings/inspection");
  const settings = await withTenant(
    session.businessId,
    session.actor,
    getInspectionMediaRequirements,
  );
  return (
    <HydratedMain id="main-content" tabIndex={-1}>
      <Link href="/app/settings">← Settings</Link>
      <h1>Inspection requirements</h1>
      <p className="muted">
        Choose the default for new automotive repair orders. Existing repair
        orders keep their checklist. Every selected checkpoint starts as not
        checked.
      </p>
      {session.role === "owner" ? (
        <div className="card">
          <ActionForm
            action={saveInspectionMediaRequirementsAction}
            submitLabel="Save inspection requirements"
            successText="Inspection requirements saved."
          >
            <label>
              Default checklist
              <select
                name="checklistMode"
                defaultValue={settings.checklistMode}
              >
                <option value="full">Full inspection — 40 points</option>
                <option value="quick">Quick inspection — 10 points</option>
                <option value="skip">
                  Diagnosis only — skip the checklist
                </option>
              </select>
            </label>
            <p className="muted">
              Advisors can choose a different checklist at check-in. A skipped
              checklist is disclosed to the customer and still requires a
              technician diagnosis.
            </p>
            <label>
              <input
                type="checkbox"
                name="photos"
                defaultChecked={settings.photos}
              />
              Require a photo for every Caution or Fail finding before
              submission
            </label>
            <label>
              <input
                type="checkbox"
                name="videos"
                defaultChecked={settings.videos}
              />
              Require one technician summary video before submission
            </label>
            <p className="muted">
              Media is private until an advisor explicitly selects it for the
              customer. Uploads must finish successfully to satisfy these rules.
            </p>
          </ActionForm>
        </div>
      ) : (
        <p className="muted">
          Only the shop owner can change these settings. Photos:{" "}
          {settings.photos ? "required" : "optional"}. Video:{" "}
          {settings.videos ? "required" : "optional"}.
        </p>
      )}
    </HydratedMain>
  );
}
