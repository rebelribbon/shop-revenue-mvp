import { changedBilledLines } from "@/lib/supplement";
import { shopWorkflowInput } from "@/lib/shop-workflow";
import { shareRecipient } from "./document-sharing";
import { partLineCents } from "./job-costing";
import { sealShareToken } from "@/lib/share-token";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
  activity,
  business,
  invoice,
  estimateRecommendationLine,
  estimateAuthorization,
  authorizationSummaryColumns,
  estimateVersion,
  recommendation,
  type EstimateSnapshot,
} from "@/db/schema";
import { type TenantTx, runInContext } from "@/db/tenant";
import { jobInput } from "./jobs";
import { serviceAssetLabel } from "./service-assets";
import { getCustomerWithVehicles, getVehicle } from "./customers";
import { newToken, hashToken, isWellFormedToken } from "@/lib/tokens";
import { AppError, notFound } from "@/lib/errors";
import { audit, recordActivity, type RequestMeta } from "./records";
import { estimateTotals } from "@/lib/estimate-tax";
import { automaticEstimateChanges } from "@/lib/estimate-changes";
import { repeatSummary } from "@/lib/service-plans";
import { estimatePhotos } from "./job-media";
import { completeAdvisorHandoff } from "./job-handoffs";
import { getInspection } from "./inspections";
import type { EstimateInspection } from "@/db/schema/m3";
import {
  completeDecisions,
  signatureSchema,
  lineDecisionSchema,
  type LineDecision,
  type SignatureStrokes,
} from "@/lib/estimate-decisions";
import { authorizationPdf } from "./authorization-pdf";
import { z } from "zod";
import { resolveAuthorizationPolicy } from "./shop-authorization";
export async function freezeEstimate(
  tx: TenantTx,
  meta: RequestMeta,
  input: {
    jobId: string;
    expectedJobVersion: string;
    taxBps: number;
    supplementReason: string;
    terms: string;
  },
) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${input.jobId},0))`,
  );
  const [job] = await tx
    .select()
    .from(activity)
    .where(
      and(
        eq(activity.businessId, tx.businessId),
        eq(activity.subjectId, input.jobId),
        eq(activity.kind, "job.costed"),
      ),
    )
    .orderBy(desc(activity.occurredAt), desc(activity.id))
    .limit(1);
  if (!job) throw notFound("That job");
  if (job.id !== input.expectedJobVersion)
    throw new AppError(
      "CONFLICT",
      "The job changed. Refresh before publishing.",
    );
  const issuedInvoices = await tx
    .select({
      id: invoice.id,
      number: invoice.number,
      snapshot: invoice.snapshot,
    })
    .from(invoice)
    .where(
      and(
        eq(invoice.businessId, tx.businessId),
        eq(invoice.quoteId, input.jobId),
        sql`${invoice.voidedAt} IS NULL`,
        sql`${invoice.servicePlanId} IS NULL`,
      ),
    );
  const issued = issuedInvoices[0];
  const data = jobInput.parse(job.data);
  const c = await getCustomerWithVehicles(tx, data.customerId);
  const v = data.vehicleId
    ? await getVehicle(tx, data.customerId, data.vehicleId)
    : null;
  const serviceLabel = data.serviceAssetId
    ? await serviceAssetLabel(tx, data.customerId, data.serviceAssetId)
    : undefined;
  const [shop] = await tx
    .select()
    .from(business)
    .where(eq(business.id, tx.businessId));
  // New automotive intake ROs cannot skip the technician-to-advisor handoff
  // by calling the estimate action directly. Legacy documents remain usable.
  if (shop.businessType === "automotive" && data.inspectionFirst) {
    const inspection = await getInspection(tx, input.jobId);
    if (!inspection.complete)
      throw new AppError(
        "INVALID_TRANSITION",
        "The technician must submit the inspection before the advisor publishes an estimate.",
      );
  }
  const policy = await resolveAuthorizationPolicy(tx, shop.jurisdictionCode);
  if (!policy)
    throw new AppError(
      "VALIDATION",
      "The shop owner must review and enable customer authorization terms in Settings → Customer authorization before sending estimates.",
    );
  const [prior] = await tx
    .select()
    .from(estimateVersion)
    .where(
      and(
        eq(estimateVersion.businessId, tx.businessId),
        eq(estimateVersion.quoteId, input.jobId),
      ),
    )
    .orderBy(desc(estimateVersion.version))
    .limit(1);
  if (prior)
    await tx
      .update(recommendation)
      .set({ status: "quoted" })
      .where(
        and(
          eq(recommendation.businessId, tx.businessId),
          eq(recommendation.status, "open"),
          inArray(
            recommendation.sourceVersionId,
            tx
              .select({ id: estimateVersion.id })
              .from(estimateVersion)
              .where(
                and(
                  eq(estimateVersion.businessId, tx.businessId),
                  eq(estimateVersion.quoteId, input.jobId),
                ),
              ),
          ),
        ),
      );
  const lines: EstimateSnapshot["lines"] = [
    ...data.parts.map((p, i) => ({
      id: `part-${i}`,
      description: p.description,
      kind: "part" as const,
      quantity: p.quantity,
      unitPriceCents: p.unitPriceCents,
      totalCents: partLineCents(p.quantity, p.unitPriceCents),
      taxable: p.taxable ?? shop.partsTaxableDefault,
      ...(p.partItemId ? { partItemId: p.partItemId } : {}),
      ...(p.fromInspection || p.recommendationId || p.recommendationSource
        ? { recommended: true }
        : {}),
      ...(p.recommendationSource
        ? { recommendationSource: p.recommendationSource }
        : p.fromInspection
          ? { recommendationSource: "inspection" as const }
          : p.recommendationId
            ? { recommendationSource: "prior" as const }
            : {}),
      ...(p.inspectionItemKey
        ? { inspectionItemKey: p.inspectionItemKey }
        : {}),
    })),
    ...data.labor.map((l, i) => ({
      id: `labor-${i}`,
      description: l.description,
      kind: "labor" as const,
      quantity: l.estimatedHoursHundredths / 100,
      unitPriceCents: l.sellRateCents,
      totalCents: Math.round(
        (l.estimatedHoursHundredths * l.sellRateCents) / 100,
      ),
      taxable: l.taxable ?? shop.laborTaxableDefault,
      ...(l.fromInspection || l.recommendationId || l.recommendationSource
        ? { recommended: true }
        : {}),
      ...(l.recommendationSource
        ? { recommendationSource: l.recommendationSource }
        : l.fromInspection
          ? { recommendationSource: "inspection" as const }
          : l.recommendationId
            ? { recommendationSource: "prior" as const }
            : {}),
      ...(l.inspectionItemKey
        ? { inspectionItemKey: l.inspectionItemKey }
        : {}),
    })),
  ];
  if (!lines.length)
    throw new AppError("VALIDATION", "Add work to the job before publishing.");
  if (
    !Number.isInteger(input.taxBps) ||
    input.taxBps < 0 ||
    input.taxBps > 2000
  )
    throw new AppError("VALIDATION", "Enter a tax rate between 0% and 20%.");
  // A supplement adds work; it can't change work already invoiced (that's
  // "Correct and re-issue"), so nothing gets billed twice.
  if (issued) {
    const changed = changedBilledLines(
      issuedInvoices.flatMap((i) => i.snapshot.lines),
      lines,
    );
    if (changed.length)
      throw new AppError(
        "VALIDATION",
        `“${changed[0].description}” is already on invoice #${issued.number}. A supplement can only add work; to change billed work, void and re-issue the invoice.`,
      );
    if (issued.snapshot.taxBps !== input.taxBps)
      throw new AppError(
        "VALIDATION",
        `Use the same tax rate as invoice #${issued.number} (${issued.snapshot.taxBps / 100}%).`,
      );
  }
  const { subtotalCents, taxCents } = estimateTotals(lines, input.taxBps);
  const photos = await estimatePhotos(tx, input.jobId);
  const inspected = await getInspection(tx, input.jobId);
  const inspectionSummary: EstimateInspection | null = inspected.complete
    ? {
        diagnosis: inspected.assessment.diagnosis,
        checklistMode: inspected.checklistMode,
        checkedCount: inspected.items.filter(
          (i) => i.status !== "unchecked" && i.status !== "na",
        ).length,
        goodCount: inspected.counts.good,
        checks: inspected.items
          .filter((item) => item.status !== "unchecked")
          .map((item) => ({
            label: item.label,
            status: item.status as "good" | "watch" | "fix" | "na",
          })),
        findings: inspected.items
          .filter((i) => i.status === "watch" || i.status === "fix")
          .map((i) => ({
            label: i.label,
            ...(i.section ? { section: i.section } : {}),
            status: i.status as "watch" | "fix",
            note: i.note ?? "",
            recommendedWork: i.recommendedWork ?? "",
            ...(i.measurements && Object.keys(i.measurements).length
              ? { measurements: i.measurements }
              : {}),
          }))
          // Service now first.
          .sort((a, b) =>
            a.status === b.status ? 0 : a.status === "fix" ? -1 : 1,
          ),
      }
    : null;
  const priorAuthorization = prior
    ? (
        await tx
          .select({ approvedLineIds: estimateAuthorization.approvedLineIds })
          .from(estimateAuthorization)
          .where(
            and(
              eq(estimateAuthorization.businessId, tx.businessId),
              eq(estimateAuthorization.versionId, prior.id),
            ),
          )
          .limit(1)
      )[0]
    : undefined;
  const previouslyApprovedLineIds = priorAuthorization
    ? keptApprovals(
        prior!.snapshot.lines,
        priorAuthorization.approvedLineIds,
        lines,
      )
    : [];
  const snapshot: EstimateSnapshot = {
    ...(previouslyApprovedLineIds.length ? { previouslyApprovedLineIds } : {}),
    ...(data.concerns ? { concerns: data.concerns } : {}),
    ...(data.mileageIn != null ? { mileageIn: data.mileageIn } : {}),
    ...(inspectionSummary ? { inspection: inspectionSummary } : {}),
    ...(data.warrantyMonths ? { warrantyMonths: data.warrantyMonths } : {}),
    title: data.title,
    shopName: shop.dba || shop.legalName,
    shopBrand: {
      ...shopWorkflowInput.parse(shop.workflowSettings).brand,
      phone: shop.phoneE164,
      ...((shop.reviewRequests as { link?: string })?.link?.startsWith(
        "https://",
      )
        ? { reviewLink: (shop.reviewRequests as { link: string }).link }
        : {}),
    },
    customerName: c.customer.displayName,
    vehicleLabel: v
      ? [v.year, v.make, v.model, v.plate].filter(Boolean).join(" ") ||
        "Vehicle"
      : "",
    ...(serviceLabel ? { serviceLabel } : {}),
    lines,
    subtotalCents,
    taxBps: input.taxBps,
    taxCents,
    totalCents: subtotalCents + taxCents,
    terms: input.terms,
    ...(data.repeat
      ? { repeat: data.repeat, repeatSummary: repeatSummary(data.repeat) }
      : {}),
    ...(photos.length ? { photos } : {}),
    authorizationPolicy: policy,
  };
  // Preserve a human-readable, automatic comparison between immutable
  // versions instead of requiring the advisor to explain the revision.
  // Existing invoice restrictions still apply above, and signed versions
  // retain their authorization evidence.
  const changeSummary = automaticEstimateChanges(
    prior?.snapshot ?? null,
    snapshot,
  );
  // Superseding a version revokes its link but never removes its signature evidence.
  await tx
    .update(estimateVersion)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(estimateVersion.businessId, tx.businessId),
        eq(estimateVersion.quoteId, input.jobId),
      ),
    );
  const token = newToken();
  const [row] = await tx
    .insert(estimateVersion)
    .values({
      businessId: tx.businessId,
      createdByUserId: tx.actor.id,
      quoteId: input.jobId,
      version: (prior?.version ?? 0) + 1,
      sourceRecoveryItemId: data.sourceRecoveryItemId ?? null,
      sourceContactActivityId: data.sourceContactActivityId ?? null,
      sourceAppointmentId: data.sourceAppointmentId ?? null,
      customerId: data.customerId,
      vehicleId: data.vehicleId ?? null,
      serviceAssetId: data.serviceAssetId ?? null,
      snapshot,
      supplementReason: changeSummary,
      tokenHash: token.hash,
      shareTokenCiphertext: sealShareToken(token.token),
      expiresAt: new Date(Date.now() + 30 * 86400000),
    })
    .returning();
  for (const [kind, entries] of [
    ["part", data.parts],
    ["labor", data.labor],
  ] as const)
    for (const [index, line] of entries.entries())
      if (line.recommendationId) {
        await tx.insert(estimateRecommendationLine).values({
          businessId: tx.businessId,
          createdByUserId: tx.actor.id,
          versionId: row.id,
          lineId: `${kind}-${index}`,
          recommendationId: line.recommendationId,
        });
        await tx
          .update(recommendation)
          .set({ status: "quoted" })
          .where(
            and(
              eq(recommendation.businessId, tx.businessId),
              eq(recommendation.id, line.recommendationId),
              eq(recommendation.status, "open"),
            ),
          );
      }
  await audit(tx, meta, {
    action: "estimate.published",
    targetType: "estimate_version",
    targetId: row.id,
    after: { version: row.version, totalCents: snapshot.totalCents },
  });
  await recordActivity(tx, {
    kind: "estimate.published",
    subjectType: data.vehicleId ? "vehicle" : "customer",
    subjectId: data.vehicleId ?? data.customerId,
    summary: `Estimate version ${row.version} published`,
    data: { versionId: row.id },
  });
  await completeAdvisorHandoff(tx, input.jobId);
  return {
    id: row.id,
    version: row.version,
    path: `/estimate/${token.token}`,
    share: {
      path: `/estimate/${token.token}`,
      ...(await shareRecipient(tx, c.customer.id)),
    },
  };
}
export async function listEstimates(tx: TenantTx, jobId?: string) {
  return tx
    .select({
      id: estimateVersion.id,
      quoteId: estimateVersion.quoteId,
      version: estimateVersion.version,
      snapshot: estimateVersion.snapshot,
      revokedAt: estimateVersion.revokedAt,
      expiresAt: estimateVersion.expiresAt,
      supplementReason: estimateVersion.supplementReason,
      authorization: authorizationSummaryColumns,
    })
    .from(estimateVersion)
    .leftJoin(
      estimateAuthorization,
      and(
        eq(estimateAuthorization.businessId, estimateVersion.businessId),
        eq(estimateAuthorization.versionId, estimateVersion.id),
      ),
    )
    .where(
      and(
        eq(estimateVersion.businessId, tx.businessId),
        jobId ? eq(estimateVersion.quoteId, jobId) : undefined,
      ),
    )
    .orderBy(desc(estimateVersion.createdAt), desc(estimateVersion.version))
    .limit(100);
}
export async function revokeEstimate(
  tx: TenantTx,
  meta: RequestMeta,
  id: string,
) {
  const [row] = await tx
    .update(estimateVersion)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(estimateVersion.businessId, tx.businessId),
        eq(estimateVersion.id, id),
      ),
    )
    .returning();
  if (!row) throw notFound("That estimate");
  await audit(tx, meta, {
    action: "estimate.revoked",
    targetType: "estimate_version",
    targetId: id,
  });
  return { id };
}
export type PublicEstimate = {
  id: string;
  version: number;
  supplementReason: string | null;
  snapshot: EstimateSnapshot;
  estimateSha256: string;
  expiresAt: string;
  authorization: null | {
    signerName: string;
    approvedLineIds: string[];
    signedAt: string;
    consentText: string;
  };
};
/** New lines identical in name, kind and price to a line the customer
 * approved last time. A re-priced or new line is left for them to decide. */
export function keptApprovals(
  priorLines: EstimateSnapshot["lines"],
  approvedIds: string[],
  lines: EstimateSnapshot["lines"],
): string[] {
  const pool = priorLines
    .filter((line) => approvedIds.includes(line.id))
    .map((line) => ({ line, used: false }));
  return lines.flatMap((line) => {
    const match = pool.find(
      (p) =>
        !p.used &&
        p.line.kind === line.kind &&
        p.line.description === line.description &&
        p.line.quantity === line.quantity &&
        p.line.totalCents === line.totalCents,
    );
    if (!match) return [];
    match.used = true;
    return [line.id];
  });
}
export async function readPublicEstimate(
  token: string,
): Promise<PublicEstimate | null> {
  if (!isWellFormedToken(token)) return null;
  return runInContext(null, { type: "customer", id: null }, async (tx) => {
    const r = await tx.execute(
      sql`select app.read_estimate(${hashToken(token)}) as data`,
    );
    return (r.rows[0]?.data ?? null) as PublicEstimate | null;
  });
}
export async function signEstimate(
  token: string,
  name: string,
  decisions: LineDecision[],
  meta: RequestMeta,
  signature: SignatureStrokes,
) {
  if (!isWellFormedToken(token)) throw notFound("That estimate");
  const strokes = signatureSchema.parse(signature);
  const choices = z.array(lineDecisionSchema).max(200).parse(decisions);
  return runInContext(null, { type: "customer", id: null }, async (tx) => {
    const read = await tx.execute(
      sql`select app.read_estimate(${hashToken(token)}) as data`,
    );
    const estimate = read.rows[0]?.data as PublicEstimate | null;
    if (
      !estimate ||
      estimate.authorization ||
      !estimate.snapshot.authorizationPolicy
    )
      throw notFound("That unsigned estimate");
    if (
      !completeDecisions(
        estimate.snapshot.lines.map((l) => l.id),
        choices,
      )
    )
      throw new AppError(
        "VALIDATION",
        "Choose Approve or Decline for every item.",
      );
    const signedAt = new Date().toISOString();
    const pdf = await authorizationPdf({
      estimate,
      name,
      decisions: choices,
      signature: strokes,
      meta,
      signedAt,
    });
    await tx.execute(
      sql`select app.authorize_estimate(${hashToken(token)},${name},${JSON.stringify(choices)}::jsonb,${meta.ip ?? null},${meta.requestId},${meta.userAgent ?? null},${JSON.stringify(strokes)}::jsonb,${estimate.estimateSha256},${signedAt}::timestamptz,${pdf.toString("base64")})`,
    );
    return { signed: true };
  });
}
export async function readPublicAuthorizationPdf(token: string) {
  if (!isWellFormedToken(token)) return null;
  return runInContext(null, { type: "customer", id: null }, async (tx) => {
    const result = await tx.execute(
      sql`select app.read_authorization_pdf(${hashToken(token)}) as pdf`,
    );
    return (result.rows[0]?.pdf ?? null) as string | null;
  });
}

export async function rotateEstimateLink(
  tx: TenantTx,
  meta: RequestMeta,
  id: string,
) {
  const token = newToken();
  const [row] = await tx
    .update(estimateVersion)
    .set({
      tokenHash: token.hash,
      shareTokenCiphertext: sealShareToken(token.token),
      expiresAt: new Date(Date.now() + 30 * 86400000),
    })
    .where(
      and(
        eq(estimateVersion.businessId, tx.businessId),
        eq(estimateVersion.id, id),
        sql`${estimateVersion.revokedAt} IS NULL`,
      ),
    )
    .returning();
  if (!row) throw notFound("That active estimate");
  await audit(tx, meta, {
    action: "estimate.link_rotated",
    targetType: "estimate_version",
    targetId: id,
  });
  return { id, path: `/estimate/${token.token}` };
}
