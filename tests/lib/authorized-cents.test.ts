import { expect, it } from "vitest";
import { authorizedCents } from "@/domain/job-workflow";

const line = (id: string, totalCents: number, taxable = false) =>
  ({ id, totalCents, taxable }) as never;

it("counts only the work the customer approved once they've signed", () => {
  const lines = [line("a", 30000), line("b", 4500)];
  const estimate = { snapshot: { totalCents: 34500, taxBps: 0, lines } };
  // Not signed yet: the whole estimate is the number to chase.
  expect(
    authorizedCents({
      latest: { estimate, authorization: null } as never,
      approved: [],
    }),
  ).toBe(34500);
  // Signed with $45 declined: $300 is billable, not $345.
  expect(
    authorizedCents({
      latest: { estimate, authorization: { approvedLineIds: ["a"] } } as never,
      approved: [lines[0]],
    }),
  ).toBe(30000);
  // Tax follows the approved lines only.
  const taxed = [line("p", 10000, true), line("q", 5000, true)];
  expect(
    authorizedCents({
      latest: {
        estimate: {
          snapshot: { totalCents: 15938, taxBps: 625, lines: taxed },
        },
        authorization: { approvedLineIds: ["p"] },
      } as never,
      approved: [taxed[0]],
    }),
  ).toBe(10625);
  expect(authorizedCents({ latest: null, approved: [] })).toBeNull();
});
