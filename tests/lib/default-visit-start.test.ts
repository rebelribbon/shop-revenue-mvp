import { expect, it } from "vitest";
import { defaultVisitStart } from "@/lib/timezone";

const tz = "America/Chicago";
// 2026-12-03 is a Thursday; Chicago is UTC-6 in December.
const at = (hhmm: string) => new Date(`2026-12-03T${hhmm}:00-06:00`);

it("never offers a time that has already passed", () => {
  expect(defaultVisitStart("2026-12-03", at("07:30"), tz)).toBe(
    "2026-12-03T09:00",
  );
  expect(defaultVisitStart("2026-12-03", at("10:15"), tz)).toBe(
    "2026-12-03T11:00",
  );
  expect(defaultVisitStart("2026-12-03", at("17:09"), tz)).toBe(
    "2026-12-04T09:00",
  );
  expect(defaultVisitStart("2026-12-07", at("17:09"), tz)).toBe(
    "2026-12-07T09:00",
  );
  expect(defaultVisitStart("2026-12-01", at("10:00"), tz)).toBe(
    "2026-12-04T09:00",
  );
});
