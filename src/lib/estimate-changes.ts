import type { EstimateSnapshot } from "@/db/schema/m3";

// The customer sees the new immutable estimate. This summary is an audit
// supplement: it is derived from both stored versions, never entered by staff.
export function automaticEstimateChanges(
  prior: EstimateSnapshot | null,
  current: EstimateSnapshot,
): string | null {
  if (!prior) return null;
  const changes: string[] = [];
  const oldLines = prior.lines.map((line) => ({ line, used: false }));

  for (const line of current.lines) {
    const match = oldLines.find(
      (old) =>
        !old.used &&
        old.line.kind === line.kind &&
        old.line.description === line.description,
    );
    if (!match) {
      changes.push(`Added ${line.description} (${money(line.totalCents)})`);
      continue;
    }
    match.used = true;
    const before = match.line;
    if (
      before.quantity !== line.quantity ||
      before.unitPriceCents !== line.unitPriceCents ||
      before.totalCents !== line.totalCents ||
      before.taxable !== line.taxable
    ) {
      // Customers read this, so say it the way a counter person would:
      // "Alignment: $150.00 → $120.00".
      const details: string[] = [];
      if (before.totalCents !== line.totalCents)
        details.push(`${money(before.totalCents)} → ${money(line.totalCents)}`);
      if (before.quantity !== line.quantity)
        details.push(`quantity ${before.quantity} → ${line.quantity}`);
      if (before.taxable !== line.taxable) details.push("tax updated");
      if (!details.length)
        details.push(
          `${money(before.unitPriceCents)} each → ${money(line.unitPriceCents)} each`,
        );
      changes.push(`${line.description}: ${details.join(", ")}`);
    }
  }
  for (const old of oldLines) {
    if (!old.used) changes.push(`Removed ${old.line.description}`);
  }
  if (prior.taxBps !== current.taxBps)
    changes.push(`Sales tax ${prior.taxBps / 100}% → ${current.taxBps / 100}%`);
  if (prior.terms !== current.terms) changes.push("Customer terms updated");
  if (prior.totalCents !== current.totalCents)
    changes.push(
      `New total ${money(prior.totalCents)} → ${money(current.totalCents)}`,
    );
  if (inspectionKey(prior.inspection) !== inspectionKey(current.inspection))
    changes.push("Inspection results updated");
  if (
    JSON.stringify(prior.photos ?? []) !== JSON.stringify(current.photos ?? [])
  )
    changes.push("Shared inspection media updated");

  // A new version can be required simply to reissue an expired or revoked
  // link, with otherwise identical content.
  return changes.length
    ? changes.join("; ").slice(0, 2000)
    : "Customer estimate reissued with no changes to priced work";
}

// Item order and key order are not meaningful, so compare a canonical form.
// Otherwise a re-price shows "Inspection results updated" when nothing changed.
function inspectionKey(i: EstimateSnapshot["inspection"]): string {
  if (!i) return "null";
  const byLabel = <T extends { label: string }>(xs: T[] = []) =>
    [...xs].sort((a, b) => a.label.localeCompare(b.label));
  return canonical({
    ...i,
    checks: byLabel(i.checks),
    findings: byLabel(i.findings),
  });
}
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v)
      .sort()
      .map(
        (k) =>
          `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`,
      )
      .join(",")}}`;
  return JSON.stringify(v ?? null);
}

const money = (cents: number) => "$" + (cents / 100).toFixed(2);
