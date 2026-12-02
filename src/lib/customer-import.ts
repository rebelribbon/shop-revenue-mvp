import { z } from "zod";
import { AppError } from "./errors";
import { normalizeEmail, normalizePhone } from "./normalize";

import { CUSTOMER_CSV_HEADERS } from "./customer-csv-template";
export { CUSTOMER_CSV_TEMPLATE } from "./customer-csv-template";

// Quoted commas, escaped quotes, CRLF and multiline fields are accepted. A
// malformed quoted field is rejected instead of silently shifting columns.
function csvRecords(text: string) {
  const records: string[][] = [];
  let row: string[] = [],
    field = "",
    quoted = false,
    closed = false;
  const endField = () => {
    row.push(field);
    field = "";
    closed = false;
  };
  const endRow = () => {
    endField();
    if (row.some((value) => value.trim())) records.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else field += char;
    } else if (char === '"') {
      if (field || closed)
        throw new AppError(
          "VALIDATION",
          "A quote must start a CSV field. Check your export.",
        );
      quoted = true;
    } else if (char === ",") endField();
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else if (closed) {
      if (!/\s/.test(char))
        throw new AppError(
          "VALIDATION",
          "Unexpected text after a quoted CSV field.",
        );
    } else field += char;
  }
  if (quoted)
    throw new AppError("VALIDATION", "A CSV field has an unclosed quote.");
  if (field || row.length || closed) endRow();
  return records;
}

const optionalInt = (min: number, max: number) =>
  z.preprocess(
    (value) => (value === "" ? null : Number(value)),
    z.number().int().min(min).max(max).nullable(),
  );
const rowSchema = z.object({
  first_name: z.string().min(1).max(100),
  last_name: z.string().max(100),
  email: z.string().max(254),
  phone: z.string().max(40),
  year: optionalInt(1886, 2200),
  make: z.string().max(100),
  model: z.string().max(100),
  vin: z.string().max(17),
  plate: z.string().max(20),
  mileage: optionalInt(0, 3000000),
});
export type CustomerImportRow = {
  firstName: string;
  lastName: string;
  email: string | null;
  phoneE164: string | null;
  vehicle: {
    year: number | null;
    make: string;
    model: string;
    vin: string;
    plate: string;
    mileage: number | null;
  } | null;
};
export type ParsedCustomerRow = {
  row: number;
  value?: CustomerImportRow;
  error?: string;
};

export function parseCustomerCsv(text: string): ParsedCustomerRow[] {
  if (new TextEncoder().encode(text).length > 512000)
    throw new AppError("VALIDATION", "Use a CSV file no larger than 500 KB.");
  const [header, ...records] = csvRecords(text.replace(/^\uFEFF/, ""));
  const headers = header?.map((value) => value.trim().toLowerCase()) ?? [];
  if (
    !headers.includes("first_name") ||
    headers.some(
      (name) =>
        !CUSTOMER_CSV_HEADERS.includes(
          name as (typeof CUSTOMER_CSV_HEADERS)[number],
        ),
    ) ||
    new Set(headers).size !== headers.length
  )
    throw new AppError(
      "VALIDATION",
      "Use the template headers, including first_name. Remove duplicate or unknown columns.",
    );
  if (!records.length || records.length > 250)
    throw new AppError(
      "VALIDATION",
      "Import between 1 and 250 rows at a time.",
    );
  return records.map((record, index) => {
    const row = index + 2;
    try {
      if (record.length !== headers.length)
        throw new Error("The number of fields does not match the header.");
      const input = Object.fromEntries(
        CUSTOMER_CSV_HEADERS.map((key) => [key, ""]),
      );
      headers.forEach((key, i) => {
        input[key] = record[i].trim();
      });
      const parsed = rowSchema.safeParse(input);
      if (!parsed.success)
        throw new Error(
          parsed.error.issues
            .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
            .join(" "),
        );
      const value = parsed.data;
      const hasVehicle = !!(
        value.make ||
        value.model ||
        value.vin ||
        value.plate ||
        value.year ||
        value.mileage !== null
      );
      if (hasVehicle && (!value.make || !value.model))
        throw new Error(
          "Enter both make and model for a vehicle, or leave all vehicle fields blank.",
        );
      return {
        row,
        value: {
          firstName: value.first_name,
          lastName: value.last_name,
          email: value.email ? normalizeEmail(value.email) : null,
          phoneE164: value.phone ? normalizePhone(value.phone) : null,
          vehicle: hasVehicle
            ? {
                year: value.year,
                make: value.make,
                model: value.model,
                vin: value.vin.replace(/\s/g, "").toUpperCase(),
                plate: value.plate,
                mileage: value.mileage,
              }
            : null,
        },
      };
    } catch (error) {
      return {
        row,
        error: error instanceof Error ? error.message : "Check this row.",
      };
    }
  });
}
