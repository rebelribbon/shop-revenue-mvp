import { z } from "zod";

export const checkInInput = z
  .object({
    customerId: z.uuid().optional(),
    newCustomer: z
      .object({
        firstName: z.string().trim().min(1).max(100),
        lastName: z.string().trim().max(100),
        email: z.string().max(254).optional(),
        phone: z.string().max(40).optional(),
      })
      .strict()
      .optional(),
    vehicleId: z.uuid().optional(),
    newVehicle: z
      .object({
        year: z.number().int().min(1886).max(2200).nullable(),
        make: z.string().trim().min(1).max(100),
        model: z.string().trim().min(1).max(100),
        vin: z.string().max(17).optional(),
        plate: z.string().max(20).optional(),
      })
      .strict()
      .optional(),
    mileageIn: z.number().int().min(0).max(3000000).nullable(),
    concerns: z.string().trim().min(1).max(2000),
    technicianUserId: z.uuid().nullable(),
    advisorUserId: z.uuid().optional(),
    approvedInspection: z.boolean().optional(),
    inspectionMode: z.enum(["full", "quick", "skip"]).optional(),
    sourceRecoveryItemId: z.uuid().optional(),
    sourceContactActivityId: z.uuid().optional(),
    sourceAppointmentId: z.uuid().optional(),
  })
  .superRefine((input, ctx) => {
    if (Boolean(input.customerId) === Boolean(input.newCustomer))
      ctx.addIssue({
        code: "custom",
        path: ["customerId"],
        message: "Choose an existing customer or enter a new customer.",
      });
    if (Boolean(input.vehicleId) === Boolean(input.newVehicle))
      ctx.addIssue({
        code: "custom",
        path: ["vehicleId"],
        message: "Choose an existing vehicle or enter a new vehicle.",
      });
    if (input.newCustomer && input.vehicleId)
      ctx.addIssue({
        code: "custom",
        path: ["vehicleId"],
        message: "A new customer needs a new vehicle.",
      });
    if (input.sourceAppointmentId && (input.newCustomer || input.newVehicle))
      ctx.addIssue({
        code: "custom",
        path: ["sourceAppointmentId"],
        message: "Use the customer and vehicle saved on this appointment.",
      });
  });
