// Load check for a busy shop. Skipped in the normal suite; run with
//   LOAD_TEST=1 npx vitest run tests/load
// Seeds one shop with LOAD_CUSTOMERS customers (default 1500), each with a
// vehicle and two ROs, plus declined work on a third of them, then times the
// screens an owner opens all day.
import pg from "pg";
import { describe, expect, it } from "vitest";
import { withTenant } from "@/db/tenant";
import {
  createCustomer,
  createVehicle,
  listCustomers,
} from "@/domain/customers";
import { createJob, listJobs } from "@/domain/jobs";
import { todayAgenda } from "@/domain/today";
import { listTasks } from "@/domain/tasks";
import { addRecommendation, getMoneyFinder } from "@/domain/money-finder";
import { getOwnerMoney } from "@/domain/owner-money";
import { runReport } from "@/domain/reports";
import { meta, seedTenant } from "../helpers/fixtures";

const N = Number(process.env.LOAD_CUSTOMERS ?? 1500);
const BATCH = 250;

describe.skipIf(!process.env.LOAD_TEST)("busy shop", () => {
  it(
    "keeps the owner's main screens fast",
    async () => {
      const t = await seedTenant("Busy shop");
      const run = <T>(fn: Parameters<typeof withTenant<T>>[2]) =>
        withTenant(t.businessId, t.owner.actor, fn);
      const seedStart = Date.now();
      for (let b = 0; b < N; b += BATCH) {
        await run(async (tx) => {
          for (let i = b; i < Math.min(N, b + BATCH); i++) {
            const c = await createCustomer(tx, meta(), {
              firstName: `Load${i}`,
              lastName: `Customer${i % 97}`,
              phoneE164: `+1210555${String(1000 + (i % 9000)).padStart(4, "0")}`,
            });
            const v = await createVehicle(tx, meta(), {
              customerId: c.id,
              year: 2010 + (i % 15),
              make: ["Toyota", "Ford", "Honda", "Chevrolet"][i % 4],
              model: ["Camry", "F-150", "Civic", "Silverado"][i % 4],
            });
            for (let j = 0; j < 2; j++)
              await createJob(tx, {
                customerId: c.id,
                vehicleId: v.id,
                title: j ? "Brake noise" : "Oil change",
                parts: [
                  {
                    description: "Service · Filter",
                    quantity: 1,
                    unitCostCents: 900,
                    unitPriceCents: 1900,
                  },
                ],
                labor: [
                  {
                    description: "Service",
                    estimatedHoursHundredths: 100,
                    actualHoursHundredths: null,
                    sellRateCents: 15000,
                    costRateCents: 3500,
                  },
                ],
              });
            if (i % 3 === 0)
              await addRecommendation(tx, meta(), {
                customerId: c.id,
                vehicleId: v.id,
                description: "Replace front brake pads",
                amountCents: 32000,
                declinedOn: "2026-11-15",
              });
          }
        });
      }
      const seedSeconds = (Date.now() - seedStart) / 1000;
      // A live database refreshes its planner statistics on its own; after a
      // bulk load in a test it hasn't yet, so do it before timing.
      const admin = new pg.Client({
        // The suite runs in its own database (TEST_DATABASE_NAME).
        connectionString: process.env.DATABASE_URL_BOOTSTRAP!.replace(
          /\/[^/]*$/,
          `/${process.env.TEST_DATABASE_NAME ?? "postgres"}`,
        ),
      });
      await admin.connect();
      await admin.query("analyze");
      await admin.end();

      const timings: Record<string, number> = {};
      const time = async (label: string, fn: () => Promise<unknown>) => {
        // One warm-up, then the slower of two runs.
        await fn();
        let worst = 0;
        for (let k = 0; k < 2; k++) {
          const s = performance.now();
          await fn();
          worst = Math.max(worst, performance.now() - s);
        }
        timings[label] = Math.round(worst);
      };
      await run(async (tx) => {
        await time("Repair orders list", () => listJobs(tx));
        await time("Repair orders search", () => listJobs(tx, "Load1234"));
        await time("Customers list", () => listCustomers(tx));
        await time("Customer search", () => listCustomers(tx, "Customer42"));
        await time("Today", () => todayAgenda(tx));
        await time("Tasks", () => listTasks(tx));
        await time("Money Finder", () => getMoneyFinder(tx, {}));
        await time("Owner money", () => getOwnerMoney(tx));
        await time("Sales report", () =>
          runReport(tx, "sales", { from: "2026-12-01", to: "2026-12-31" }),
        );
        await time("Profit report", () =>
          runReport(tx, "profit", { from: "2026-12-01", to: "2026-12-31" }),
        );
      });
      console.log(
        JSON.stringify(
          { customers: N, ros: N * 2, seedSeconds, timingsMs: timings },
          null,
          2,
        ),
      );
      // A screen that takes more than 2 seconds of database work feels broken.
      for (const [label, ms] of Object.entries(timings))
        expect(ms, label).toBeLessThan(2000);
    },
    30 * 60_000,
  );
});
