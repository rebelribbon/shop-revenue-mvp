import { testPolicySnapshot } from "../helpers/policy";
import { signTestEstimate as signEstimate } from "../helpers/authorization";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { estimateVersion } from "@/db/schema";
import { withTenant } from "@/db/tenant";
import { createCustomer, createVehicle } from "@/domain/customers";
import { createJob } from "@/domain/jobs";
import { earlierDeclinedWork } from "@/domain/declined-work";
import { newToken } from "@/lib/tokens";
import { meta, seedTenant } from "../helpers/fixtures";

async function declinedBrakeJob() {
  const t = await seedTenant("Declined again", { withStaff: true });
  const run = <T>(fn: Parameters<typeof withTenant<T>>[2]) =>
    withTenant(t.businessId, t.owner.actor, fn);
  const c = await run((tx) =>
    createCustomer(tx, meta(), { firstName: "Price", lastName: "Shopper" }),
  );
  const v = await run((tx) =>
    createVehicle(tx, meta(), {
      customerId: c.id,
      make: "Ford",
      model: "F-150",
    }),
  );
  const job = await run((tx) =>
    createJob(tx, {
      customerId: c.id,
      vehicleId: v.id,
      title: "Brakes",
      parts: [
        {
          description: "Front brake job · Pads",
          quantity: 1,
          unitCostCents: 4500,
          unitPriceCents: 9000,
        },
      ],
      labor: [
        {
          description: "Front brake job",
          estimatedHoursHundredths: 150,
          actualHoursHundredths: null,
          sellRateCents: 15000,
          costRateCents: 3500,
        },
      ],
    }),
  );
  const token = newToken();
  await run(async (tx) =>
    tx.insert(estimateVersion).values({
      businessId: t.businessId,
      customerId: c.id,
      vehicleId: v.id,
      quoteId: job.id,
      version: 1,
      tokenHash: token.hash,
      expiresAt: new Date(Date.now() + 30 * 86400000),
      snapshot: {
        authorizationPolicy: await testPolicySnapshot(),
        title: "Brakes",
        shopName: "Shop",
        customerName: "Price Shopper",
        vehicleLabel: "Ford F-150",
        lines: [
          {
            id: "part-0",
            description: "Front brake job · Pads",
            kind: "part",
            quantity: 1,
            unitPriceCents: 9000,
            totalCents: 9000,
          },
          {
            id: "labor-0",
            description: "Front brake job",
            kind: "labor",
            quantity: 1.5,
            unitPriceCents: 15000,
            totalCents: 22500,
          },
        ],
        subtotalCents: 31500,
        taxBps: 0,
        taxCents: 0,
        totalCents: 31500,
        terms: "",
      },
    }),
  );
  // Decline everything.
  await signEstimate(token.token, "Price Shopper", [], meta());
  return { run, customerId: c.id, vehicleId: v.id, jobId: job.id };
}

describe("work declined on an earlier visit", () => {
  it("comes back as one priced repair with its costs and declined-work links", async () => {
    const f = await declinedBrakeJob();
    const [repair, ...rest] = await f.run((tx) =>
      earlierDeclinedWork(tx, {
        jobId: randomUUID(),
        customerId: f.customerId,
        vehicleId: f.vehicleId,
      }),
    );
    expect(rest).toHaveLength(0);
    expect(repair).toMatchObject({
      name: "Front brake job",
      totalCents: 31500,
      labor: {
        estimatedHoursHundredths: 150,
        sellRateCents: 15000,
        costRateCents: 3500,
      },
      parts: [
        { description: "Pads", unitCostCents: 4500, unitPriceCents: 9000 },
      ],
    });
    expect(repair.labor.recommendationId).toBeTruthy();
    expect(repair.parts[0].recommendationId).toBeTruthy();
    expect(repair.parts[0].recommendationId).not.toBe(
      repair.labor.recommendationId,
    );
  });
  it("isn't offered on the RO it was declined on", async () => {
    const f = await declinedBrakeJob();
    expect(
      await f.run((tx) =>
        earlierDeclinedWork(tx, {
          jobId: f.jobId,
          customerId: f.customerId,
          vehicleId: f.vehicleId,
        }),
      ),
    ).toEqual([]);
  });
});
