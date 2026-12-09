import { describe, expect, it } from "vitest";
import { dailyMetricsCsv } from "../account";
import { displayClock } from "../locale";
import { formatShortDate } from "../utils";

describe("locale formatting", () => {
  it("re-renders stored 12-hour clock strings in the user's locale", () => {
    expect(displayClock("10:45 PM", "en-US")).toBe("10:45 PM");
    expect(displayClock("10:45 PM", "en-GB")).toBe("22:45");
    expect(displayClock(null)).toBeNull();
  });

  it("formats dates per locale", () => {
    expect(formatShortDate("2026-09-21", "en-US")).toBe("Sep 21");
    expect(formatShortDate("2026-09-21", "en-GB")).toBe("21 Sept");
  });
});

describe("dailyMetricsCsv", () => {
  it("writes a header and one row per day, with blanks for missing readings", () => {
    const csv = dailyMetricsCsv([{ date: "2026-12-01", steps: 8000, restingHeartRate: null, readinessScore: 72 }]);
    const [header, row] = csv.trim().split("\n");
    expect(header.split(",")[0]).toBe("date");
    expect(row).toBe("2026-12-01,8000,,,,,,,,,72");
  });
});
