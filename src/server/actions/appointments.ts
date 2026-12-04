"use server";
import { z } from "zod";
import {
  createAppointment,
  rescheduleAppointment,
  setAppointmentStatus,
} from "@/domain/appointments";
import {
  prepareAppointmentEmail,
  sendAppointmentEmail,
} from "@/domain/appointment-emails";
import { defineShopAction } from "./define";

export const createAppointmentAction = defineShopAction({
  name: "createAppointment",
  input: z.object({
    customerId: z.uuid(),
    sourceRecoveryItemId: z.uuid().optional(),
    sourceContactActivityId: z.uuid().optional(),
    serviceAssetId: z.union([z.uuid(), z.literal("")]).optional(),
    vehicleId: z.string().optional().or(z.literal("")),
    startsAt: z.string().min(1).max(32),
    reason: z.string().max(200).optional().or(z.literal("")),
    notes: z.string().max(5000).optional().or(z.literal("")),
  }),
  run: async ({ tx, meta }, input) => {
    const row = await createAppointment(tx, meta, {
      customerId: input.customerId,
      sourceRecoveryItemId: input.sourceRecoveryItemId,
      sourceContactActivityId: input.sourceContactActivityId,
      vehicleId: input.vehicleId || null,
      serviceAssetId: input.serviceAssetId || null,
      localStartsAt: input.startsAt,
      reason: input.reason || null,
      notes: input.notes || null,
    });
    return {
      id: row.id,
      confirmation: await prepareAppointmentEmail(tx, row.id, "booked"),
    };
  },
  persist: (row) => ({
    id: row.id,
    confirmation: null,
    message: "Appointment scheduled.",
  }),
  afterCommit: async ({ id, confirmation }) => ({
    id,
    message: !confirmation
      ? "Appointment scheduled."
      : (await sendAppointmentEmail(confirmation))
        ? "Appointment scheduled. The customer was emailed a confirmation."
        : "Appointment scheduled. The confirmation email couldn’t be sent.",
  }),
});

export const setAppointmentStatusAction = defineShopAction({
  name: "setAppointmentStatus",
  input: z.object({
    appointmentId: z.uuid(),
    status: z.enum(["scheduled", "completed", "cancelled", "no_show"]),
  }),
  run: ({ tx, meta }, input) =>
    setAppointmentStatus(tx, meta, input.appointmentId, input.status),
  persist: (row) => ({
    id: row.id,
    message: row.billed
      ? `Visit done. Invoice #${row.billed.number} is ready to send from Invoices.`
      : row.servicePlanId && row.status === "cancelled"
        ? "Visit skipped. The rest of the plan stays on the calendar."
        : "Appointment updated.",
  }),
});

export const rescheduleAppointmentAction = defineShopAction({
  name: "rescheduleAppointment",
  input: z.object({
    appointmentId: z.uuid(),
    startsAt: z.string().min(1).max(32),
  }),
  run: async ({ tx, meta }, input) => {
    const row = await rescheduleAppointment(
      tx,
      meta,
      input.appointmentId,
      input.startsAt,
    );
    return {
      id: row.id,
      notice: await prepareAppointmentEmail(tx, row.id, "moved"),
    };
  },
  persist: (row) => ({ id: row.id, notice: null, message: "Visit moved." }),
  afterCommit: async ({ id, notice }) => ({
    id,
    message:
      notice && (await sendAppointmentEmail(notice))
        ? "Visit moved. The customer was emailed the new time."
        : "Visit moved.",
  }),
});
