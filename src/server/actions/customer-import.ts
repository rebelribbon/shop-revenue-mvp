"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import {
  importCustomers,
  previewCustomerImport,
} from "@/domain/customer-import";
import { defineShopAction } from "./define";

export const previewCustomerImportAction = defineShopAction({
  name: "previewCustomerImport",
  ownerOnly: true,
  allowWhenUnpaid: true,
  input: z.object({ csv: z.string().min(1).max(512000) }),
  run: async ({ tx }, input) => ({
    rows: (await previewCustomerImport(tx, input.csv)).map((row) => ({
      row: row.row,
      name: row.value
        ? `${row.value.firstName} ${row.value.lastName}`.trim()
        : "Invalid row",
      vehicle: row.value?.vehicle
        ? [
            row.value.vehicle.year,
            row.value.vehicle.make,
            row.value.vehicle.model,
          ]
            .filter(Boolean)
            .join(" ")
        : "Customer only",
      action: row.action,
      error: row.error,
    })),
  }),
});
const commitImport = defineShopAction({
  name: "importCustomers",
  ownerOnly: true,
  input: z.object({
    csv: z.string().min(1).max(512000),
    selectedRows: z.array(z.number().int().min(2).max(251)).min(1).max(250),
  }),
  run: ({ tx, meta }, input) =>
    importCustomers(tx, meta, input.csv, input.selectedRows),
});
export async function importCustomersAction(input: unknown) {
  const result = await commitImport(input);
  if (result.ok) {
    revalidatePath("/app", "layout");
    revalidatePath("/automotive");
  }
  return result;
}
