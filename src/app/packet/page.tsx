import { HydratedMain } from "@/components/hydrated-main";
import { ProposalOpenTracker } from "@/components/proposal-open-tracker";
import { notFound } from "next/navigation";
import { readPublicEstimate } from "@/domain/estimates";
import {
  readPublicDocument,
  unsafeCustomerPricedChangeOrder,
} from "@/domain/documents";
import { EstimateDocument, formatMoney } from "@/components/estimate-document";
import { estimateTotals } from "@/lib/estimate-tax";
import { EstimateSignature } from "@/components/estimate-signature";
import { SignDocument } from "@/components/sign-document";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Review and sign documents | Shop Revenue",
  robots: { index: false, follow: false },
};

export default async function CustomerPacketPage({
  searchParams,
}: {
  searchParams: Promise<{ e?: string; d?: string | string[] }>;
}) {
  const search = await searchParams;
  const estimateToken = search.e;
  const docTokens =
    typeof search.d === "string"
      ? [search.d]
      : Array.isArray(search.d)
        ? search.d
        : [];
  if (
    !estimateToken ||
    !/^[A-Za-z0-9_-]{43}$/.test(estimateToken) ||
    docTokens.length > 8 ||
    new Set(docTokens).size !== docTokens.length ||
    docTokens.some((t) => !/^[A-Za-z0-9_-]{43}$/.test(t))
  )
    notFound();

  const estimate = await readPublicEstimate(estimateToken);
  if (!estimate) notFound();
  const documents = await Promise.all(
    docTokens.map(async (token) => ({
      token,
      value: await readPublicDocument(token),
    })),
  );
  // Do not quietly omit a missing/expired item from a signature packet:
  // customers must never think they completed all requested documents.
  if (documents.some((d) => !d.value)) notFound();
  const done =
    Number(Boolean(estimate.authorization)) +
    documents.filter((d) => d.value?.status === "signed").length;
  const total = 1 + documents.length;
  const stepped =
    !!estimate.snapshot.inspection ||
    !!estimate.snapshot.concerns ||
    estimate.snapshot.lines.some((line) => line.recommended);

  return (
    <HydratedMain id="main-content" tabIndex={-1}>
      <ProposalOpenTracker token={estimateToken} />
      <h1>
        {done === total
          ? "You’re all set"
          : "Review and authorize your service"}
      </h1>
      <p className="muted">
        {estimate.snapshot.shopName} · {estimate.snapshot.customerName}
      </p>
      <section className="card" aria-label="Packet progress">
        <h2>Your documents</h2>
        <p role="status">
          {done} of {total} completed
        </p>
        <ol>
          <li>
            Estimate v{estimate.version} —{" "}
            {estimate.authorization ? "Signed" : "Your approval needed"}
          </li>
          {documents.map(({ token, value }) => (
            <li key={token}>
              {value!.title} —{" "}
              {value!.status === "signed" ? "Signed" : "Your signature needed"}
            </li>
          ))}
        </ol>
        {done < total && (
          <p>
            Only the shop sets work and prices. Your signature authorizes the
            selected items; it does not take payment. You can decline work.
          </p>
        )}
      </section>

      <section aria-label="Estimate approval">
        <h2>1. Estimate and work authorization</h2>
        {estimate.supplementReason && (
          <p className="notice">Updated work: {estimate.supplementReason}</p>
        )}
        {estimate.authorization && (
          <section className="card" role="status">
            <h3>
              You approved{" "}
              {formatMoney(
                estimateTotals(
                  estimate.snapshot.lines.filter((l) =>
                    estimate.authorization!.approvedLineIds.includes(l.id),
                  ),
                  estimate.snapshot.taxBps,
                ).totalCents,
              )}
            </h3>
            <p>
              Signed by {estimate.authorization.signerName} on{" "}
              {new Date(estimate.authorization.signedAt).toLocaleString(
                "en-US",
                {
                  timeZone: "America/Chicago",
                  dateStyle: "medium",
                  timeStyle: "short",
                },
              )}
              . No card was charged.
            </p>
            <a
              className="btn secondary"
              href={`/estimate/${estimateToken}/authorization.pdf`}
            >
              Download signed authorization
            </a>
          </section>
        )}
        {(!stepped || estimate.authorization) && (
          <EstimateDocument
            snapshot={estimate.snapshot}
            photoToken={estimateToken}
          />
        )}
        {stepped && !estimate.authorization && (
          <p className="muted">
            Review what you requested, the inspection findings, and each
            recommendation in order. Your final authorization amount includes
            only work you approve, plus applicable tax.
          </p>
        )}
        {!estimate.authorization && (
          <EstimateSignature
            token={estimateToken}
            snapshot={estimate.snapshot}
          />
        )}
      </section>

      {documents.map(({ token, value: d }, index) => (
        <section key={token} className="card" aria-label={d!.title}>
          <h2>
            {index + 2}. {d!.title}
          </h2>
          <p className="muted">{d!.shopName}</p>
          <p style={{ whiteSpace: "pre-wrap" }}>{d!.body}</p>
          {d!.status === "signed" ? (
            <section>
              <h3>Signed</h3>
              <p>Signed by {d!.signerName}</p>
              <a href={`/sign/${token}/pdf`}>Download your signed copy</a>
            </section>
          ) : unsafeCustomerPricedChangeOrder(d!) ? (
            <p role="alert" className="notice">
              This older change order must be corrected by the shop before it
              can be signed.
            </p>
          ) : (
            <SignDocument token={token} fields={d!.fields} />
          )}
        </section>
      ))}
      {done === total ? (
        <section className="card">
          <h2>All documents completed</h2>
          <p>
            Thank you. Your decisions and signed copies are saved with the shop.
          </p>
        </section>
      ) : (
        <p className="muted">
          After each signature, this page updates the completed-document count.
        </p>
      )}
    </HydratedMain>
  );
}
