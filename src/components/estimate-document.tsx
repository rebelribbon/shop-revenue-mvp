import type { EstimateSnapshot } from "@/db/schema/m3";
import { estimateTotals } from "@/lib/estimate-tax";
import { CustomerPhotos } from "./media-gallery";
import { lineName, repairGroups } from "@/lib/repair-groups";
const recommendationSourceText = (
  source: EstimateSnapshot["lines"][number]["recommendationSource"],
) =>
  source === "inspection"
    ? "Inspection finding"
    : source === "maintenance"
      ? "Recommended maintenance"
      : source === "diagnosis"
        ? "Diagnosis-based repair"
        : source === "advisor"
          ? "Shop recommendation"
          : source === "prior"
            ? "Previous recommendation"
            : null;
export const formatMoney = (c: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    c / 100,
  );
export function EstimateDocument({
  snapshot: s,
  photoToken,
}: {
  snapshot: EstimateSnapshot;
  // The customer's link token, so their browser may open the photos.
  photoToken?: string;
}) {
  return (
    <section className="card">
      <h2>{s.title}</h2>
      <p>
        <strong>{s.shopName}</strong>
      </p>
      <p>
        {s.customerName} · {s.serviceLabel || s.vehicleLabel}
      </p>
      {repairGroups(s.lines).map((group) => (
        <div className="estimate-repair-group" key={group.id}>
          <p>
            <strong>{group.label}</strong> —{" "}
            <strong>{formatMoney(group.totalCents)}</strong>
            {recommendationSourceText(
              group.lines.find((l) => l.recommendationSource)
                ?.recommendationSource,
            ) && (
              <>
                {" "}
                ·{" "}
                {recommendationSourceText(
                  group.lines.find((l) => l.recommendationSource)
                    ?.recommendationSource,
                )}
              </>
            )}
          </p>
          <ul>
            {group.lines.map((l) => (
              <li key={l.id}>
                {lineName(l, group)}: {l.quantity}{" "}
                {l.kind === "labor"
                  ? l.quantity === 1
                    ? "hr"
                    : "hrs"
                  : l.quantity === 1
                    ? "unit"
                    : "units"}{" "}
                × {formatMoney(l.unitPriceCents)} = {formatMoney(l.totalCents)}
                {l.taxable === false
                  ? " · Not taxable"
                  : l.taxable === true
                    ? " · Taxable"
                    : ""}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p>
        Subtotal: {formatMoney(s.subtotalCents)} · Sales tax ({s.taxBps / 100}
        %): {formatMoney(s.taxCents)}
      </p>
      <p>
        <strong>
          {s.repeat ? "Price per visit" : "Estimate total"}:{" "}
          {formatMoney(s.totalCents)}
        </strong>
      </p>
      {s.repeatSummary && (
        <div className="plan-summary" data-repeat-terms>
          <p>
            <strong>This is a repeating service.</strong>
          </p>
          <p>{s.repeatSummary}</p>
        </div>
      )}
      {s.photos && <CustomerPhotos photos={s.photos} token={photoToken} />}
      {s.warrantyMonths && (
        <p data-warranty>
          <strong>Warranty:</strong> {s.warrantyMonths}{" "}
          {s.warrantyMonths === 1 ? "month" : "months"} on this work from the
          invoice date.
        </p>
      )}
      {s.terms && <p style={{ whiteSpace: "pre-wrap" }}>{s.terms}</p>}
    </section>
  );
}

export function AuthorizedTotal({
  snapshot: s,
  ids,
}: {
  snapshot: EstimateSnapshot;
  ids: string[];
}) {
  const totals = estimateTotals(
    s.lines.filter((l) => ids.includes(l.id)),
    s.taxBps,
  );
  return (
    <p>
      <strong>
        Authorized total including tax: {formatMoney(totals.totalCents)}
      </strong>
    </p>
  );
}
