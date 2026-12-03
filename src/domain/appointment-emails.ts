// Appointment confirmations: when the shop books or moves a visit, the
// customer gets an email with the day, time and the shop's address and phone.
// Built in the booking's transaction, sent after it commits; a failed email
// never undoes the booking.
import { and, eq } from "drizzle-orm";
import { appointment, business, customer, vehicle } from "@/db/schema";
import type { TenantTx } from "@/db/tenant";
import { safeErrorDiagnostic } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { formatPhone } from "@/lib/phone-format";
import { titleCase } from "@/lib/title-case";
import { emailProvider, type OutboundEmail } from "@/providers/email";

export type PreparedAppointmentEmail = {
  appointmentId: string;
  email: OutboundEmail;
};

export async function prepareAppointmentEmail(
  tx: TenantTx,
  appointmentId: string,
  kind: "booked" | "moved",
): Promise<PreparedAppointmentEmail | null> {
  const [row] = await tx
    .select({
      startsAt: appointment.startsAt,
      status: appointment.status,
      reason: appointment.reason,
      email: customer.email,
      firstName: customer.firstName,
      emailOff: customer.emailOptedOutAt,
      doNotContact: customer.doNotContact,
      year: vehicle.year,
      make: vehicle.make,
      model: vehicle.model,
      dba: business.dba,
      legalName: business.legalName,
      phone: business.phoneE164,
      line1: business.addressLine1,
      city: business.city,
      region: business.region,
      postal: business.postalCode,
      timezone: business.timezone,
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
      vehicle,
      and(
        eq(vehicle.businessId, appointment.businessId),
        eq(vehicle.id, appointment.vehicleId),
      ),
    )
    .innerJoin(business, eq(business.id, appointment.businessId))
    .where(
      and(
        eq(appointment.businessId, tx.businessId),
        eq(appointment.id, appointmentId),
      ),
    );
  if (!row || row.status !== "scheduled") return null;
  if (!row.email || row.emailOff || row.doNotContact) return null;
  // A visit already in the past (entered after the fact) needs no email.
  if (row.startsAt.getTime() <= Date.now()) return null;
  const shopName = row.dba?.trim() || row.legalName;
  const when = row.startsAt.toLocaleString("en-US", {
    timeZone: row.timezone || "America/Chicago",
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const car = [row.year, titleCase(row.make), row.model]
    .filter(Boolean)
    .join(" ");
  const address = [
    row.line1,
    [row.city, [row.region, row.postal].filter(Boolean).join(" ")]
      .filter(Boolean)
      .join(", "),
  ]
    .filter(Boolean)
    .join(", ");
  const phone = row.phone ? formatPhone(row.phone) : "";
  const text = [
    `Hi ${row.firstName || "there"},`,
    "",
    kind === "booked"
      ? `You're booked at ${shopName}.`
      : `Your visit at ${shopName} has moved.`,
    "",
    `When: ${when}`,
    car ? `Vehicle: ${car}` : "",
    row.reason ? `For: ${row.reason}` : "",
    address ? `Where: ${address}` : "",
    "",
    phone
      ? `Need to change it? Call or text us at ${phone}.`
      : "Need to change it? Reply to the shop or give us a call.",
    "",
    shopName,
  ]
    .filter((line, i, all) => line !== "" || all[i - 1] !== "")
    .join("\n");
  return {
    appointmentId,
    email: {
      to: row.email,
      subject: `${kind === "booked" ? "Appointment confirmed" : "Appointment moved"}: ${when} at ${shopName}`,
      text,
      fromName: shopName,
      metadata: { kind: `appointment_${kind}`, appointmentId },
    },
  };
}

export async function sendAppointmentEmail(
  r: PreparedAppointmentEmail | null | undefined,
) {
  if (!r) return false;
  try {
    await emailProvider().send(r.email);
    return true;
  } catch (error) {
    logger.warn({
      event: "appointment_email.failed",
      appointmentId: r.appointmentId,
      ...safeErrorDiagnostic(error),
    });
    return false;
  }
}
