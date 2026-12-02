import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { withTenant } from "@/db/tenant";
import { customer, vehicle } from "@/db/schema";
import {
  importCustomers,
  previewCustomerImport,
} from "@/domain/customer-import";
import { meta, seedTenant } from "../helpers/fixtures";

it("previews without writes, groups vehicles by customer and safely repeats an identified import", async () => {
  const t = await seedTenant("Import");
  const run = <T>(fn: Parameters<typeof withTenant<T>>[2]) =>
    withTenant(t.businessId, t.owner.actor, fn);
  const csv =
    "first_name,last_name,email,year,make,model,plate\nJamie,TEST,jamie@example.test,2020,Honda,Civic,TEST1\nJamie,TEST,jamie@example.test,2021,Ford,F150,TEST2";
  const preview = await run((tx) => previewCustomerImport(tx, csv));
  expect(preview.every((row) => !row.error)).toBe(true);
  expect(await run((tx) => tx.select().from(customer))).toHaveLength(0);
  const first = await run((tx) => importCustomers(tx, meta(), csv, [2, 3]));
  expect(first).toMatchObject({
    customersCreated: 1,
    vehiclesCreated: 2,
    customersMatched: 1,
  });
  const again = await run((tx) => importCustomers(tx, meta(), csv, [2, 3]));
  expect(again).toMatchObject({
    customersCreated: 0,
    vehiclesCreated: 0,
    customersMatched: 2,
    vehiclesMatched: 2,
  });
  expect(await run((tx) => tx.select().from(customer))).toHaveLength(1);
  expect(await run((tx) => tx.select().from(vehicle))).toHaveLength(2);
});

it("blocks conflicting contacts, protects other shops and rolls back a later duplicate vehicle", async () => {
  const t = await seedTenant("Import conflicts", { withStaff: true });
  const other = await seedTenant("Import separate");
  const run = <T>(fn: Parameters<typeof withTenant<T>>[2]) =>
    withTenant(t.businessId, t.owner.actor, fn);
  const csv =
    "first_name,last_name,email,year,make,model,plate\nJamie,TEST,jamie@example.test,2020,Honda,Civic,SAME\nJamie,TEST,jamie@example.test,2020,Ford,F150,SAME";
  await expect(
    run((tx) => importCustomers(tx, meta(), csv, [2, 3])),
  ).rejects.toThrow(/different customer or vehicle/);
  expect(
    await run((tx) =>
      tx.select().from(customer).where(eq(customer.businessId, t.businessId)),
    ),
  ).toHaveLength(0);
  await run((tx) => importCustomers(tx, meta(), csv, [2]));
  const conflict = await run((tx) =>
    previewCustomerImport(
      tx,
      "first_name,last_name,email\nSomeone,Else,jamie@example.test",
    ),
  );
  expect(conflict[0].error).toMatch(/belongs to/);
  const isolated = await withTenant(other.businessId, other.owner.actor, (tx) =>
    previewCustomerImport(
      tx,
      "first_name,last_name,email\nSomeone,Else,jamie@example.test",
    ),
  );
  expect(isolated[0].error).toBeUndefined();
  await expect(
    withTenant(t.businessId, t.staff!.actor, (tx) =>
      importCustomers(tx, meta(), csv, [2]),
    ),
  ).rejects.toThrow(/owner/);
});
