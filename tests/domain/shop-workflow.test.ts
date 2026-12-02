import { expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { activity, jobRecord } from "@/db/schema";
import { withTenant } from "@/db/tenant";
import { createCustomer, createVehicle } from "@/domain/customers";
import { createJob, getJob, jobInput, listAllJobs } from "@/domain/jobs";
import {
  getShopWorkflow,
  saveShopWorkflow,
  setJobHold,
  jobHolds,
} from "@/domain/shop-workflow";
import { markedUpPrice, markupMatrix } from "@/lib/shop-workflow";
import { meta, seedTenant } from "../helpers/fixtures";

it("keeps jobs older than the first database page searchable without duplicate revisions", async () => {
  const t = await seedTenant("Job pages");
  await withTenant(t.businessId, t.owner.actor, async (tx) => {
    const c = await createCustomer(tx, meta(), {
      firstName: "Pages",
      lastName: "Customer",
    });
    const v = await createVehicle(tx, meta(), {
      customerId: c.id,
      make: "Honda",
    });
    for (let i = 0; i < 103; i++)
      await createJob(
        tx,
        jobInput.parse({
          customerId: c.id,
          vehicleId: v.id,
          title: `Job ${i}`,
          parts: [],
          labor: [],
        }),
      );
    const all = await listAllJobs(tx);
    expect(all).toHaveLength(103);
    expect(new Set(all.map((j) => j.id)).size).toBe(103);
    expect(all.some((j) => j.title === "Job 0")).toBe(true);
    expect(await listAllJobs(tx, "Job 0")).toHaveLength(1);
  });
});

it("prices each cost tier at its boundary and preserves unknown costs", () => {
  const tiers = markupMatrix.parse([
    { upToCents: 10000, markupBps: 10000 },
    { upToCents: null, markupBps: 5000 },
  ]);
  expect(markedUpPrice(9999, tiers)).toBe(19998);
  expect(markedUpPrice(10000, tiers)).toBe(20000);
  expect(markedUpPrice(10001, tiers)).toBe(15002);
  expect(markedUpPrice(null, tiers)).toBeNull();
  expect(markedUpPrice(100, [])).toBeNull();
  expect(
    markupMatrix.safeParse([
      { upToCents: null, markupBps: 0 },
      { upToCents: 100, markupBps: 0 },
    ]).success,
  ).toBe(false);
  expect(
    markupMatrix.safeParse([{ upToCents: 100, markupBps: 0 }]).success,
  ).toBe(false);
});

it("keeps current jobs in a table while retaining revisions, holds and tenant boundaries", async () => {
  const a = await seedTenant("Current jobs", { withStaff: true }),
    b = await seedTenant("Other current jobs");
  const run = <T>(fn: Parameters<typeof withTenant<T>>[2]) =>
    withTenant(a.businessId, a.owner.actor, fn);
  const { job, input } = await run(async (tx) => {
    const customer = await createCustomer(tx, meta(), {
      firstName: "Job projection",
      lastName: "Test",
    });
    const vehicle = await createVehicle(tx, meta(), {
      customerId: customer.id,
      make: "Honda",
    });
    const input = jobInput.parse({
      customerId: customer.id,
      vehicleId: vehicle.id,
      title: "First draft",
      parts: [],
      labor: [],
    });
    return { job: await createJob(tx, input), input };
  });
  const first = await run((tx) => getJob(tx, job.id));
  await run((tx) =>
    createJob(tx, {
      ...input,
      jobId: job.id,
      expectedVersion: first!.version,
      title: "Revised draft",
    }),
  );
  const latest = await run((tx) => getJob(tx, job.id));
  expect(latest?.title).toBe("Revised draft");
  expect(latest?.version).not.toBe(first?.version);
  expect(
    await run((tx) =>
      tx.select().from(jobRecord).where(eq(jobRecord.id, job.id)),
    ),
  ).toHaveLength(1);
  expect(
    await run((tx) =>
      tx.select().from(activity).where(eq(activity.subjectId, job.id)),
    ),
  ).toHaveLength(2);
  await expect(
    run((tx) =>
      tx.execute(
        sql`update app.job set title='Invented title' where id=${job.id}`,
      ),
    ),
  ).rejects.toMatchObject({
    cause: { message: expect.stringMatching(/projection/) },
  });
  expect(
    await withTenant(b.businessId, b.owner.actor, (tx) => getJob(tx, job.id)),
  ).toBeNull();
  expect(
    await withTenant(a.businessId, a.staff!.actor, (tx) =>
      tx.select().from(jobRecord).where(eq(jobRecord.id, job.id)),
    ),
  ).toEqual([]);
  await run((tx) =>
    setJobHold(tx, meta(), {
      jobId: job.id,
      reason: "parts",
      note: "Pads arriving tomorrow",
    }),
  );
  const held = (await run((tx) => jobHolds(tx, [job.id]))).get(job.id)!;
  expect(held.reason).toBe("parts");
  await run((tx) =>
    setJobHold(tx, meta(), {
      jobId: job.id,
      reason: "parts",
      note: "Pads arriving tomorrow",
    }),
  );
  expect((await run((tx) => jobHolds(tx, [job.id]))).get(job.id)?.since).toBe(
    held.since,
  );
  await run((tx) =>
    setJobHold(tx, meta(), {
      jobId: job.id,
      reason: null,
      note: "Parts received",
    }),
  );
  expect(
    (await run((tx) => jobHolds(tx, [job.id]))).get(job.id)?.reason,
  ).toBeNull();
  await expect(
    withTenant(b.businessId, b.owner.actor, (tx) =>
      setJobHold(tx, meta(), { jobId: job.id, reason: "parts", note: "" }),
    ),
  ).rejects.toThrow();
  const settings = {
    partsMarkup: [{ upToCents: null, markupBps: 4000 }],
    brand: { contactName: "Service advisor", tagline: "Local service" },
  };
  await run((tx) => saveShopWorkflow(tx, meta(), settings));
  expect((await run(getShopWorkflow)).partsMarkup).toEqual(
    settings.partsMarkup,
  );
  await expect(
    withTenant(a.businessId, a.staff!.actor, (tx) =>
      saveShopWorkflow(tx, meta(), settings),
    ),
  ).rejects.toThrow();
});
