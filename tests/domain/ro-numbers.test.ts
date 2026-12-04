import { expect, it } from "vitest";
import { withTenant } from "@/db/tenant";
import { createCustomer, createVehicle } from "@/domain/customers";
import { createJob, findJobByNumber, getJob, listJobs } from "@/domain/jobs";
import { jobReference } from "@/lib/job-reference";
import { meta, seedTenant } from "../helpers/fixtures";

const labor = [
  {
    description: "Diagnose",
    estimatedHoursHundredths: 100,
    actualHoursHundredths: null,
    sellRateCents: 15000,
    costRateCents: 4000,
  },
];

it("each shop's ROs count up from 1001, and edits keep the number", async () => {
  const a = await seedTenant("RO numbers A");
  const b = await seedTenant("RO numbers B");
  const open = async (t: typeof a, title: string) => {
    const run = <T>(fn: Parameters<typeof withTenant<T>>[2]) =>
      withTenant(t.businessId, t.owner.actor, fn);
    const c = await run((tx) =>
      createCustomer(tx, meta(), { firstName: "Num", lastName: title }),
    );
    const v = await run((tx) =>
      createVehicle(tx, meta(), { customerId: c.id, make: "Ford" }),
    );
    const job = await run((tx) =>
      createJob(tx, {
        customerId: c.id,
        vehicleId: v.id,
        title,
        parts: [],
        labor,
      }),
    );
    return { run, c, v, job };
  };
  const first = await open(a, "First");
  const second = await open(a, "Second");
  // A price change re-saves the RO; it must not use up a number.
  const saved = await first.run((tx) => getJob(tx, first.job.id));
  await first.run((tx) =>
    createJob(tx, {
      jobId: first.job.id,
      expectedVersion: saved!.version,
      customerId: first.c.id,
      vehicleId: first.v.id,
      title: "First, repriced",
      parts: [],
      labor,
    }),
  );
  const third = await open(a, "Third");
  const otherShop = await open(b, "Other shop");

  const numberOf = (o: typeof first) =>
    o.run(async (tx) => (await getJob(tx, o.job.id))!.roNumber);
  expect(await numberOf(first)).toBe(1001);
  expect(await numberOf(second)).toBe(1002);
  expect(await numberOf(third)).toBe(1003);
  expect(await numberOf(otherShop)).toBe(1001);
  expect(jobReference(first.job.id, true, 1001)).toBe("RO-1001");

  // Searching "RO-1002" or "1002" finds that RO.
  for (const q of ["RO-1002", "1002"]) {
    const found = await second.run((tx) => listJobs(tx, q));
    expect(found.map((j) => j.id)).toEqual([second.job.id]);
  }

  // Quick find: "RO-1002", "#1002" and "1002" all find it; a VIN ending
  // with a leading zero does not.
  for (const q of ["RO-1002", "ro 1002", "#1002", "1002"]) {
    const hit = await second.run((tx) => findJobByNumber(tx, q));
    expect(hit?.id).toBe(second.job.id);
    expect(hit?.customerName).toContain("Second");
  }
  expect(
    (await second.run((tx) => findJobByNumber(tx, "RO-1002")))?.explicit,
  ).toBe(true);
  expect(
    (await second.run((tx) => findJobByNumber(tx, "1002")))?.explicit,
  ).toBe(false);
  expect(await second.run((tx) => findJobByNumber(tx, "001002"))).toBeNull();
  expect(await second.run((tx) => findJobByNumber(tx, "RO-9999"))).toBeNull();
});
