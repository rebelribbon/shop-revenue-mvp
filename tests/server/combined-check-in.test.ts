import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { withTenant } from "@/db/tenant";
import { customer, vehicle } from "@/db/schema";
import { createJob, getJob, jobInput, listJobs } from "@/domain/jobs";
import { getInspection, saveInspection } from "@/domain/inspections";
import { setInspectionMediaRequirements } from "@/domain/inspection-media-settings";
import { checkInAction } from "@/server/actions/check-in";
import { meta, seedTenant } from "../helpers/fixtures";

const request = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/server/auth/session", () => ({ getSessionState: request.session }));
vi.mock("@/server/auth/assurance", () => ({
  assertSessionAssurance: async () => {},
}));
vi.mock("@/server/request", () => ({ getRequestMeta: async () => meta() }));

it("rolls back a failed combined check-in and replays a completed request without duplicates", async () => {
  const t = await seedTenant("Combined check-in");
  const run = <T>(fn: Parameters<typeof withTenant<T>>[2]) =>
    withTenant(t.businessId, t.owner.actor, fn);
  request.session.mockResolvedValue({
    kind: "shop",
    session: {
      businessId: t.businessId,
      actor: t.owner.actor,
      role: "owner",
      supportSession: null,
    },
  });
  const input = {
    clientRequestId: randomUUID(),
    newCustomer: {
      firstName: "Counter",
      lastName: "TEST",
      email: "counter@example.test",
    },
    newVehicle: { year: 2020, make: "Honda", model: "Accord" },
    mileageIn: 71234,
    concerns: "Oil service and vibration",
    technicianUserId: randomUUID(),
    approvedInspection: true,
    inspectionMode: "quick",
  };
  const failed = await checkInAction(input);
  expect(failed.ok).toBe(false);
  expect(
    await run((tx) =>
      tx.select().from(customer).where(eq(customer.businessId, t.businessId)),
    ),
  ).toHaveLength(0);
  expect(
    await run((tx) =>
      tx.select().from(vehicle).where(eq(vehicle.businessId, t.businessId)),
    ),
  ).toHaveLength(0);
  expect(await run((tx) => listJobs(tx))).toHaveLength(0);
  const made = await checkInAction({ ...input, technicianUserId: null });
  expect(made.ok).toBe(true);
  if (!made.ok) throw new Error(made.error.message);
  const repeated = await checkInAction({ ...input, technicianUserId: null });
  expect(repeated.ok && repeated.data.id).toBe(made.data.id);
  expect(
    await run((tx) =>
      tx.select().from(customer).where(eq(customer.businessId, t.businessId)),
    ),
  ).toHaveLength(1);
  expect(
    await run((tx) =>
      tx.select().from(vehicle).where(eq(vehicle.businessId, t.businessId)),
    ),
  ).toHaveLength(1);
  const job = await run((tx) => getJob(tx, made.data.id));
  expect(jobInput.parse(job!.data).inspectionTemplateVersion).toBe(
    "quick-2026",
  );
  await run((tx) =>
    createJob(tx, {
      ...jobInput.parse(job!.data),
      jobId: made.data.id,
      expectedVersion: job!.version,
      inspectionFirst: false,
      inspectionTemplateVersion: "skip-2026",
    }),
  );
  const blank = await run((tx) => getInspection(tx, made.data.id));
  expect(blank.items).toHaveLength(10);
  expect(blank.counts).toMatchObject({ good: 0, unchecked: 10 });
  await run((tx) =>
    setInspectionMediaRequirements(tx, meta(), {
      photos: false,
      videos: false,
      checklistMode: "skip",
    }),
  );
  expect(
    (await run((tx) => getInspection(tx, made.data.id))).items,
  ).toHaveLength(10);
  await expect(
    run((tx) =>
      saveInspection(tx, meta(), {
        jobId: made.data.id,
        items: [],
        submit: true,
        assessment: {
          diagnosis: "Checked concern",
          bay: "1",
          vehiclePickedUp: true,
        },
      }),
    ),
  ).rejects.toThrow(/every checkpoint/);
});

it("keeps a skipped checklist empty, requires diagnosis, and freezes the disclosure", async () => {
  const t = await seedTenant("Diagnosis only");
  const run = <T>(fn: Parameters<typeof withTenant<T>>[2]) =>
    withTenant(t.businessId, t.owner.actor, fn);
  request.session.mockResolvedValue({
    kind: "shop",
    session: {
      businessId: t.businessId,
      actor: t.owner.actor,
      role: "owner",
      supportSession: null,
    },
  });
  const made = await checkInAction({
    clientRequestId: randomUUID(),
    newCustomer: { firstName: "Diagnosis", lastName: "TEST" },
    newVehicle: { year: null, make: "Honda", model: "Civic" },
    mileageIn: null,
    concerns: "Diagnose noise only",
    technicianUserId: null,
    approvedInspection: true,
    inspectionMode: "skip",
  });
  expect(made.ok).toBe(true);
  if (!made.ok) throw new Error(made.error.message);
  await expect(
    run((tx) =>
      saveInspection(tx, meta(), {
        jobId: made.data.id,
        items: [],
        submit: true,
      }),
    ),
  ).rejects.toThrow(/diagnosis/);
  await run((tx) =>
    saveInspection(tx, meta(), {
      jobId: made.data.id,
      items: [],
      submit: true,
      assessment: {
        diagnosis: "Concern checked; no vehicle checklist performed.",
        bay: "1",
        vehiclePickedUp: true,
      },
    }),
  );
  const saved = await run((tx) => getInspection(tx, made.data.id));
  expect(saved.complete).toBe(true);
  expect(saved.checklistMode).toBe("skip");
  expect(saved.items).toEqual([]);
  expect(saved.counts).toEqual({ good: 0, watch: 0, fix: 0, unchecked: 0 });
});
