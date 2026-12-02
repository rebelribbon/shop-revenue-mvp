"use server";
import { checkInInput } from "@/lib/check-in-input";
import { normalizeEmail, normalizePhone } from "@/lib/normalize";
import { createCustomer, createVehicle } from "@/domain/customers";
import { getInspectionMediaRequirements } from "@/domain/inspection-media-settings";
import { assignJob } from "@/domain/assignments";
import { currentMemberRole } from "@/domain/membership";
import { prepareHandoffPing, sendHandoffPing } from "@/domain/handoff-pings";
import { createJob } from "@/domain/jobs";
import { lockAppointmentForCheckIn } from "@/domain/appointments";
import { checkInTitle } from "@/lib/check-in";
import { defineShopAction } from "./define";

// Vehicle check-in: opens the RO with what the advisor knows at the counter
// (customer, vehicle, miles, concerns) and hands it to a technician. Parts,
// labor and prices come later, when the estimate is built.
export const checkInAction = defineShopAction({
  name: "checkInVehicle",
  input: checkInInput,
  run: async ({ tx, meta }, i) => {
    if (i.sourceAppointmentId)
      await lockAppointmentForCheckIn(tx, i.sourceAppointmentId);
    // Check-in must assign an advisor before the inspection-first RO is saved.
    // One-person owner shops can own the advisor and technician roles at once.
    const advisorUserId =
      i.advisorUserId ?? (tx.actor.type === "user" ? tx.actor.id : null);
    const owner = (await currentMemberRole(tx)) === "owner";
    // Customer, vehicle, assignments and RO all commit in the same transaction.
    // Duplicate-contact checks and membership permissions remain in the domain.
    const customerId = i.newCustomer
      ? (
          await createCustomer(tx, meta, {
            firstName: i.newCustomer.firstName,
            lastName: i.newCustomer.lastName,
            email: i.newCustomer.email
              ? normalizeEmail(i.newCustomer.email)
              : null,
            phoneE164: i.newCustomer.phone
              ? normalizePhone(i.newCustomer.phone)
              : null,
            assignedUserId: advisorUserId ?? undefined,
          })
        ).id
      : i.customerId!;
    const vehicleId = i.newVehicle
      ? (
          await createVehicle(tx, meta, {
            ...i.newVehicle,
            customerId,
            mileage: i.mileageIn,
          })
        ).id
      : i.vehicleId!;
    const mode =
      i.inspectionMode ??
      (await getInspectionMediaRequirements(tx)).checklistMode;
    const inspectionTemplateVersion =
      mode === "quick"
        ? "quick-2026"
        : mode === "skip"
          ? "skip-2026"
          : "approved-2026";
    const job = await createJob(tx, {
      advisorUserId: advisorUserId ?? undefined,
      customerId,
      vehicleId,
      title: checkInTitle(i.concerns),
      // Estimate pricing waits for the technician's inspection.
      inspectionFirst: true,
      ...(i.approvedInspection ? { inspectionTemplateVersion } : {}),
      mileageIn: i.mileageIn,
      concerns: i.concerns,
      sourceRecoveryItemId: i.sourceRecoveryItemId,
      sourceContactActivityId: i.sourceContactActivityId,
      sourceAppointmentId: i.sourceAppointmentId,
      parts: [],
      labor: [],
    });
    // createJob records the advisor and customer ownership atomically.
    // When no technician was selected, the owner becomes their own tech.
    const technicianUserId =
      i.technicianUserId ??
      (owner && tx.actor.type === "user" ? tx.actor.id : null);
    const assigned = technicianUserId
      ? await assignJob(tx, meta, {
          jobId: job.id,
          userId: technicianUserId,
        })
      : null;
    return {
      id: job.id,
      tech: assigned?.tech ?? null,
      ping: assigned?.handoff ? await prepareHandoffPing(tx, job.id) : null,
    };
  },
  persist: (r) => ({ ...r, ping: null }),
  afterCommit: async ({ ping, ...r }) => ({
    ...r,
    emailed: await sendHandoffPing(ping),
  }),
});
