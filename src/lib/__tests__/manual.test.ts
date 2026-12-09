import { describe, expect, it } from "vitest";
import { describeEntry, parseManualEntry } from "../manual/types";

describe("parseManualEntry", () => {
  it("rejects unknown kinds and implausible values", () => {
    expect(parseManualEntry({ kind: "steps", value: 5000 })).toHaveProperty("error");
    expect(parseManualEntry({ kind: "weight", value: 5 })).toHaveProperty("error");
    expect(parseManualEntry({ kind: "mood", value: 9 })).toHaveProperty("error");
    expect(parseManualEntry(null)).toHaveProperty("error");
  });

  it("normalises workouts and notes", () => {
    expect(parseManualEntry({ kind: "workout", value: 34.6, activity: "Swim", distanceKm: "1.5", note: "  pool,\n no watch " })).toEqual({
      kind: "workout",
      value: 35,
      data: { activity: "Swim", distanceKm: 1.5, note: "pool, no watch" },
    });
    expect(parseManualEntry({ kind: "workout", value: 20, activity: "Juggling" })).toEqual({ kind: "workout", value: 20, data: { activity: "Other" } });
  });

  it("describes entries in the user's units", () => {
    expect(describeEntry({ kind: "weight", value: 72.4, data: {} }, "imperial")).toBe("159.6 lb");
    expect(describeEntry({ kind: "water", value: 1500, data: {} })).toBe("1.5 L");
    expect(describeEntry({ kind: "workout", value: 30, data: { activity: "Run", distanceKm: 5 } }, "imperial")).toBe("Run · 30 min · 3.1 mi");
    expect(describeEntry({ kind: "mood", value: 4, data: {} })).toBe("Good");
  });
});
