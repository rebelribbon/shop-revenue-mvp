import { CustomerShopHeader } from "@/components/customer-shop-header";
import { HydratedMain } from "@/components/hydrated-main";
import { ProposalOpenTracker } from "@/components/proposal-open-tracker";
import { PrintDocument } from "@/components/invoice-controls";
import { notFound } from "next/navigation";
import { readPublicEstimate } from "@/domain/estimates";
import { EstimateDocument, formatMoney } from "@/components/estimate-document";
import { estimateTotals } from "@/lib/estimate-tax";
import { EstimateSignature } from "@/components/estimate-signature";
import { CustomerPhotos } from "@/components/media-gallery";
import { repairGroups } from "@/lib/repair-groups";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Review estimate | Shop Revenue",
  robots: { index: false, follow: false },
};
export default async function PublicEstimatePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const e = await readPublicEstimate(token);
  if (!e) notFound();
  // With an inspection or recommended work, the customer steps through it:
  // their request, the inspection, the recommendations, then signing.
  const stepped =
    !e.authorization &&
    (!!e.snapshot.inspection || e.snapshot.lines.some((l) => l.recommended));
  if (stepped)
    return (
      <HydratedMain id="main-content" tabIndex={-1}>
        <CustomerShopHeader
          name={e.snapshot.shopName}
          brand={e.snapshot.shopBrand}
        />
        <ProposalOpenTracker token={token} />
        <h1>Estimate · Version {e.version}</h1>
        <p className="estimate-heading">
          <strong>{e.snapshot.shopName}</strong> · {e.snapshot.customerName}
          {e.snapshot.title ? ` · ${e.snapshot.title}` : ""}
        </p>
        {e.supplementReason && (
          <p className="notice">Change / supplement: {e.supplementReason}</p>
        )}
        <EstimateSignature
          token={token}
          snapshot={e.snapshot}
          media={
            e.snapshot.photos?.length ? (
              <CustomerPhotos photos={e.snapshot.photos} token={token} />
            ) : undefined
          }
        />
        {(e.snapshot.warrantyMonths || e.snapshot.terms) && (
          <section className="card">
            {e.snapshot.warrantyMonths && (
              <p data-warranty>
                <strong>Warranty:</strong> {e.snapshot.warrantyMonths}{" "}
                {e.snapshot.warrantyMonths === 1 ? "month" : "months"} on this
                work from the invoice date.
              </p>
            )}
            {e.snapshot.terms && (
              <p style={{ whiteSpace: "pre-wrap" }}>{e.snapshot.terms}</p>
            )}
          </section>
        )}
        <PrintDocument label="Print estimate / Save PDF" />
      </HydratedMain>
    );
  return (
    <HydratedMain id="main-content" tabIndex={-1}>
      <CustomerShopHeader
        name={e.snapshot.shopName}
        brand={e.snapshot.shopBrand}
      />
      <ProposalOpenTracker token={token} />
      <h1>Estimate · Version {e.version}</h1>
      <PrintDocument label="Print estimate / Save PDF" />
      {e.supplementReason && (
        <p className="notice">Change / supplement: {e.supplementReason}</p>
      )}
      {e.authorization ? (
        // Signed: lead with what they approved so there's no doubt it went
        // through. The full estimate stays below for reference.
        <section className="card" role="status">
          <h2>
            You approved{" "}
            {formatMoney(
              estimateTotals(
                e.snapshot.lines.filter((l) =>
                  e.authorization!.approvedLineIds.includes(l.id),
                ),
                e.snapshot.taxBps,
              ).totalCents,
            )}
          </h2>
          <p>
            Signed by {e.authorization.signerName} on{" "}
            {new Date(e.authorization.signedAt).toLocaleString("en-US", {
              timeZone: "America/Chicago",
              dateStyle: "medium",
              timeStyle: "short",
            })}
            . No card was charged — the shop will send an invoice when the work
            is done.
          </p>
          {e.snapshot.authorizationPolicy && (
            <p>
              <a
                className="btn secondary"
                href={`/estimate/${token}/authorization.pdf`}
              >
                Download signed authorization
              </a>
            </p>
          )}
          <ul>
            {repairGroups(e.snapshot.lines).map((group) => {
              const ids = e.authorization!.approvedLineIds;
              const approvedCount = group.lines.filter((l) =>
                ids.includes(l.id),
              ).length;
              return (
                <li key={group.id}>
                  {group.label}:{" "}
                  {approvedCount === group.lines.length
                    ? "Approved"
                    : approvedCount === 0
                      ? "Declined"
                      : "Partly approved"}
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
        <p>
          Review the items below and choose which work to authorize. Your
          decision is saved for the shop; signing does not charge a card.
          Payment is requested separately by invoice.
        </p>
      )}
      <EstimateDocument snapshot={e.snapshot} photoToken={token} />
      {e.authorization ? (
        <details className="card">
          <summary>Authorization wording you agreed to</summary>
          <p>{e.authorization.consentText}</p>
        </details>
      ) : (
        <EstimateSignature token={token} snapshot={e.snapshot} />
      )}
    </HydratedMain>
  );
}
