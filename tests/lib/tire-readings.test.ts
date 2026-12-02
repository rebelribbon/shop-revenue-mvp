import { describe, expect, it } from "vitest";
import { tireReadings } from "@/lib/inspection-templates";

describe("tire readings on inspection points", () => {
  it("asks for all four pressures on the approved tire point", () => {
    expect(
      tireReadings({ key: "1-4", label: "Tire pressures and wheels" })
        ?.positions,
    ).toEqual(["lf", "rf", "lr", "rr", "spare"]);
  });
  it("asks for one tread depth on a single-tire point", () => {
    const r = tireReadings({ key: "1-2", label: "Left rear tire tread" });
    expect(r?.positions).toEqual(["lr"]);
    expect(r?.unit).toBe("/32");
  });
  it("keeps the legacy keys working", () => {
    expect(
      tireReadings({ key: "tire_tread", label: "Tire tread depth (32nds)" })
        ?.positions,
    ).toHaveLength(5);
  });
  it("ignores points that take no reading", () => {
    expect(tireReadings({ key: "2-0", label: "Front brake pads" })).toBeNull();
  });
});
