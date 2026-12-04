import { expect, it } from "vitest";
import { withTenant } from "@/db/tenant";
import { prepareAppointmentEmail } from "@/domain/appointment-emails";
import { createAppointment } from "@/domain/appointments";
import { createCustomer, createVehicle } from "@/domain/customers";
import { addLocalDays, localDateKey } from "@/lib/timezone";
import { meta, seedTenant } from "../helpers/fixtures";

it("emails the customer the day, time and car when a visit is booked", async () => {
  const t = await seedTenant("Appointment email");
  const run = <T>(fn: Parameters<typeof withTenant<T>>[2]) =>
    withTenant(t.businessId, t.owner.actor, fn);
  const withEmail = await run((tx) =>
    createCustomer(tx, meta(), {
      firstName: "Avery",
      lastName: "Booked",
      email: "avery.booked@example.test",
    }),
  );
  const car = await run((tx) =>
    createVehicle(tx, meta(), {
      customerId: withEmail.id,
      year: 2003,
      make: "HONDA",
      model: "Accord",
    }),
  );
  const day = addLocalDays(localDateKey(new Date(), "America/Chicago"), 2);
  const visit = await run((tx) =>
    createAppointment(tx, meta(), {
      customerId: withEmail.id,
      vehicleId: car.id,
      localStartsAt: `${day}T10:30`,
      reason: "Oil change",
    }),
  );
  const booked = await run((tx) =>
    prepareAppointmentEmail(tx, visit.id, "booked"),
  );
  expect(booked?.email.to).toBe("avery.booked@example.test");
  expect(booked?.email.subject).toMatch(/^Appointment confirmed: .*10:30 AM/);
  expect(booked?.email.text).toContain("Hi Avery,");
  expect(booked?.email.text).toContain("Vehicle: 2003 Honda Accord");
  expect(booked?.email.text).toContain("For: Oil change");
  const moved = await run((tx) =>
    prepareAppointmentEmail(tx, visit.id, "moved"),
  );
  expect(moved?.email.subject).toMatch(/^Appointment moved:/);

  // No email on file, or a visit entered after it happened: nothing to send.
  const noEmail = await run((tx) =>
    createCustomer(tx, meta(), { firstName: "No", lastName: "Email" }),
  );
  const quiet = await run((tx) =>
    createAppointment(tx, meta(), {
      customerId: noEmail.id,
      localStartsAt: `${day}T11:30`,
    }),
  );
  expect(
    await run((tx) => prepareAppointmentEmail(tx, quiet.id, "booked")),
  ).toBeNull();
  const past = await run((tx) =>
    createAppointment(tx, meta(), {
      customerId: withEmail.id,
      localStartsAt: `${addLocalDays(day, -5)}T09:00`,
    }),
  );
  expect(
    await run((tx) => prepareAppointmentEmail(tx, past.id, "booked")),
  ).toBeNull();
});
