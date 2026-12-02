// The checklist a tech walks through, by line of business. Plain names a
// customer understands; each item gets Good / Watch / Needs work.
import { isAutomotive } from "./business-types";
import { inspectionPoints } from "./vehicle-inspection";
import { approvedAutomotivePoints } from "./approved-automotive-inspection";

export type InspectionStatus = "good" | "watch" | "fix" | "na" | "unchecked";
export type InspectionTemplateVersion =
  "approved-2026" | "quick-2026" | "skip-2026";
// Stable approved keys: a quick inspection never claims to cover the omitted points.
const QUICK_KEYS = new Set([
  "0-0",
  "0-1",
  "0-4",
  "1-4",
  "2-0",
  "2-1",
  "2-4",
  "3-0",
  "3-1",
  "3-4",
]);
export type InspectionAssessment = {
  diagnosis: string;
  bay: string;
  vehiclePickedUp: boolean;
  pickedUpAt: string | null;
};
export type InspectionItem = {
  key: string;
  label: string;
  status: InspectionStatus;
  note: string;
  recommendedWork?: string;
  section?: string;
  hint?: string;
  measurements?: Partial<Record<"lf" | "rf" | "lr" | "rr" | "spare", string>>;
  // Hours to quote if it becomes estimate work (hundredths).
  hoursHundredths: number;
  addedToJob: boolean;
};

const AUTO = inspectionPoints.map(
  (item) => [item.id, item.label, 100] as const,
);

const HVAC = [
  ["filter", "Air filter", 25],
  ["coils", "Evaporator & condenser coils", 100],
  ["refrigerant", "Refrigerant level", 100],
  ["electrical", "Electrical & capacitors", 100],
  ["drain", "Condensate drain", 50],
  ["thermostat", "Thermostat", 50],
  ["ducts", "Ductwork & vents", 150],
  ["burner", "Burner / heat exchanger", 150],
] as const;

const HOME = [
  ["exterior", "Exterior & roofline", 100],
  ["plumbing", "Visible plumbing & leaks", 100],
  ["electrical", "Outlets, switches & panel", 100],
  ["doors", "Doors & windows", 100],
  ["safety", "Smoke & CO detectors", 25],
  ["damage", "Damage found on site", 100],
] as const;

export function inspectionTemplate(
  businessType: string,
  version?: InspectionTemplateVersion | null,
): InspectionItem[] {
  if (isAutomotive(businessType) && version === "skip-2026") return [];
  if (
    isAutomotive(businessType) &&
    (version === "approved-2026" || version === "quick-2026")
  )
    return approvedAutomotivePoints
      .filter((item) => version !== "quick-2026" || QUICK_KEYS.has(item.key))
      .map((item) => ({
        key: item.key,
        label: item.label,
        section: item.section,
        hint: item.hint,
        status: "unchecked",
        note: "",
        recommendedWork: "",
        hoursHundredths: 100,
        addedToJob: false,
      }));
  const list = isAutomotive(businessType)
    ? AUTO
    : businessType === "hvac"
      ? HVAC
      : HOME;
  return list.map(([key, label, hours]) => ({
    key,
    label,
    ...(isAutomotive(businessType)
      ? (() => {
          const point = inspectionPoints.find((p) => p.id === key);
          return point ? { section: point.section, hint: point.hint } : {};
        })()
      : {}),
    status: "unchecked",
    note: "",
    recommendedWork: "",
    hoursHundredths: hours,
    addedToJob: false,
  }));
}

export const STATUS_LABELS: Record<InspectionStatus, string> = {
  good: "Pass",
  watch: "Caution",
  fix: "Fail",
  na: "N/A",
  unchecked: "Not checked",
};

export type TirePosition = "lf" | "rf" | "lr" | "rr" | "spare";
/** Which tire readings an inspection point takes, if any. Works for the
 * legacy keys and the approved 40/10-point labels. */
export function tireReadings(item: { key: string; label: string }): {
  heading: string;
  unit: string;
  positions: TirePosition[];
} | null {
  const label = item.label.toLowerCase();
  if (item.key === "tire_pressure" || /tire pressure/.test(label))
    return {
      heading: "Tire pressure (PSI)",
      unit: "PSI",
      positions: ["lf", "rf", "lr", "rr", "spare"],
    };
  if (item.key === "tire_tread" || /tire tread/.test(label)) {
    const one = (
      [
        ["left front", "lf"],
        ["right front", "rf"],
        ["left rear", "lr"],
        ["right rear", "rr"],
      ] as const
    ).find(([words]) => label.includes(words));
    return {
      heading: "Tread depth (32nds)",
      unit: "/32",
      positions: one ? [one[1]] : ["lf", "rf", "lr", "rr", "spare"],
    };
  }
  return null;
}
