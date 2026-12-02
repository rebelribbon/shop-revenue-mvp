import { expect, it } from "vitest";
import { withTenant } from "@/db/tenant";
import { createCustomer, createVehicle } from "@/domain/customers";
import { freezeEstimate } from "@/domain/estimates";
import { loadJobWorkflows } from "@/domain/job-workflow";
import { createJob, getJob } from "@/domain/jobs";
import {
  getTechnicianRepairs,
  saveRepairGroup,
  saveRepairQa,
  submitCompletedRepairs,
} from "@/domain/technician-repairs";
import { lineName, repairGroups } from "@/lib/repair-groups";
import { FINDING_BLANK, findingSuggestions } from "@/lib/shop-workflow";
import { signTestEstimate } from "../helpers/authorization";
import { meta, seedTenant } from "../helpers/fixtures";

it("groups each part under its repair and shows the part's own name", () => {
  const lines = [
    {
      id: "part-0",
      kind: "part" as const,
      description: "Replace front brakes · Pad set",
      totalCents: 9500,
    },
    {
      id: "part-1",
      kind: "part" as const,
      description: "Replace front brakes · Rotor",
      totalCents: 25000,
    },
    {
      id: "part-2",
      kind: "part" as const,
      description: "Shop supplies",
      totalCents: 500,
    },
    {
      id: "labor-0",
      kind: "labor" as const,
      description: "Replace front brakes",
      totalCents: 21000,
    },
  ];
  const groups = repairGroups(lines);
  expect(groups).toHaveLength(2);
  const brakes = groups.find((g) => g.label === "Replace front brakes")!;
  expect(brakes.lines.map((l) => l.id).sort()).toEqual([
    "labor-0",
    "part-0",
    "part-1",
  ]);
  expect(brakes.totalCents).toBe(55500);
  expect(lineName(lines[1], brakes)).toBe("Rotor");
  expect(lineName(lines[3], brakes)).toBe("Labor");
});

it("finding wording is customer-ready and marks blanks to fill in", () => {
  for (const label of [
    "Front brake pads",
    "Tire tread",
    "Engine oil level / condition",
    "Dash warning lights",
    "Battery",
    "Wipers",
  ])
    for (const text of findingSuggestions(label)) {
      expect(text).not.toMatch(/below|record|identify the source/i);
      expect(text.length).toBeGreaterThan(10);
    }
  expect(findingSuggestions("Front brake pads")[0]).toContain(FINDING_BLANK);
});

it("a technician finishes a whole repair at once and completes the RO", async () => {
  const t = await seedTenant("Repair groups");
  const run = <T>(fn: Parameters<typeof withTenant<T>>[2]) =>
    withTenant(t.businessId, t.owner.actor, fn);
  const c = await run((tx) =>
    createCustomer(tx, meta(), { firstName: "Repair", lastName: "Groups" }),
  );
  const v = await run((tx) =>
    createVehicle(tx, meta(), { customerId: c.id, make: "Toyota" }),
  );
  const job = await run((tx) =>
    createJob(tx, {
      customerId: c.id,
      vehicleId: v.id,
      title: "Brakes",
      parts: [
        {
          description: "Replace front brakes · Pad set",
          quantity: 1,
          unitCostCents: 4500,
          unitPriceCents: 9500,
        },
      ],
      labor: [
        {
          description: "Replace front brakes",
          estimatedHoursHundredths: 150,
          actualHoursHundredths: null,
          sellRateCents: 14000,
          costRateCents: 3500,
        },
      ],
    }),
  );
  const saved = await run((tx) => getJob(tx, job.id));
  const e = await run((tx) =>
    freezeEstimate(tx, meta(), {
      jobId: job.id,
      expectedJobVersion: saved!.version,
      taxBps: 0,
      supplementReason: "",
      terms: "",
    }),
  );
  await signTestEstimate(
    e.path.split("/").pop()!,
    "Repair Groups",
    ["part-0", "labor-0"],
    meta(),
  );
  const versionId = (await run((tx) => loadJobWorkflows(tx, [job.id]))).get(
    job.id,
  )!.latest!.estimate.id;

  await expect(
    run((tx) =>
      submitCompletedRepairs(tx, meta(), { jobId: job.id, versionId }),
    ),
  ).rejects.toThrow();

  const done = await run((tx) =>
    saveRepairGroup(tx, meta(), {
      jobId: job.id,
      versionId,
      lineIds: ["part-0", "labor-0"],
      done: true,
      notes: "",
    }),
  );
  expect(done.message).toMatch(/done/i);
  const state = (await run((tx) => getTechnicianRepairs(tx, [job.id]))).get(
    job.id,
  )!;
  expect(state.lines["part-0"]).toMatchObject({ started: true, done: true });
  expect(state.lines["labor-0"].notes).toBe("Completed as approved.");

  // The final check needs only the confirmation; notes are optional.
  await run((tx) =>
    saveRepairQa(tx, {
      jobId: job.id,
      versionId,
      qualityCheck: true,
      postRepairNotes: "",
    }),
  );
  await run((tx) =>
    submitCompletedRepairs(tx, meta(), { jobId: job.id, versionId }),
  );
  const flow = (await run((tx) => loadJobWorkflows(tx, [job.id]))).get(job.id)!;
  expect(flow.work).toBe("completed");
  expect(flow.stage).toBe("bill");
});
