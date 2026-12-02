import type { JobInput } from "@/domain/jobs";
import type { InspectionItem } from "@/lib/inspection-templates";

/**
 * Build an advisor-only, UNSAVED estimate draft from submitted inspection
 * findings. Pricing is deliberately left for the advisor to set.
 *
 * Pass/N/A do not create chargeable lines. Caution/Fail remain visible in the
 * inspection itself even when the advisor elects not to quote a repair.
 */
export function withInspectionRecommendations(
  initial: JobInput,
  items: InspectionItem[],
): JobInput {
  // The initial import happens once. Reopening an already-priced RO must not
  // recreate a zero-dollar line if the advisor rewrote its description.
  if (initial.labor.some((line) => line.fromInspection)) return initial;
  const existing = new Set(
    initial.labor.map((line) => line.description.trim().toLocaleLowerCase()),
  );
  const labor = [...initial.labor];
  // What the customer came in for is the first repair on the estimate, shown
  // to them as "Work you originally requested". Findings follow it as
  // recommendations.
  const concern = initial.concerns?.trim().split("\n")[0]?.trim();
  const requested = labor.some(
    (line) =>
      !line.fromInspection &&
      !line.recommendationSource &&
      !line.recommendationId,
  );
  if (concern && !requested) {
    const description = `Diagnose and repair: ${concern}`.slice(0, 130);
    existing.add(description.toLocaleLowerCase());
    labor.unshift({
      description,
      estimatedHoursHundredths: 100,
      actualHoursHundredths: null,
      sellRateCents: 0,
      costRateCents: null,
    });
  }
  for (const item of items) {
    if (item.status !== "watch" && item.status !== "fix") continue;
    if (item.addedToJob) continue;
    const recommendation = (item.recommendedWork || item.note).trim();
    if (!recommendation) continue;
    // "Replace front brake pads" reads cleanly on its own; a bare finding
    // note still needs the inspection item for context.
    const description = (
      item.recommendedWork?.trim()
        ? recommendation
        : item.label + ": " + recommendation
    ).slice(0, 130);
    const key = description.toLocaleLowerCase();
    if (existing.has(key)) continue;
    existing.add(key);
    labor.push({
      description,
      fromInspection: true,
      estimatedHoursHundredths: item.hoursHundredths || 100,
      actualHoursHundredths: null,
      sellRateCents: 0,
      costRateCents: null,
    });
  }
  return { ...initial, labor };
}
