import { describe, expect, it } from "vitest";
import { keptApprovals } from "@/domain/estimates";
import { repairGroups } from "@/lib/repair-groups";
import type { EstimateSnapshot } from "@/db/schema/m3";

type Line = EstimateSnapshot["lines"][number];
const line = (
  id: string,
  description: string,
  totalCents: number,
  kind: Line["kind"] = "labor",
): Line => ({
  id,
  description,
  kind,
  quantity: 1,
  unitPriceCents: totalCents,
  totalCents,
});

describe("revised estimate keeps the customer's earlier approvals", () => {
  const prior = [
    line("a", "Balance front wheels", 7500),
    line("b", "Four-wheel alignment", 15000),
  ];
  it("keeps unchanged approved work and leaves re-priced work open", () => {
    const next = [
      line("x", "Balance front wheels", 7500),
      line("y", "Four-wheel alignment", 12000),
    ];
    expect(keptApprovals(prior, ["a"], next)).toEqual(["x"]);
  });
  it("never carries a decline forward as an approval", () => {
    const next = [line("y", "Four-wheel alignment", 15000)];
    expect(keptApprovals(prior, ["a"], next)).toEqual([]);
  });
  it("matches each earlier approval to one new line only", () => {
    const next = [
      line("x", "Balance front wheels", 7500),
      line("z", "Balance front wheels", 7500),
    ];
    expect(keptApprovals(prior, ["a"], next)).toEqual(["x"]);
  });
});

describe("repair order on documents", () => {
  it("lists repairs by their labor line even when parts were saved first", () => {
    const groups = repairGroups([
      line("p", "Replace 4 tires · Tire", 66000, "part"),
      line("l1", "Balance front wheels", 7500),
      line("l2", "Replace 4 tires", 15000),
    ]);
    expect(groups.map((g) => g.label)).toEqual([
      "Balance front wheels",
      "Replace 4 tires",
    ]);
  });
});
