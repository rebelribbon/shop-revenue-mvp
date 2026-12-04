import { and, asc, eq, gte, lt, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  appointment,
  activity,
  asset,
  business,
  customer,
  recoveryItem,
  servicePlan,
  vehicle,
} from "@/db/schema";
import type { TenantTx } from "@/db/tenant";
import {
  validateRecoverySource,
  validateContactSource,
} from "./recovery-source";
import { getServiceAsset } from "./service-assets";
import { loadJobWorkflows } from "./job-workflow";
import { jobStatus, type JobStatus } from "@/lib/job-status";
import { AppError, notFound } from "@/lib/errors";
import {
  addLocalDays,
  localDateKey,
  localDateTimeToUtc,
  localMidnightToUtc,
} from "@/lib/timezone";
import type { RequestMeta } from "./records";
import { audit, recordActivity } from "./records";
import { onPlanVisitStatus } from "./service-plans";

export async function lockAppointmentForCheckIn(
  tx: TenantTx,
  appointmentId: string,
) {
  const [visit] = await tx
    .select({ id: appointment.id, status: appointment.status })
    .from(appointment)
    .where(
      and(
        eq(appointment.businessId, tx.businessId),
        eq(appointment.id, appointmentId),
      ),
    )
    .for("update");
  if (!visit) throw notFound("That appointment");
  if (visit.status !== "scheduled")
    throw new AppError(
      "INVALID_TRANSITION",
      "Only a scheduled appointment can be checked in.",
    );
  const [existing] = await tx
    .select({ id: activity.subjectId })
    .from(activity)
    .where(
      and(
        eq(activity.businessId, tx.businessId),
        eq(activity.kind, "job.costed"),
        eq(
          sql<string>`${activity.data}->>'sourceAppointmentId'`,
          appointmentId,
        ),
      ),
    )
    .limit(1);
  if (existing)
    throw new AppError(
      "CONFLICT",
      "This appointment already has a repair order. Open the existing RO from the appointment.",
    );
}

async function shopTimezone(tx: TenantTx) {
  const [b] = await tx
    .select({ timezone: business.timezone })
    .from(business)
    .where(eq(business.id, tx.businessId));
  return b?.timezone || "America/Chicago";
}

export async function listAppointmentChoices(tx: TenantTx) {
  const customers = await tx
    .select({ id: customer.id, name: customer.displayName })
    .from(customer)
    .where(
      and(
        eq(customer.businessId, tx.businessId),
        eq(customer.status, "active"),
      ),
    )
    .orderBy(asc(customer.displayName));
  const vehicles = await tx
    .select({
      id: vehicle.id,
      customerId: vehicle.customerId,
      year: vehicle.year,
      make: vehicle.make,
      model: vehicle.model,
      plate: vehicle.plate,
    })
    .from(vehicle)
    .where(
      and(eq(vehicle.businessId, tx.businessId), eq(vehicle.status, "active")),
    );
  const serviceAssets = await tx
    .select({
      id: asset.id,
      customerId: asset.customerId,
      displayName: asset.displayName,
    })
    .from(asset)
    .where(
      and(
        eq(asset.businessId, tx.businessId),
        eq(asset.status, "active"),
        inArray(asset.type, ["property", "equipment"]),
      ),
    );
  return { customers, vehicles, serviceAssets };
}

export async function createAppointment(
  tx: TenantTx,
  meta: RequestMeta,
  input: {
    customerId: string;
    sourceRecoveryItemId?: string;
    sourceContactActivityId?: string;
    vehicleId?: string | null;
    serviceAssetId?: string | null;
    localStartsAt: string;
    reason?: string | null;
    notes?: string | null;
  },
) {
  const [c] = await tx
    .select({ id: customer.id, name: customer.displayName })
    .from(customer)
    .where(
      and(
        eq(customer.businessId, tx.businessId),
        eq(customer.id, input.customerId),
        eq(customer.status, "active"),
      ),
    );
  if (!c) throw notFound("That customer");
  if (input.vehicleId && input.serviceAssetId)
    throw new AppError(
      "VALIDATION",
      "Choose a vehicle or service asset, not both.",
    );
  if (input.serviceAssetId)
    await getServiceAsset(tx, input.customerId, input.serviceAssetId);
  if (input.vehicleId) {
    const [v] = await tx
      .select({ id: vehicle.id })
      .from(vehicle)
      .where(
        and(
          eq(vehicle.businessId, tx.businessId),
          eq(vehicle.customerId, input.customerId),
          eq(vehicle.id, input.vehicleId),
          eq(vehicle.status, "active"),
        ),
      );
    if (!v) throw notFound("That vehicle");
  }
  await validateRecoverySource(
    tx,
    input.sourceRecoveryItemId,
    input.customerId,
    input.vehicleId,
    input.serviceAssetId,
  );
  await validateContactSource(
    tx,
    input.sourceContactActivityId,
    input.sourceRecoveryItemId,
  );
  const timezone = await shopTimezone(tx);
  const startsAt = localDateTimeToUtc(input.localStartsAt, timezone);
  const [row] = await tx
    .insert(appointment)
    .values({
      businessId: tx.businessId,
      createdByUserId: tx.actor.id,
      customerId: input.customerId,
      sourceRecoveryItemId: input.sourceRecoveryItemId ?? null,
      sourceContactActivityId: input.sourceContactActivityId ?? null,
      vehicleId: input.vehicleId || null,
      serviceAssetId: input.serviceAssetId || null,
      startsAt,
      reason: input.reason || null,
      notes: input.notes || null,
    })
    .returning();
  if (input.sourceRecoveryItemId)
    await tx
      .update(recoveryItem)
      .set({ status: "booked", snoozedUntil: null })
      .where(
        and(
          eq(recoveryItem.businessId, tx.businessId),
          eq(recoveryItem.id, input.sourceRecoveryItemId),
        ),
      );
  await audit(tx, meta, {
    action: "appointment.created",
    targetType: "appointment",
    targetId: row.id,
    after: { customerId: row.customerId, startsAt: row.startsAt.toISOString() },
  });
  await recordActivity(tx, {
    kind: "appointment.created",
    subjectType: "customer",
    subjectId: row.customerId,
    summary: `Visit booked for ${c.name}`,
    data: {
      appointmentId: row.id,
      sourceRecoveryItemId: row.sourceRecoveryItemId,
    },
  });
  return row;
}

export async function setAppointmentStatus(
  tx: TenantTx,
  meta: RequestMeta,
  appointmentId: string,
  status: "scheduled" | "completed" | "cancelled" | "no_show",
) {
  const [before] = await tx
    .select()
    .from(appointment)
    .where(
      and(
        eq(appointment.businessId, tx.businessId),
        eq(appointment.id, appointmentId),
      ),
    );
  if (!before) throw notFound("That appointment");
  // Booked visits move to a final state; a final state can only go back to
  // booked (an undo), never sideways (completed -> no-show).
  if (
    before.status === status ||
    (before.status !== "scheduled" && status !== "scheduled")
  )
    throw new AppError(
      "INVALID_TRANSITION",
      "That visit was already updated. Refresh to see its status.",
    );
  const [row] = await tx
    .update(appointment)
    .set({ status, updatedAt: new Date() })
    .where(
      and(
        eq(appointment.businessId, tx.businessId),
        eq(appointment.id, appointmentId),
      ),
    )
    .returning();
  await audit(tx, meta, {
    action: "appointment.status_updated",
    targetType: "appointment",
    targetId: row.id,
    before: { status: before.status },
    after: { status },
  });
  await recordActivity(tx, {
    kind: "appointment.updated",
    subjectType: "customer",
    subjectId: row.customerId,
    summary: `Visit marked ${visitStatusLabel(status).toLowerCase()}`,
    data: { appointmentId: row.id },
  });
  const billed = await onPlanVisitStatus(tx, meta, row, before.status);
  return { ...row, billed };
}

export const visitStatusLabel = (status: string) =>
  status === "scheduled"
    ? "Booked"
    : status === "no_show"
      ? "No-show"
      : status === "completed"
        ? "Completed"
        : status === "cancelled"
          ? "Cancelled"
          : status;

export async function rescheduleAppointment(
  tx: TenantTx,
  meta: RequestMeta,
  appointmentId: string,
  localStartsAt: string,
) {
  const [before] = await tx
    .select()
    .from(appointment)
    .where(
      and(
        eq(appointment.businessId, tx.businessId),
        eq(appointment.id, appointmentId),
      ),
    );
  if (!before) throw notFound("That appointment");
  if (before.status !== "scheduled")
    throw new AppError(
      "INVALID_TRANSITION",
      "Only booked visits can be moved. Book a new visit instead.",
    );
  const timezone = await shopTimezone(tx);
  const startsAt = localDateTimeToUtc(localStartsAt, timezone);
  // Keep the visit length if one was recorded.
  const endsAt =
    before.endsAt &&
    new Date(
      startsAt.getTime() +
        (before.endsAt.getTime() - before.startsAt.getTime()),
    );
  const [row] = await tx
    .update(appointment)
    .set({ startsAt, endsAt: endsAt ?? null, updatedAt: new Date() })
    .where(
      and(
        eq(appointment.businessId, tx.businessId),
        eq(appointment.id, appointmentId),
      ),
    )
    .returning();
  await audit(tx, meta, {
    action: "appointment.rescheduled",
    targetType: "appointment",
    targetId: row.id,
    before: { startsAt: before.startsAt.toISOString() },
    after: { startsAt: row.startsAt.toISOString() },
  });
  await recordActivity(tx, {
    kind: "appointment.updated",
    subjectType: "customer",
    subjectId: row.customerId,
    summary: `Visit moved to ${row.startsAt.toLocaleString("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`,
    data: { appointmentId: row.id },
  });
  return row;
}

export async function listVisitsRange(
  tx: TenantTx,
  startDay: string,
  endDay: string,
) {
  const timezone = await shopTimezone(tx),
    start = localMidnightToUtc(startDay, timezone),
    end = localMidnightToUtc(endDay, timezone);
  const property = alias(asset, "appointment_service_property");
  const rows = await tx
    .select({
      id: appointment.id,
      customerId: appointment.customerId,
      customerName: customer.displayName,
      sourceRecoveryItemId: appointment.sourceRecoveryItemId,
      sourceContactActivityId: appointment.sourceContactActivityId,
      vehicleId: appointment.vehicleId,
      serviceAssetId: appointment.serviceAssetId,
      serviceAssetName: asset.displayName,
      serviceAddress: sql<string>`concat_ws(', ',
      coalesce(NULLIF(${asset.details}->>'addressLine1',''),NULLIF(${property.details}->>'addressLine1','')),
      coalesce(NULLIF(${asset.details}->>'addressLine2',''),NULLIF(${property.details}->>'addressLine2','')),
      coalesce(NULLIF(${asset.details}->>'city',''),NULLIF(${property.details}->>'city','')),
      coalesce(NULLIF(${asset.details}->>'region',''),NULLIF(${property.details}->>'region','')),
      coalesce(NULLIF(${asset.details}->>'postalCode',''),NULLIF(${property.details}->>'postalCode','')))`,
      startsAt: appointment.startsAt,
      reason: appointment.reason,
      notes: appointment.notes,
      status: appointment.status,
      servicePlanId: appointment.servicePlanId,
      planJobId: servicePlan.quoteId,
      planRepeat: sql<Record<string, unknown> | null>`${servicePlan.repeat}`,
      planBilling: servicePlan.billing,
      planInvoiceId: appointment.planInvoiceId,
      assignedUserId: appointment.assignedUserId,
      year: vehicle.year,
      make: vehicle.make,
      model: vehicle.model,
      plate: vehicle.plate,
    })
    .from(appointment)
    .innerJoin(
      customer,
      and(
        eq(customer.businessId, appointment.businessId),
        eq(customer.id, appointment.customerId),
      ),
    )
    .leftJoin(
      asset,
      and(
        eq(asset.businessId, appointment.businessId),
        eq(asset.id, appointment.serviceAssetId),
      ),
    )
    .leftJoin(
      property,
      and(
        eq(property.businessId, asset.businessId),
        eq(property.customerId, asset.customerId),
        eq(property.id, asset.parentAssetId),
      ),
    )
    .leftJoin(
      vehicle,
      and(
        eq(vehicle.businessId, appointment.businessId),
        eq(vehicle.id, appointment.vehicleId),
      ),
    )
    .leftJoin(
      servicePlan,
      and(
        eq(servicePlan.businessId, appointment.businessId),
        eq(servicePlan.id, appointment.servicePlanId),
      ),
    )
    .where(
      and(
        eq(appointment.businessId, tx.businessId),
        gte(appointment.startsAt, start),
        lt(appointment.startsAt, end),
      ),
    )
    .orderBy(asc(appointment.startsAt));
  return { timezone, rows };
}
export async function listTodayTomorrow(tx: TenantTx, now = new Date()) {
  const timezone = await shopTimezone(tx),
    today = localDateKey(now, timezone),
    tomorrow = addLocalDays(today, 1);
  const { rows } = await listVisitsRange(tx, today, addLocalDays(today, 2));
  return {
    timezone,
    today: rows.filter((r) => localDateKey(r.startsAt, timezone) === today),
    tomorrow: rows.filter(
      (r) => localDateKey(r.startsAt, timezone) === tomorrow,
    ),
  };
}

/**
 * The RO opened from each visit, so the calendar can say "Open RO-1012 ·
 * Done, not billed" and show its technician instead of offering a second
 * check-in for a car that is already in the shop.
 */
export async function visitJobs(
  tx: TenantTx,
  appointmentIds: string[],
): Promise<
  Map<
    string,
    {
      jobId: string;
      roNumber: number;
      status: JobStatus;
      techUserId: string | null;
    }
  >
> {
  if (!appointmentIds.length) return new Map();
  const r = await tx.execute(sql`
    select distinct on (a.data->>'sourceAppointmentId')
      a.data->>'sourceAppointmentId' as appointment_id,
      j.id as job_id, j.ro_number,
      (select ja.user_id from app.job_assignment ja
        where ja.business_id = j.business_id and ja.job_id = j.id
        order by ja.created_at desc limit 1) as tech_user_id
    from app.activity a
    join app.job j on j.business_id = a.business_id and j.id = a.subject_id
    where a.business_id = ${tx.businessId}
      and a.kind = 'job.costed'
      and a.data->>'sourceAppointmentId' in (${sql.join(
        appointmentIds.map((id) => sql`${id}`),
        sql`, `,
      )})
      and j.cancelled_at is null
    order by a.data->>'sourceAppointmentId', a.occurred_at`);
  const rows = r.rows as {
    appointment_id: string;
    job_id: string;
    ro_number: number;
    tech_user_id: string | null;
  }[];
  const flows = await loadJobWorkflows(
    tx,
    rows.map((row) => row.job_id),
  );
  return new Map(
    rows.map((row) => [
      row.appointment_id,
      {
        jobId: row.job_id,
        roNumber: row.ro_number,
        status: jobStatus(flows.get(row.job_id)!),
        techUserId: row.tech_user_id,
      },
    ]),
  );
}
