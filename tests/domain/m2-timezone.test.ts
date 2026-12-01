import { describe, expect, it } from "vitest";
import {
  addLocalDays,
  localDateKey,
  localTimeKey,
  formatShopDateTime,
  localDateTimeToUtc,
  localMidnightToUtc,
} from "@/lib/timezone";

describe("M2 business timezone helpers", () => {
  it("converts a Chicago local appointment time to the correct UTC instant", () => {
    expect(
      localDateTimeToUtc("2026-10-25T10:30", "America/Chicago").toISOString(),
    ).toBe("2026-10-25T15:30:00.000Z");
  });

  it("handles the daylight-saving spring boundary", () => {
    expect(
      localDateTimeToUtc("2026-03-09T10:30", "America/Chicago").toISOString(),
    ).toBe("2026-03-09T15:30:00.000Z");
  });

  it("builds local Today/Tomorrow boundaries without using the server timezone", () => {
    const instant = new Date("2026-10-26T03:00:00.000Z");
    expect(localDateKey(instant, "America/Chicago")).toBe("2026-10-25");
    expect(addLocalDays("2026-10-25", 1)).toBe("2026-10-26");
    expect(
      localMidnightToUtc("2026-10-25", "America/Chicago").toISOString(),
    ).toBe("2026-10-25T05:00:00.000Z");
  });

  it("keeps the shop's day and appointment time when UTC has crossed midnight", () => {
    const instant = new Date("2026-12-01T00:30:00Z");
    expect(localDateKey(instant, "America/Chicago")).toBe("2026-11-30");
    expect(localTimeKey(instant, "America/Chicago")).toBe("18:30");
    expect(localDateKey(instant, "America/Los_Angeles")).toBe("2026-11-30");
    expect(localTimeKey(instant, "America/Los_Angeles")).toBe("16:30");
    expect(formatShopDateTime(instant, "America/New_York")).toBe(
      "Nov 30, 7:30 PM",
    );
  });

  it("uses the shop's daylight saving offset and midnight without a 24:00 value", () => {
    expect(
      localTimeKey(new Date("2026-07-01T07:00:00Z"), "America/Los_Angeles"),
    ).toBe("00:00");
    expect(
      localTimeKey(new Date("2026-12-01T07:00:00Z"), "America/Los_Angeles"),
    ).toBe("23:00");
    expect(formatShopDateTime(null, "Pacific/Honolulu")).toBeNull();
  });
});
