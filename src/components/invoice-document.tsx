import { lineName, repairGroups } from "@/lib/repair-groups";
import type { ReactNode } from "react";
import type { InvoiceSnapshot } from "@/db/schema";
import type { InvoiceDisplay } from "@/lib/invoice-display";
import { formatDateOnly } from "@/lib/timezone";
import { formatMoney } from "./estimate-document";
import { CustomerPhotos } from "./media-gallery";

export type InvoiceDocumentData = {
  number: number;
  snapshot: InvoiceSnapshot;
  issuedAt: string | Date;
  dueOn: string | null;
  terms: string;
  voided: boolean;
  totalCents: number;
  paidCents: number;
};

// The invoice exactly as the customer sees it; the in-app preview uses the
// same component so what you toggle is what they get.
export function InvoiceDocument({
  invoice: i,
  display: d,
  payment,
  photos = [],
  photoToken,
}: {
  invoice: InvoiceDocumentData;
  display: InvoiceDisplay;
  payment?: ReactNode;
  photos?: NonNullable<InvoiceSnapshot["photos"]>;
  photoToken?: string;
}) {
  const s = i.snapshot;
  const balance = i.voided ? 0 : i.totalCents - i.paidCents;
  const target = s.serviceLabel || s.vehicleLabel;
  return (
    <section className="card invoice-document">
      <h2>{s.shopName}</h2>
      {d.shopAddress && s.shopAddress && <p>{s.shopAddress}</p>}
      {d.shopPhone && s.shopPhone && <p>{s.shopPhone}</p>}
      <p>
        <strong>Invoice #{i.number}</strong> · Issued{" "}
        {new Date(i.issuedAt).toLocaleDateString("en-US", {
          timeZone: "America/Chicago",
        })}
        {d.dueDate &&
          (i.dueOn
            ? ` · Due ${formatDateOnly(i.dueOn)}`
            : i.terms.startsWith("Due on receipt.")
              ? " · Due on receipt"
              : "")}
      </p>
      <p>
        Bill to: {s.customerName}
        {d.serviceLabel && target ? ` · ${target}` : ""}
      </p>
      {d.jobTitle && <h3>{s.title}</h3>}
      {repairGroups(s.lines).map((group) => (
        <div className="estimate-repair-group" key={group.id}>
          <p>
            <strong>{group.label}</strong> —{" "}
            <strong>{formatMoney(group.totalCents)}</strong>
          </p>
          <ul>
            {group.lines.map((l) => (
              <li key={l.id}>
                {lineName(l, group)}
                {d.lineDetail
                  ? ` — ${l.quantity}${l.kind === "labor" ? " hrs" : ""} × ${formatMoney(l.unitPriceCents)} = `
                  : " — "}
                {formatMoney(l.totalCents)}
                {d.taxableLabels
                  ? l.taxable === false
                    ? " · Not taxable"
                    : " · Taxable"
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
        Total: <strong>{formatMoney(i.totalCents)}</strong>
        {d.paidSoFar && i.paidCents !== 0
          ? ` · Paid: ${formatMoney(i.paidCents)}`
          : ""}
      </p>
      <p>
        Balance due: <strong>{formatMoney(balance)}</strong>
      </p>
      <h2>
        {i.voided
          ? "Invoice void"
          : balance <= 0
            ? "Paid in full"
            : i.paidCents > 0
              ? "Partially paid"
              : "Payment due"}
      </h2>
      {i.snapshot.warrantyMonths && (
        <p data-warranty>
          <strong>Warranty:</strong> {i.snapshot.warrantyMonths}{" "}
          {i.snapshot.warrantyMonths === 1 ? "month" : "months"} from{" "}
          {new Date(i.issuedAt).toLocaleDateString("en-US", {
            month: "long",
            day: "numeric",
            year: "numeric",
          })}
          .
        </p>
      )}
      {d.terms && i.terms && (
        <p style={{ whiteSpace: "pre-wrap" }}>{i.terms}</p>
      )}
      {d.photos && <CustomerPhotos photos={photos} token={photoToken} />}
      {payment}
      {d.thankYou && d.thankYouText && <p>{d.thankYouText}</p>}
    </section>
  );
}
