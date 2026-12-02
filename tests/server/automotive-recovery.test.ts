import { expect, it } from "vitest";
import { workspaceUnavailableResponse } from "@/lib/workspace-unavailable";
import { automotiveDestination } from "@/lib/automotive-destination";
it("keeps the workspace recovery document as HTML without private diagnostics", async () => {
  const r = workspaceUnavailableResponse();
  expect(r.status).toBe(503);
  expect(r.headers.get("content-type")).toContain("text/html");
  expect(r.headers.get("cache-control")).toContain("no-store");
  expect(r.headers.get("content-disposition")).toBeNull();
  expect(await r.text()).toContain("Try again");
});
it("preserves existing RO, customer, billing and recovery links in native pages", () => {
  expect(automotiveDestination({ ro: "job-id", tab: "documents" })).toBe(
    "/app/jobs?job=job-id&tab=files",
  );
  expect(automotiveDestination({ customer: "customer-id" })).toBe(
    "/app/customers/customer-id",
  );
  expect(automotiveDestination({ view: "billing", started: "1" })).toBe(
    "/app/settings/billing?started=1",
  );
  const to = new URL(
    automotiveDestination({
      new: "1",
      sourceRecoveryItemId: "source-id",
      sourceContactActivityId: "contact-id",
      sourceAppointmentId: "visit-id",
      customerId: "customer-id",
      vehicleId: "vehicle-id",
    }),
    "https://shop.test",
  );
  expect(to.pathname).toBe("/app/jobs");
  expect(to.searchParams.get("sourceContactActivityId")).toBe("contact-id");
  expect(to.searchParams.get("sourceAppointmentId")).toBe("visit-id");
  expect(automotiveDestination({ view: "https://malicious.test" })).toBe(
    "/app",
  );
});
