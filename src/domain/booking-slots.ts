import { sql } from "drizzle-orm";
import { z } from "zod";
import { runInContext, type TenantTx } from "@/db/tenant";
import { AppError, notFound } from "@/lib/errors";
import { localDateKey, localDateTimeToUtc, localTimeKey } from "@/lib/timezone";
import { assertOwner } from "./membership";
import { audit, type RequestMeta } from "./records";
import { prepareAppointmentEmail } from "./appointment-emails";
import { createAppointment } from "./appointments";

export type BookingSlot = {
  id: string;
  startsAt: string;
  endsAt: string;
  label: string;
};
export async function readBookingSlots(slug: string): Promise<BookingSlot[]> {
  if (!/^[a-z0-9]{12,32}$/.test(slug)) return [];
  return runInContext(null, { type: "customer", id: null }, async (tx) => {
    const r = await tx.execute(
      sql`select app.read_booking_slots(${slug}) as slots`,
    );
    return (r.rows[0]?.slots ?? []) as BookingSlot[];
  });
}
export const publishSlotsInput = z.object({
  startsAt: z.string().max(32),
  durationMinutes: z.coerce.number().int().min(15).max(480),
  count: z.coerce.number().int().min(1).max(16),
});
export async function publishBookingSlots(
  tx: TenantTx,
  meta: RequestMeta,
  input: z.infer<typeof publishSlotsInput>,
) {
  await assertOwner(tx);
  const i = publishSlotsInput.parse(input);
  const result = await tx.execute(
    sql`select timezone from app.business where id=${tx.businessId}`,
  );
  const starts = localDateTimeToUtc(
    i.startsAt,
    String(result.rows[0].timezone),
  );
  if (
    starts.getTime() < Date.now() + 2 * 3600000 ||
    starts.getTime() > Date.now() + 89 * 86400000
  )
    throw new AppError(
      "VALIDATION",
      "Choose a time at least two hours ahead and within the next 89 days.",
    );
  if (i.count * i.durationMinutes > 12 * 60)
    throw new AppError(
      "VALIDATION",
      "Publish up to 12 hours of availability at a time.",
    );
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${"booking-calendar:" + tx.businessId},0))`,
  );
  for (let n = 0; n < i.count; n++) {
    const at = new Date(starts.getTime() + n * i.durationMinutes * 60000);
    const end = new Date(at.getTime() + i.durationMinutes * 60000);
    await tx.execute(sql`insert into app.booking_slot(business_id,created_by_user_id,starts_at,ends_at)
      values(${tx.businessId},${tx.actor.id},${at.toISOString()}::timestamptz,${end.toISOString()}::timestamptz)
      on conflict(business_id,starts_at) do nothing`);
  }
  await audit(tx, meta, {
    action: "booking.slots_published",
    targetType: "business",
    targetId: tx.businessId,
    after: i,
  });
  return {
    message:
      "Booking times published. Calendar conflicts are hidden from customers.",
  };
}
export async function bookingSlotOverview(tx: TenantTx) {
  await assertOwner(tx);
  const slots = await tx.execute(
    sql`select id,starts_at,ends_at,active from app.booking_slot where business_id=${tx.businessId} and starts_at>now() order by starts_at limit 200`,
  );
  const pending =
    await tx.execute(sql`select r.id,r.customer_id,c.display_name,s.starts_at,s.ends_at from app.booking_reservation r
    join app.booking_slot s on s.business_id=r.business_id and s.id=r.slot_id
    join app.customer c on c.business_id=r.business_id and c.id=r.customer_id
    where r.business_id=${tx.businessId} and r.status='pending' order by s.starts_at limit 200`);
  return {
    slots: slots.rows as {
      id: string;
      starts_at: Date;
      ends_at: Date;
      active: boolean;
    }[],
    pending: pending.rows as {
      id: string;
      customer_id: string;
      display_name: string;
      starts_at: Date;
      ends_at: Date;
    }[],
  };
}
export async function closeBookingSlot(
  tx: TenantTx,
  meta: RequestMeta,
  id: string,
) {
  await assertOwner(tx);
  const r = await tx.execute(
    sql`update app.booking_slot set active=false where business_id=${tx.businessId} and id=${id}::uuid returning id`,
  );
  if (!r.rows.length) throw notFound("That booking time");
  await audit(tx, meta, {
    action: "booking.slot_closed",
    targetType: "booking_slot",
    targetId: id,
  });
  return {
    message:
      "Time removed from public availability. Existing requests are kept.",
  };
}
export async function decideBookingReservation(
  tx: TenantTx,
  meta: RequestMeta,
  id: string,
  decision: "confirm" | "decline",
) {
  await assertOwner(tx);
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${"booking-calendar:" + tx.businessId},0))`,
  );
  const r =
    await tx.execute(sql`select r.*,s.starts_at,s.ends_at,b.timezone from app.booking_reservation r
    join app.booking_slot s on s.business_id=r.business_id and s.id=r.slot_id join app.business b on b.id=r.business_id
    where r.business_id=${tx.businessId} and r.id=${id}::uuid for update of r`);
  const row = r.rows[0];
  if (!row) throw notFound("That booking request");
  if (row.status !== "pending")
    return { message: "This booking request was already reviewed." };
  let appointmentId: string | null = null;
  if (decision === "confirm") {
    const start = new Date(String(row.starts_at)),
      end = new Date(String(row.ends_at));
    if (start.getTime() <= Date.now())
      throw new AppError(
        "VALIDATION",
        "This time has passed. Decline it and arrange a new time with the customer.",
      );
    const conflicts =
      await tx.execute(sql`select 1 from app.appointment where business_id=${tx.businessId} and status='scheduled'
      and starts_at<${end.toISOString()}::timestamptz and coalesce(ends_at,starts_at+interval '1 hour')>${start.toISOString()}::timestamptz limit 1`);
    if (conflicts.rows.length)
      throw new AppError(
        "CONFLICT",
        "Another appointment now uses this time. Contact the customer to arrange another time.",
      );
    const timezone = String(row.timezone);
    const appointment = await createAppointment(tx, meta, {
      customerId: String(row.customer_id),
      localStartsAt:
        localDateKey(start, timezone) + "T" + localTimeKey(start, timezone),
      reason: "Online booking",
      notes:
        "Time requested online and confirmed by the shop. Contact the customer to confirm their visit.",
    });
    appointmentId = appointment.id;
    await tx.execute(
      sql`update app.appointment set ends_at=${end.toISOString()}::timestamptz where business_id=${tx.businessId} and id=${appointment.id}`,
    );
  }
  await tx.execute(
    sql`update app.booking_reservation set status=${decision === "confirm" ? "confirmed" : "declined"},appointment_id=${appointmentId}::uuid where business_id=${tx.businessId} and id=${id}::uuid`,
  );
  await audit(tx, meta, {
    action: "booking.request_reviewed",
    targetType: "booking_reservation",
    targetId: id,
    after: { decision, appointmentId },
  });
  const confirmation = appointmentId
    ? await prepareAppointmentEmail(tx, appointmentId, "booked")
    : null;
  return {
    confirmation,
    message:
      decision === "confirm"
        ? confirmation
          ? "Added to Appointments. The customer will be emailed a confirmation."
          : "Added to Appointments. Contact the customer to confirm the visit."
        : "Request declined. Contact the customer to arrange another time.",
  };
}
