import { expect, it } from "vitest";
import { checkInInput } from "@/lib/check-in-input";
import { inspectionTemplate } from "@/lib/inspection-templates";

it("rejects ambiguous check-ins and applies the same validation after adding idempotency", () => {
  const base = { concerns: "Noise", mileageIn: null, technicianUserId: null };
  const customerId = "11111111-1111-4111-8111-111111111111";
  const vehicleId = "22222222-2222-4222-8222-222222222222";
  expect(checkInInput.safeParse(base).success).toBe(false);
  expect(
    checkInInput.safeParse({ ...base, customerId, vehicleId }).success,
  ).toBe(true);
  expect(
    checkInInput.safeParse({
      ...base,
      customerId,
      vehicleId,
      newCustomer: { firstName: "New", lastName: "Person" },
    }).success,
  ).toBe(false);
  expect(
    checkInInput.safeParse({
      ...base,
      newCustomer: { firstName: "New", lastName: "Person" },
      vehicleId,
    }).success,
  ).toBe(false);
  expect(checkInInput.safeExtend({}).safeParse(base).success).toBe(false);
});

it("quick checks use stable approved keys and skipped checks never become good results", () => {
  const full = inspectionTemplate("automotive", "approved-2026");
  const quick = inspectionTemplate("automotive", "quick-2026");
  expect(full).toHaveLength(40);
  expect(quick).toHaveLength(10);
  expect(
    quick.every(
      (i) =>
        i.status === "unchecked" &&
        full.some((f) => f.key === i.key && f.label === i.label),
    ),
  ).toBe(true);
  expect(inspectionTemplate("automotive", "skip-2026")).toEqual([]);
  expect(inspectionTemplate("hvac", "skip-2026").length).toBeGreaterThan(0);
});
