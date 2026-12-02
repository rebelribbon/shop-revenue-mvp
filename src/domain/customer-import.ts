import { and, eq, or, sql } from "drizzle-orm";
import { customer, vehicle } from "@/db/schema";
import type { TenantTx } from "@/db/tenant";
import { AppError } from "@/lib/errors";
import {
  parseCustomerCsv,
  type CustomerImportRow,
} from "@/lib/customer-import";
import { createCustomer, createVehicle } from "./customers";
import { assertOwner } from "./membership";
import { audit, type RequestMeta } from "./records";

const sameName = (left: string, right: string) =>
  left.trim().replace(/\s+/g, " ").toLowerCase() ===
  right.trim().replace(/\s+/g, " ").toLowerCase();
async function matchCustomer(tx: TenantTx, input: CustomerImportRow) {
  if (!input.email && !input.phoneE164) {
    const name = `${input.firstName} ${input.lastName}`
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase();
    const [existing] = await tx
      .select({ id: customer.id })
      .from(customer)
      .where(
        and(
          eq(customer.businessId, tx.businessId),
          eq(customer.status, "active"),
          sql`lower(regexp_replace(trim(${customer.displayName}), '\\s+', ' ', 'g')) = ${name}`,
        ),
      )
      .limit(1);
    if (existing)
      throw new AppError(
        "CONFLICT",
        "A customer with this name already exists. Add a matching phone or email, or skip this row.",
      );
    return null;
  }
  const matches = await tx
    .select()
    .from(customer)
    .where(
      and(
        eq(customer.businessId, tx.businessId),
        eq(customer.status, "active"),
        or(
          input.email ? eq(customer.email, input.email) : undefined,
          input.phoneE164
            ? eq(customer.phoneDigits, input.phoneE164.replace(/\D/g, ""))
            : undefined,
        ),
      ),
    );
  if (matches.length > 1)
    throw new AppError(
      "CONFLICT",
      "Phone and email match different customers. Review their records first.",
    );
  const match = matches[0];
  if (
    match &&
    !sameName(match.displayName, `${input.firstName} ${input.lastName}`)
  )
    throw new AppError(
      "CONFLICT",
      `This contact belongs to ${match.displayName}. Review the name or skip this row.`,
    );
  return match ?? null;
}
async function matchVehicle(
  tx: TenantTx,
  input: NonNullable<CustomerImportRow["vehicle"]>,
  customerId: string | null,
) {
  const plate = input.plate.replace(/[^a-z0-9]/gi, "").toUpperCase();
  if (!input.vin && !plate) {
    if (customerId) {
      const rows = await tx
        .select({
          make: vehicle.make,
          model: vehicle.model,
          year: vehicle.year,
        })
        .from(vehicle)
        .where(
          and(
            eq(vehicle.businessId, tx.businessId),
            eq(vehicle.customerId, customerId),
          ),
        );
      if (
        rows.some(
          (row) =>
            sameName(row.make || "", input.make) &&
            sameName(row.model || "", input.model) &&
            row.year === input.year,
        )
      )
        throw new AppError(
          "CONFLICT",
          "A similar vehicle is already on this customer. Add a VIN or plate to match it, or skip this row.",
        );
    }
    return null;
  }
  const matches = await tx
    .select()
    .from(vehicle)
    .where(
      and(
        eq(vehicle.businessId, tx.businessId),
        or(
          input.vin ? eq(vehicle.vin, input.vin) : undefined,
          plate ? eq(vehicle.plateNormalized, plate) : undefined,
        ),
      ),
    );
  if (matches.length > 1)
    throw new AppError(
      "CONFLICT",
      "VIN and plate match different vehicles. Review these records first.",
    );
  const match = matches[0];
  if (match?.vin && input.vin && match.vin !== input.vin)
    throw new AppError(
      "CONFLICT",
      "The plate matches a vehicle with a different VIN. Review it first.",
    );
  if (
    match &&
    (match.customerId !== customerId ||
      !sameName(match.make || "", input.make) ||
      !sameName(match.model || "", input.model))
  )
    throw new AppError(
      "CONFLICT",
      "This VIN or plate is already on a different customer or vehicle. Review it first.",
    );
  return match ?? null;
}

export async function previewCustomerImport(tx: TenantTx, csv: string) {
  await assertOwner(tx);
  const rows = parseCustomerCsv(csv);
  const namesWithoutContact = new Set<string>();
  const seenContacts = new Map<string, string>();
  const seenVehicles = new Map<string, string>();
  const unidentifiedVehicles = new Set<string>();
  return Promise.all(
    rows.map(async (row) => {
      if (!row.value) return { ...row, action: "Fix this row" };
      const input = row.value,
        name = `${input.firstName} ${input.lastName}`.trim();
      try {
        const identity = input.email || input.phoneE164 || "";
        if (input.vehicle && !input.vehicle.vin && !input.vehicle.plate) {
          const key = [
            identity || name,
            input.vehicle.year,
            input.vehicle.make.toLowerCase(),
            input.vehicle.model.toLowerCase(),
          ].join("|");
          if (unidentifiedVehicles.has(key))
            throw new Error(
              "This vehicle repeats without a VIN or plate. Add an identifier or exclude the repeated row.",
            );
          unidentifiedVehicles.add(key);
        }
        if (!identity) {
          const key = name.toLowerCase();
          if (namesWithoutContact.has(key))
            throw new Error(
              "Repeated name without phone or email. Add a shared contact to group this customer's vehicles.",
            );
          namesWithoutContact.add(key);
        }
        for (const contact of [input.email, input.phoneE164].filter(
          Boolean,
        ) as string[]) {
          const before = seenContacts.get(contact);
          if (before && !sameName(before, name))
            throw new Error(
              "This contact has different names in the file. Review these rows first.",
            );
          seenContacts.set(contact, name);
        }
        for (const key of [
          input.vehicle?.vin,
          input.vehicle?.plate.replace(/[^a-z0-9]/gi, "").toUpperCase(),
        ].filter(Boolean) as string[]) {
          const before = seenVehicles.get(key);
          if (before && before !== (identity || name))
            throw new Error(
              "This vehicle appears under different customers in the file.",
            );
          seenVehicles.set(key, identity || name);
        }
        const existing = await matchCustomer(tx, input);
        const existingVehicle = input.vehicle
          ? await matchVehicle(tx, input.vehicle, existing?.id ?? null)
          : null;
        return {
          ...row,
          name,
          action: `${existing ? "Match existing" : "Add"} customer${input.vehicle ? (existingVehicle ? " · match vehicle" : " · add vehicle") : ""}`,
        };
      } catch (error) {
        return {
          ...row,
          name,
          action: "Fix or skip this row",
          error: error instanceof Error ? error.message : "Check this row.",
        };
      }
    }),
  );
}

export async function importCustomers(
  tx: TenantTx,
  meta: RequestMeta,
  csv: string,
  selectedRows: number[],
) {
  await assertOwner(tx);
  if (
    !selectedRows.length ||
    new Set(selectedRows).size !== selectedRows.length
  )
    throw new AppError(
      "VALIDATION",
      "Select at least one row, without duplicates.",
    );
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${tx.businessId},91))`,
  );
  const preview = await previewCustomerImport(tx, csv);
  const chosen = selectedRows.map((row) =>
    preview.find((item) => item.row === row),
  );
  if (chosen.some((row) => !row?.value || row.error))
    throw new AppError(
      "VALIDATION",
      "Some selected rows need attention. Preview the file again before importing.",
    );
  let customersCreated = 0,
    vehiclesCreated = 0,
    customersMatched = 0,
    vehiclesMatched = 0;
  for (const row of chosen) {
    const input = row!.value!;
    const existing = await matchCustomer(tx, input);
    const saved =
      existing ??
      (await createCustomer(tx, meta, {
        firstName: input.firstName,
        lastName: input.lastName,
        email: input.email,
        phoneE164: input.phoneE164,
      }));
    if (existing) customersMatched++;
    else customersCreated++;
    if (input.vehicle) {
      const matched = await matchVehicle(tx, input.vehicle, saved.id);
      if (matched) vehiclesMatched++;
      else {
        await createVehicle(tx, meta, {
          ...input.vehicle,
          customerId: saved.id,
        });
        vehiclesCreated++;
      }
    }
  }
  const result = {
    customersCreated,
    vehiclesCreated,
    customersMatched,
    vehiclesMatched,
    rowsImported: chosen.length,
  };
  await audit(tx, meta, {
    action: "customers.imported",
    targetType: "business",
    targetId: tx.businessId,
    after: result,
  });
  return {
    ...result,
    message: `Imported ${chosen.length} rows. New customers: ${customersCreated}. New vehicles: ${vehiclesCreated}. Matched existing customer rows: ${customersMatched}; vehicles: ${vehiclesMatched}. Existing record details were kept.`,
  };
}
