import { expect, it } from "vitest";
import { withTenant } from "@/db/tenant";
import { createCustomer, createVehicle } from "@/domain/customers";
import {
  createAppointment,
  lockAppointmentForCheckIn,
  setAppointmentStatus,
} from "@/domain/appointments";
import { createJob } from "@/domain/jobs";
import { meta, seedTenant } from "../helpers/fixtures";

async function fixture() {
  const tenant = await seedTenant("Appointment check-in");
  const owner = <T>(fn: Parameters<typeof withTenant<T>>[2]) =>
    withTenant(tenant.businessId, tenant.owner.actor, fn);
  const customer = await owner((tx) =>
    createCustomer(tx, meta(), {
      firstName: "Appointment",
      lastName: "Customer",
    }),
  );
  const vehicle = await owner((tx) =>
    createVehicle(tx, meta(), { customerId: customer.id, make: "Honda" }),
  );
  const visit = await owner((tx) =>
    createAppointment(tx, meta(), {
      customerId: customer.id,
      vehicleId: vehicle.id,
      localStartsAt: "2026-11-29T09:00",
      reason: "Brake vibration",
    }),
  );
  const checkIn = () =>
    owner(async (tx) => {
      await lockAppointmentForCheckIn(tx, visit.id);
      return createJob(tx, {
        customerId: customer.id,
        vehicleId: vehicle.id,
        sourceAppointmentId: visit.id,
        title: "Brake vibration",
        parts: [],
        labor: [],
      });
    });
  return { owner, visit, checkIn };
}

it("creates only one RO when the same appointment is checked in simultaneously", async () => {
  const f = await fixture();
  const results = await Promise.allSettled([f.checkIn(), f.checkIn()]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const failed = results.find((r) => r.status === "rejected");
  expect(failed?.status === "rejected" && failed.reason).toMatchObject({
    code: "CONFLICT",
  });
});

it("rejects canceled appointments and appointments belonging to another shop", async () => {
  const f = await fixture();
  await f.owner((tx) =>
    setAppointmentStatus(tx, meta(), f.visit.id, "cancelled"),
  );
  await expect(f.checkIn()).rejects.toMatchObject({
    code: "INVALID_TRANSITION",
  });
  const other = await seedTenant("Other appointment shop");
  await expect(
    withTenant(other.businessId, other.owner.actor, (tx) =>
      lockAppointmentForCheckIn(tx, f.visit.id),
    ),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
});
