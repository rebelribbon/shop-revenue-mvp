"use server";
import { z } from "zod";
import {
  closeBookingSlot,
  decideBookingReservation,
  publishBookingSlots,
  publishSlotsInput,
} from "@/domain/booking-slots";
import { sendAppointmentEmail } from "@/domain/appointment-emails";
import { defineShopAction } from "./define";
export const publishBookingSlotsAction = defineShopAction({
  name: "publishBookingSlots",
  ownerOnly: true,
  input: publishSlotsInput,
  run: ({ tx, meta }, i) => publishBookingSlots(tx, meta, i),
});
export const closeBookingSlotAction = defineShopAction({
  name: "closeBookingSlot",
  ownerOnly: true,
  input: z.object({ slotId: z.uuid() }),
  run: ({ tx, meta }, i) => closeBookingSlot(tx, meta, i.slotId),
});
export const decideBookingReservationAction = defineShopAction({
  name: "decideBookingReservation",
  ownerOnly: true,
  input: z.object({
    reservationId: z.uuid(),
    decision: z.enum(["confirm", "decline"]),
  }),
  run: ({ tx, meta }, i) =>
    decideBookingReservation(tx, meta, i.reservationId, i.decision),
  persist: ({ message }) => ({ message }),
  afterCommit: async ({ confirmation, message }) => {
    await sendAppointmentEmail(confirmation);
    return { message };
  },
});
