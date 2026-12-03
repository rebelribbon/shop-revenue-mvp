import { sql } from "drizzle-orm";
import type { TenantTx } from "@/db/tenant";
import type { JobInput } from "./jobs";

type Part = JobInput["parts"][number];
type Labor = JobInput["labor"][number];
export type EarlierDeclinedRepair = {
  // The labor line's recommendation, or the first part's when there's none.
  id: string;
  name: string;
  declinedAt: string;
  totalCents: number;
  labor: Labor;
  parts: Part[];
};

const SEPARATOR = " · ";

/**
 * Work this vehicle's customer declined on an earlier RO and hasn't been
 * quoted again, rebuilt as repairs the advisor can add back to this estimate
 * (usually at a lower price). Prices come from the signed estimate; costs
 * from that RO's saved lines when they still match by name.
 */
export async function earlierDeclinedWork(
  tx: TenantTx,
  input: { jobId: string; customerId: string; vehicleId?: string | null },
): Promise<EarlierDeclinedRepair[]> {
  if (!input.vehicleId) return [];
  const r = await tx.execute(sql`
    SELECT r.id, r.description, r.declined_at, r.source_line_id,
      line.value AS line, j.data AS job_data
    FROM app.recommendation r
    JOIN app.estimate_version e
      ON e.business_id=r.business_id AND e.id=r.source_version_id
    CROSS JOIN LATERAL (
      SELECT value FROM jsonb_array_elements(e.snapshot->'lines')
      WHERE value->>'id'=r.source_line_id LIMIT 1
    ) line
    LEFT JOIN app.job j ON j.business_id=e.business_id AND j.id=e.quote_id
    WHERE r.business_id=${tx.businessId}
      AND r.customer_id=${input.customerId}
      AND r.vehicle_id=${input.vehicleId}
      AND r.status='open'
      AND e.quote_id<>${input.jobId}
      AND r.declined_at > now() - interval '18 months'
    ORDER BY r.declined_at DESC, r.id
    LIMIT 100`);
  type Row = {
    id: string;
    description: string;
    declined_at: string | Date;
    line: {
      kind: "part" | "labor";
      description: string;
      quantity: number;
      unitPriceCents: number;
      totalCents: number;
      taxable?: boolean;
    };
    job_data: Partial<JobInput> | null;
  };
  const rows = r.rows as Row[];
  const repairs = new Map<string, EarlierDeclinedRepair>();
  const repairFor = (name: string, row: Row) => {
    const key = `${String(row.declined_at)}|${name}`;
    let repair = repairs.get(key);
    if (!repair) {
      repair = {
        id: row.id,
        name,
        declinedAt: new Date(row.declined_at).toISOString(),
        totalCents: 0,
        labor: {
          description: name,
          estimatedHoursHundredths: 0,
          actualHoursHundredths: null,
          sellRateCents: 0,
          costRateCents: null,
        },
        parts: [],
      };
      repairs.set(key, repair);
    }
    return repair;
  };
  // Labor first, so each part finds the repair it belongs to.
  const ordered = [...rows].sort((a, b) =>
    a.line.kind === b.line.kind ? 0 : a.line.kind === "labor" ? -1 : 1,
  );
  for (const row of ordered) {
    const { line } = row;
    const saved = row.job_data;
    if (line.kind === "labor") {
      const repair = repairFor(line.description, row);
      const before = saved?.labor?.find(
        (l) => l.description === line.description,
      );
      repair.id = row.id;
      repair.labor = {
        description: line.description,
        recommendationId: row.id,
        estimatedHoursHundredths: Math.round(line.quantity * 100),
        actualHoursHundredths: null,
        sellRateCents: line.unitPriceCents,
        costRateCents: before?.costRateCents ?? null,
        ...(line.taxable !== undefined ? { taxable: line.taxable } : {}),
      };
      repair.totalCents += line.totalCents;
      continue;
    }
    const cut = line.description.indexOf(SEPARATOR);
    const name = cut > 0 ? line.description.slice(0, cut) : line.description;
    const repair = repairFor(name, row);
    const before = saved?.parts?.find(
      (p) => p.description === line.description,
    );
    repair.parts.push({
      recommendationId: row.id,
      description:
        cut > 0
          ? line.description.slice(cut + SEPARATOR.length)
          : line.description,
      quantity: line.quantity,
      unitCostCents: before?.unitCostCents ?? null,
      unitPriceCents: line.unitPriceCents,
      ...(line.taxable !== undefined ? { taxable: line.taxable } : {}),
      ...(before?.partItemId ? { partItemId: before.partItemId } : {}),
    });
    repair.totalCents += line.totalCents;
  }
  return [...repairs.values()];
}
