import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { withTenant } from "@/db/tenant";
import { createCustomer, createVehicle } from "@/domain/customers";
import { addRecommendation, updateRecovery } from "@/domain/money-finder";
import { startRecoveryWorkAction } from "@/server/actions/money-finder";
import { addLocalDays, localDateKey } from "@/lib/timezone";
import { meta, seedTenant } from "../helpers/fixtures";

const request = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/server/auth/session", () => ({ getSessionState: request.session }));
vi.mock("@/server/auth/assurance", () => ({
  assertSessionAssurance: async () => {},
}));
vi.mock("@/server/request", () => ({ getRequestMeta: async () => meta() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
afterEach(() => vi.unstubAllEnvs());

it.each(["job", "appointment"] as const)(
  "keeps the customer, vehicle and recorded contact when starting an Automotive %s",
  async (destination) => {
    vi.stubEnv("AUTOMOTIVE_UNIFIED_DEFAULT", "true");
    const t = await seedTenant(`Recovery ${destination}`);
    request.session.mockResolvedValue({
      kind: "shop",
      session: {
        businessId: t.businessId,
        actor: t.owner.actor,
        userId: t.owner.userId,
        role: "owner",
        supportSession: null,
      },
    });
    const { customerId, vehicleId, contactId } = await withTenant(
      t.businessId,
      t.owner.actor,
      async (tx) => {
        const customer = await createCustomer(tx, meta(), {
          firstName: "Recovery",
          lastName: "Customer",
        });
        const vehicle = await createVehicle(tx, meta(), {
          customerId: customer.id,
          make: "Honda",
          model: "Civic",
        });
        await addRecommendation(tx, meta(), {
          customerId: customer.id,
          vehicleId: vehicle.id,
          description: "Postponed brakes",
          amountCents: 25000,
          declinedOn: addLocalDays(
            localDateKey(new Date(), "America/Chicago"),
            -30,
          ),
        });
        const contact = await updateRecovery(tx, meta(), {
          category: "declined",
          subjectId: vehicle.id,
          action: "contact",
          method: "in_person",
          deliveryConfirmed: true,
          note: "Discussed postponed work at the counter.",
        });
        return {
          customerId: customer.id,
          vehicleId: vehicle.id,
          contactId: contact.activityId,
        };
      },
    );
    const result = await startRecoveryWorkAction({
      clientRequestId: randomUUID(),
      category: "declined",
      subjectId: vehicleId,
      destination,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error.message);
    const url = new URL(result.data.redirectTo, "https://shop.example");
    expect(url.pathname).toBe("/automotive");
    expect(url.searchParams.get("customerId")).toBe(customerId);
    expect(url.searchParams.get("vehicleId")).toBe(vehicleId);
    expect(url.searchParams.get("sourceRecoveryItemId")).toBe(result.data.id);
    expect(url.searchParams.get("sourceContactActivityId")).toBe(contactId);
    expect(
      url.searchParams.get(destination === "job" ? "new" : "newAppointment"),
    ).toBe("1");
  },
);
