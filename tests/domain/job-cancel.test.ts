import { expect, it } from "vitest";
import { withTenant } from "@/db/tenant";
import { createCustomer, createVehicle } from "@/domain/customers";
import { listCustomerJobs } from "@/domain/customer-profile";
import { freezeEstimate } from "@/domain/estimates";
import { cancelJob } from "@/domain/job-cancel";
import { loadJobWorkflows } from "@/domain/job-workflow";
import { createJob, getJob, listAllJobs } from "@/domain/jobs";
import { signTestEstimate } from "../helpers/authorization";
import { meta, seedTenant } from "../helpers/fixtures";

async function setup(name: string) {
  const t = await seedTenant(name, { withStaff: true });
  const run = <T>(fn: Parameters<typeof withTenant<T>>[2]) =>
    withTenant(t.businessId, t.owner.actor, fn);
  const c = await run((tx) =>
    createCustomer(tx, meta(), { firstName: "Cancel", lastName: name }),
  );
  const v = await run((tx) =>
    createVehicle(tx, meta(), { customerId: c.id, make: "Honda" }),
  );
  const job = await run((tx) =>
    createJob(tx, {
      customerId: c.id,
      vehicleId: v.id,
      title: "Brakes",
      parts: [],
      labor: [
        {
          description: "Replace front brakes",
          estimatedHoursHundredths: 100,
          actualHoursHundredths: null,
          sellRateCents: 15000,
          costRateCents: 4000,
        },
        {
          description: "Replace cabin filter",
          estimatedHoursHundredths: 50,
          actualHoursHundredths: null,
          sellRateCents: 15000,
          costRateCents: 4000,
          recommendationSource: "advisor",
        },
      ],
    }),
  );
  return { t, run, c, v, job };
}

it("cancelling an RO hides it, stops its customer link and keeps its history", async () => {
  const { t, run, c, job } = await setup("Cancel one");
  const saved = await run((tx) => getJob(tx, job.id));
  await run((tx) =>
    freezeEstimate(tx, meta(), {
      jobId: job.id,
      expectedJobVersion: saved!.version,
      taxBps: 0,
      supplementReason: "",
      terms: "",
    }),
  );
  // Staff without team management cannot cancel.
  await expect(
    withTenant(t.businessId, t.staff!.actor, (tx) =>
      cancelJob(tx, meta(), { jobId: job.id, reason: "Wrong car" }),
    ),
  ).rejects.toThrow(/owner or a shop manager/);
  await expect(
    run((tx) => cancelJob(tx, meta(), { jobId: job.id, reason: " " })),
  ).rejects.toThrow(/why/i);

  const r = await run((tx) =>
    cancelJob(tx, meta(), { jobId: job.id, reason: "Estimate set up wrong" }),
  );
  expect(r.message).toBe("RO cancelled.");
  expect((await run((tx) => listAllJobs(tx))).map((j) => j.id)).not.toContain(
    job.id,
  );
  expect(
    (await run((tx) => listCustomerJobs(tx, c.id))).map((j) => j.id),
  ).not.toContain(job.id);
  const kept = await run((tx) => getJob(tx, job.id));
  expect(kept?.cancelledAt).toBeInstanceOf(Date);
  expect(kept?.cancelReason).toBe("Estimate set up wrong");
  const flow = (await run((tx) => loadJobWorkflows(tx, [job.id]))).get(job.id)!;
  expect(flow.latest?.estimate.revokedAt).toBeInstanceOf(Date);
  // Cancelling twice is harmless.
  expect(
    (
      await run((tx) =>
        cancelJob(tx, meta(), { jobId: job.id, reason: "Again" }),
      )
    ).message,
  ).toMatch(/already cancelled/);
});

it("declined work can be re-priced and sent again as a new estimate version", async () => {
  const { run, job } = await setup("Requote");
  const first = await run(async (tx) => {
    const saved = await getJob(tx, job.id);
    return freezeEstimate(tx, meta(), {
      jobId: job.id,
      expectedJobVersion: saved!.version,
      taxBps: 0,
      supplementReason: "",
      terms: "",
    });
  });
  // The customer approves the brakes and declines the filter.
  await signTestEstimate(
    first.path.split("/").pop()!,
    "Requote",
    ["labor-0"],
    meta(),
  );
  let flow = (await run((tx) => loadJobWorkflows(tx, [job.id]))).get(job.id)!;
  expect(flow.declined.map((l) => l.description)).toEqual([
    "Replace cabin filter",
  ]);
  // Lower the declined price and publish a revised estimate.
  const current = await run((tx) => getJob(tx, job.id));
  const data = current!.data as Parameters<typeof createJob>[1];
  await run((tx) =>
    createJob(tx, {
      ...data,
      jobId: job.id,
      expectedVersion: current!.version,
      labor: data.labor.map((l) =>
        l.description === "Replace cabin filter"
          ? { ...l, sellRateCents: 10000 }
          : l,
      ),
    }),
  );
  flow = (await run((tx) => loadJobWorkflows(tx, [job.id]))).get(job.id)!;
  expect(flow.changedSinceEstimate).toBe(true);
  const revised = await run(async (tx) => {
    const saved = await getJob(tx, job.id);
    return freezeEstimate(tx, meta(), {
      jobId: job.id,
      expectedJobVersion: saved!.version,
      taxBps: 0,
      supplementReason: "",
      terms: "",
    });
  });
  await signTestEstimate(
    revised.path.split("/").pop()!,
    "Requote",
    ["labor-0", "labor-1"],
    meta(),
  );
  flow = (await run((tx) => loadJobWorkflows(tx, [job.id]))).get(job.id)!;
  expect(flow.latest?.estimate.version).toBe(2);
  expect(flow.declined).toHaveLength(0);
  expect(
    flow.approved.find(
      (l) => l.kind === "labor" && l.description === "Replace cabin filter",
    )?.totalCents,
  ).toBe(5000);
});
