import { and, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { titleCase } from "@/lib/title-case";
import { currentMemberRole, canManageTeam } from "./membership";
import { AppError } from "@/lib/errors";
import { z } from "zod";
import {
  activity,
  customer,
  estimateVersion,
  jobAssignment,
  jobRecord,
  membership,
  recommendation,
  vehicle,
} from "@/db/schema";
import type { TenantTx } from "@/db/tenant";
import {
  validateRecoverySource,
  validateContactSource,
  validateAppointmentSource,
} from "./recovery-source";
import { recordActivity } from "./records";
import { getCustomerWithVehicles, getVehicle } from "./customers";
import { serviceAssetLabel } from "./service-assets";
import { calculateJob } from "./job-costing";
import { repeatInput } from "@/lib/service-plans";
const amount = z.number().int().min(0).max(100000000);
export const jobInput = z.object({
  jobId: z.uuid().optional(),
  sourceRecoveryItemId: z.uuid().optional(),
  sourceContactActivityId: z.uuid().optional(),
  sourceAppointmentId: z.uuid().optional(),
  expectedVersion: z.uuid().optional(),
  customerId: z.uuid(),
  vehicleId: z.uuid().optional(),
  serviceAssetId: z.uuid().optional(),
  title: z.string().trim().min(1).max(200),
  // Intake-created automotive ROs require an explicit technician inspection.
  inspectionFirst: z.boolean().optional(),
  // The approved 8×5 technician checklist is explicit: old ROs retain their
  // original inspection point identities and existing authorization records.
  inspectionTemplateVersion: z
    .enum(["approved-2026", "quick-2026", "skip-2026"])
    .optional(),
  advisorUserId: z.uuid().optional(),
  // Recurring work; absent for a one-time job.
  repeat: repeatInput.nullable().optional(),
  // Warranty on this work, in months (shown on the estimate and invoice).
  warrantyMonths: z.number().int().min(1).max(120).nullable().optional(),
  // Check-in: the odometer when the vehicle arrived and what the customer
  // came in for. Both show on the customer's estimate.
  mileageIn: z.number().int().min(0).max(3000000).nullable().optional(),
  concerns: z.string().trim().max(2000).optional(),
  parts: z
    .array(
      z.object({
        recommendationId: z.uuid().optional(),
        // Added from the technician's inspection: shown to the customer as a
        // recommendation, apart from the work they asked for.
        fromInspection: z.boolean().optional(),
        recommendationSource: z
          .enum(["inspection", "maintenance", "diagnosis", "advisor"])
          .optional(),
        inspectionItemKey: z.string().min(1).max(60).optional(),
        // From the parts catalog: stock comes off when it's invoiced.
        partItemId: z.uuid().optional(),
        description: z.string().trim().min(1).max(200),
        quantity: z
          .number()
          .min(0.01)
          .max(10000)
          .refine(
            (v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6,
            "Use at most two decimal places for quantity.",
          ),
        // null = cost not entered yet (profit stays unknown, never $0 cost).
        unitCostCents: amount.nullable(),
        unitPriceCents: amount,
        taxable: z.boolean().optional(),
      }),
    )
    .max(100),
  labor: z
    .array(
      z.object({
        recommendationId: z.uuid().optional(),
        fromInspection: z.boolean().optional(),
        recommendationSource: z
          .enum(["inspection", "maintenance", "diagnosis", "advisor"])
          .optional(),
        inspectionItemKey: z.string().min(1).max(60).optional(),
        description: z.string().trim().min(1).max(200),
        estimatedHoursHundredths: amount.max(100000),
        actualHoursHundredths: amount.max(100000).nullable(),
        sellRateCents: amount,
        costRateCents: amount.nullable(),
        taxable: z.boolean().optional(),
      }),
    )
    .max(100),
});
export type JobInput = z.infer<typeof jobInput>;
export async function createJob(tx: TenantTx, input: JobInput) {
  const data = jobInput.parse(input);
  if ((await currentMemberRole(tx)) === "technician")
    throw new AppError(
      "FORBIDDEN",
      "Ask the service advisor to create or price repair orders.",
    );
  await getCustomerWithVehicles(tx, data.customerId);
  if (Boolean(data.vehicleId) === Boolean(data.serviceAssetId))
    throw new AppError(
      "VALIDATION",
      "Choose either a vehicle or a property/equipment item.",
    );
  if (data.vehicleId) await getVehicle(tx, data.customerId, data.vehicleId);
  if (data.serviceAssetId)
    await serviceAssetLabel(tx, data.customerId, data.serviceAssetId);
  await validateRecoverySource(
    tx,
    data.sourceRecoveryItemId,
    data.customerId,
    data.vehicleId,
    data.serviceAssetId,
  );
  await validateContactSource(
    tx,
    data.sourceContactActivityId,
    data.sourceRecoveryItemId,
  );
  await validateAppointmentSource(
    tx,
    data.sourceAppointmentId,
    data.customerId,
    data.vehicleId,
    data.sourceRecoveryItemId,
    data.sourceContactActivityId,
    data.serviceAssetId,
  );
  for (const line of [...data.parts, ...data.labor])
    if (line.recommendationId) {
      const [rec] = await tx
        .select()
        .from(recommendation)
        .where(
          and(
            eq(recommendation.businessId, tx.businessId),
            eq(recommendation.id, line.recommendationId),
            eq(recommendation.customerId, data.customerId),
            data.vehicleId
              ? eq(recommendation.vehicleId, data.vehicleId)
              : sql`${recommendation.vehicleId} IS NULL`,
          ),
        );
      if (rec && data.serviceAssetId && rec.sourceVersionId) {
        const [origin] = await tx
          .select({ serviceAssetId: estimateVersion.serviceAssetId })
          .from(estimateVersion)
          .where(
            and(
              eq(estimateVersion.businessId, tx.businessId),
              eq(estimateVersion.id, rec.sourceVersionId),
            ),
          );
        if (origin?.serviceAssetId !== data.serviceAssetId)
          throw new AppError(
            "VALIDATION",
            "The declined work belongs to a different property or equipment item.",
          );
      }
      if (!rec)
        throw new AppError(
          "VALIDATION",
          "The declined-work link must belong to this customer and vehicle.",
        );
    }
  // Only new inspection-first automotive ROs require an advisor at intake.
  // Preserve legacy/imported service jobs and existing cost revisions.
  if (data.inspectionFirst && !data.jobId) {
    if (!data.advisorUserId)
      throw new AppError(
        "VALIDATION",
        "Assign a service advisor before creating the RO.",
      );
    const [advisor] = await tx
      .select({ id: membership.id })
      .from(membership)
      .where(
        and(
          eq(membership.businessId, tx.businessId),
          eq(membership.userId, data.advisorUserId),
          eq(membership.status, "active"),
          sql`${membership.role} IN ('staff','owner')`,
        ),
      );
    if (!advisor)
      throw new AppError(
        "VALIDATION",
        "Choose an active service advisor or owner.",
      );
    if (data.advisorUserId !== tx.actor.id && !(await canManageTeam(tx)))
      throw new AppError(
        "FORBIDDEN",
        "Only management can assign an RO to another advisor.",
      );
  }
  const totals = calculateJob(data.parts, data.labor);
  const id = data.jobId ?? crypto.randomUUID();
  // The check-in odometer keeps the vehicle's mileage current (never lowers it).
  if (data.vehicleId && data.mileageIn != null)
    await tx
      .update(vehicle)
      .set({
        mileage: sql`GREATEST(coalesce(${vehicle.mileage}, 0), ${data.mileageIn})`,
      })
      .where(
        and(
          eq(vehicle.businessId, tx.businessId),
          eq(vehicle.id, data.vehicleId),
        ),
      );
  if (data.jobId) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${id},0))`,
    );
    const [prior] = await tx
      .select({ version: activity.id, data: activity.data })
      .from(activity)
      .where(
        and(
          eq(activity.businessId, tx.businessId),
          eq(activity.subjectId, id),
          eq(activity.kind, "job.costed"),
        ),
      )
      .orderBy(desc(activity.occurredAt), desc(activity.id))
      .limit(1);
    if (!prior || prior.version !== data.expectedVersion)
      throw new AppError(
        "CONFLICT",
        "Job changed. Refresh before revising it.",
      );
    const original = jobInput.parse(prior.data);
    // Pricing revisions cannot change the inspection scope frozen at check-in.
    // Older editors may omit these fields; keep the original values either way.
    data.inspectionFirst = original.inspectionFirst;
    data.inspectionTemplateVersion = original.inspectionTemplateVersion;
    if (
      original.customerId !== data.customerId ||
      original.vehicleId !== data.vehicleId ||
      original.serviceAssetId !== data.serviceAssetId ||
      original.sourceRecoveryItemId !== data.sourceRecoveryItemId ||
      original.sourceContactActivityId !== data.sourceContactActivityId ||
      original.sourceAppointmentId !== data.sourceAppointmentId
    )
      throw new AppError(
        "VALIDATION",
        "Create a new job to change its customer or vehicle.",
      );
  }
  await recordActivity(tx, {
    kind: "job.costed",
    subjectType: "job",
    subjectId: id,
    summary: data.title,
    data: { ...data, totals },
  });
  if (data.inspectionFirst && !data.jobId && data.advisorUserId) {
    await recordActivity(tx, {
      kind: "job.advisor_assigned",
      subjectType: "job",
      subjectId: id,
      summary: "Service advisor assigned at RO check-in",
      data: { advisorUserId: data.advisorUserId },
      recordedAtNow: true,
    });
    // An RO created through check-in is immediately in the advisor's queue.
    // Technicians only gain access when management assigns them separately.
    await tx
      .update(customer)
      .set({ assignedUserId: data.advisorUserId })
      .where(
        and(
          eq(customer.businessId, tx.businessId),
          eq(customer.id, data.customerId),
        ),
      );
  }
  await recordActivity(tx, {
    kind: "job.created",
    subjectType: data.vehicleId ? "vehicle" : "customer",
    subjectId: data.vehicleId ?? data.customerId,
    summary: `Job costed: ${data.title}`,
    data: { jobId: id },
  });
  return { id };
}
export async function getJob(tx: TenantTx, id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  if ((await currentMemberRole(tx)) === "technician") {
    const [assignment] = await tx
      .select()
      .from(jobAssignment)
      .where(
        and(
          eq(jobAssignment.businessId, tx.businessId),
          eq(jobAssignment.jobId, id),
          eq(jobAssignment.userId, tx.actor.id!),
        ),
      );
    if (!assignment) return null;
  }
  const [job] = await tx
    .select({
      version: jobRecord.versionId,
      id: jobRecord.id,
      title: jobRecord.title,
      data: jobRecord.data,
      createdAt: jobRecord.costedAt,
      roNumber: jobRecord.roNumber,
      cancelledAt: jobRecord.cancelledAt,
      cancelReason: jobRecord.cancelReason,
    })
    .from(jobRecord)
    .where(and(eq(jobRecord.businessId, tx.businessId), eq(jobRecord.id, id)))
    .limit(1);
  const result = job
    ? { ...job, documentOnly: false }
    : ((await documentJobs(tx, id)).map((d) => ({
        ...d,
        cancelledAt: null as Date | null,
        cancelReason: null as string | null,
      }))[0] ?? null);
  if (
    result &&
    (await currentMemberRole(tx)) === "staff" &&
    !(await canManageTeam(tx))
  ) {
    const identity = jobInput.pick({ customerId: true }).safeParse(result.data);
    if (!identity.success) return null;
    const [visible] = await tx
      .select({ id: customer.id })
      .from(customer)
      .where(
        and(
          eq(customer.businessId, tx.businessId),
          eq(customer.id, identity.data.customerId),
        ),
      );
    if (!visible) return null;
  }
  return result;
}
export async function listJobs(
  tx: TenantTx,
  query = "",
  assigneeUserId?: string,
  before?: { at: Date; version: string },
) {
  const role = await currentMemberRole(tx);
  if (role === "technician") assigneeUserId = tx.actor.id!;
  const staffScoped = role === "staff" && !(await canManageTeam(tx));
  const latest = tx
    .select({
      version: jobRecord.versionId,
      id: jobRecord.id,
      title: jobRecord.title,
      data: jobRecord.data,
      customerId: jobRecord.customerId,
      createdAt: jobRecord.costedAt,
      roNumber: jobRecord.roNumber,
    })
    .from(jobRecord)
    // Cancelled ROs stay on record but leave every list.
    .where(
      and(
        eq(jobRecord.businessId, tx.businessId),
        isNull(jobRecord.cancelledAt),
      ),
    )
    .as("latest_jobs");
  const pattern = `%${query
    .trim()
    .slice(0, 100)
    .replace(/[\\%_]/g, "\\$&")}%`;
  const costed = await tx
    .select()
    .from(latest)
    .where(
      and(
        before
          ? sql`(date_trunc('milliseconds',${latest.createdAt}),${latest.version})<(${before.at.toISOString()}::timestamptz,${before.version}::uuid)`
          : undefined,
        query.trim()
          ? or(
              ilike(latest.title, pattern),
              // "1042" or "RO-1042" finds that RO.
              /^(ro[-\s#]*)?\d{1,9}$/i.test(query.trim())
                ? eq(latest.roNumber, Number(query.trim().replace(/\D/g, "")))
                : undefined,
              // Find the matching customers once and join on the indexed
              // id; comparing id::text to the JSON per RO scanned every
              // customer for every RO (2.6 s at 3,000 ROs).
              sql`${latest.customerId} in (select ${customer.id} from ${customer} where ${customer.businessId}=${tx.businessId} and ${customer.displayName} ilike ${pattern})`,
            )
          : undefined,
        assigneeUserId
          ? sql`exists(select 1 from ${jobAssignment} where ${jobAssignment.businessId}=${tx.businessId} and ${jobAssignment.jobId}=${latest.id} and ${jobAssignment.userId}=${assigneeUserId})`
          : undefined,
        staffScoped
          ? sql`exists(select 1 from ${customer} where ${customer.businessId}=${tx.businessId} and ${customer.id}=${latest.customerId})`
          : undefined,
      ),
    )
    // Order by the millisecond value the cursor can carry. Postgres stores
    // microseconds, but a JavaScript Date cannot; ordering on the finer value
    // would skip rows that share a millisecond with the previous page's last row.
    .orderBy(
      sql`date_trunc('milliseconds',${latest.createdAt}) desc`,
      desc(latest.version),
    )
    .limit(100);
  const documents = await documentJobs(
    tx,
    undefined,
    query,
    assigneeUserId,
    staffScoped,
    before,
  );
  return [...costed.map((j) => ({ ...j, documentOnly: false })), ...documents]
    .sort(
      (a, b) =>
        b.createdAt.getTime() - a.createdAt.getTime() ||
        (b.version > a.version ? 1 : b.version < a.version ? -1 : 0),
    )
    .slice(0, 100);
}

// Fetch stable keyset pages when computing a complete board or filtered list.
// The old 100-row limit must never hide an older unpaid or unfinished job.
export async function listAllJobs(
  tx: TenantTx,
  query = "",
  assigneeUserId?: string,
) {
  const rows: Awaited<ReturnType<typeof listJobs>> = [];
  let before: { at: Date; version: string } | undefined;
  for (;;) {
    const batch = await listJobs(tx, query, assigneeUserId, before);
    rows.push(...batch);
    if (batch.length < 100) return rows;
    const last = batch.at(-1)!;
    before = { at: last.createdAt, version: last.version };
  }
}

// Older imported estimates can have no job.costed activity. Read their frozen
// documents without inventing a cost history or modifying customer evidence.
async function documentJobs(
  tx: TenantTx,
  id?: string,
  query = "",
  assignee?: string,
  staffScoped = false,
  before?: { at: Date; version: string },
) {
  const pattern = `%${query
    .trim()
    .slice(0, 100)
    .replace(/[\\%_]/g, "\\$&")}%`;
  const latest = tx
    .selectDistinctOn([estimateVersion.quoteId])
    .from(estimateVersion)
    .where(
      and(
        eq(estimateVersion.businessId, tx.businessId),
        id ? eq(estimateVersion.quoteId, id) : undefined,
        sql`not exists(select 1 from ${activity} where ${activity.businessId}=${tx.businessId} and ${activity.subjectId}=${estimateVersion.quoteId} and ${activity.kind}='job.costed' and ${activity.subjectType}='job')`,
        query.trim()
          ? sql`(${estimateVersion.snapshot}->>'title' ilike ${pattern} or ${estimateVersion.snapshot}->>'customerName' ilike ${pattern})`
          : undefined,
        assignee
          ? sql`exists(select 1 from ${jobAssignment} where ${jobAssignment.businessId}=${tx.businessId} and ${jobAssignment.jobId}=${estimateVersion.quoteId} and ${jobAssignment.userId}=${assignee})`
          : undefined,
        staffScoped
          ? sql`exists(select 1 from ${customer} where ${customer.businessId}=${tx.businessId} and ${customer.id}=${estimateVersion.customerId})`
          : undefined,
      ),
    )
    .orderBy(estimateVersion.quoteId, desc(estimateVersion.version))
    .as("document_jobs");
  const rows = await tx
    .select()
    .from(latest)
    .where(
      before
        ? sql`(date_trunc('milliseconds',${latest.createdAt}),${latest.id})<(${before.at.toISOString()}::timestamptz,${before.version}::uuid)`
        : undefined,
    )
    .orderBy(
      sql`date_trunc('milliseconds',${latest.createdAt}) desc`,
      desc(latest.id),
    )
    .limit(100);
  return rows.map((v) => ({
    id: v.quoteId,
    version: v.id,
    title: v.snapshot.title,
    createdAt: v.createdAt,
    roNumber: null as number | null,
    documentOnly: true,
    data: {
      customerId: v.customerId,
      vehicleId: v.vehicleId ?? undefined,
      serviceAssetId: v.serviceAssetId ?? undefined,
      title: v.snapshot.title,
      parts: v.snapshot.lines
        .filter((l) => l.kind === "part")
        .map((l) => ({
          description: l.description,
          quantity: l.quantity,
          unitPriceCents: l.unitPriceCents,
          unitCostCents: null,
          taxable: l.taxable,
        })),
      labor: v.snapshot.lines
        .filter((l) => l.kind === "labor")
        .map((l) => ({
          description: l.description,
          estimatedHoursHundredths: Math.round(l.quantity * 100),
          actualHoursHundredths: null,
          sellRateCents: l.unitPriceCents,
          costRateCents: null,
          taxable: l.taxable,
        })),
    },
  }));
}

/** RO numbers by job id, for pages that hold job ids but not the job rows. */
export async function jobNumbers(
  tx: TenantTx,
  by: { customerId: string } | { ids: string[] },
): Promise<Map<string, number>> {
  if ("ids" in by && !by.ids.length) return new Map();
  const rows = await tx
    .select({ id: jobRecord.id, roNumber: jobRecord.roNumber })
    .from(jobRecord)
    .where(
      and(
        eq(jobRecord.businessId, tx.businessId),
        "ids" in by
          ? inArray(jobRecord.id, by.ids)
          : eq(jobRecord.customerId, by.customerId),
      ),
    );
  return new Map(rows.map((r) => [r.id, r.roNumber]));
}

/**
 * "RO-1012", "ro 1012", "#1012" or "1012": the RO with that number, if any.
 * Returns the job plus its customer and vehicle so search can show
 * "RO-1012 · Casey Walkthrough · 2020 Honda Civic".
 */
export async function findJobByNumber(tx: TenantTx, query: string) {
  // A leading zero is a VIN ending (…004352), not an RO.
  const m = /^(?:(ro|job)[-\s#]*|#)?([1-9]\d{0,8})$/i.exec(query.trim());
  if (!m) return null;
  const r = await tx.execute(sql`
    select j.id, j.ro_number, c.display_name as customer_name,
      v.year, v.make, v.model
    from app.job j
    left join app.customer c on c.business_id = j.business_id and c.id = j.customer_id
    left join app.vehicle v on v.business_id = j.business_id and v.id = j.vehicle_id
    where j.business_id = ${tx.businessId} and j.ro_number = ${Number(m[2])}
    limit 1`);
  const row = r.rows[0] as
    | {
        id: string;
        ro_number: number;
        customer_name: string | null;
        year: number | null;
        make: string | null;
        model: string | null;
      }
    | undefined;
  return row
    ? {
        id: row.id,
        roNumber: row.ro_number,
        customerName: row.customer_name,
        vehicle:
          [row.year, titleCase(row.make), row.model]
            .filter(Boolean)
            .join(" ") || null,
        // Typed with an RO/# prefix: they clearly mean the RO.
        explicit: Boolean(m[1]) || query.trim().startsWith("#"),
      }
    : null;
}
