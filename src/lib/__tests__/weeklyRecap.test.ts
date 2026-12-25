import { describe, expect, it } from "vitest";
import type { DailyMetricSummary } from "../types";
import { emptyDay, lastDays } from "../utils";
import { buildWeeklyRecap } from "../weeklyRecap";

const TODAY = "2026-12-25";
const day = (date: string, o: Partial<DailyMetricSummary> = {}): DailyMetricSummary => ({ ...emptyDay(date, ""), stepsGoal: 10000, ...o });
/** 14 days ending yesterday: the week before, then this week. */
const fortnight = (before: Partial<DailyMetricSummary>, week: Partial<DailyMetricSummary>) =>
  lastDays("2026-12-24", 14).map((date, i) => day(date, i < 7 ? before : week));

describe("buildWeeklyRecap", () => {
  it("covers the seven days ending yesterday, leaving today out", () => {
    const r = buildWeeklyRecap([day(TODAY, { steps: 99999 })], TODAY);
    expect(r.from).toBe("2026-12-18");
    expect(r.to).toBe("2026-12-24");
    expect(r.days).toHaveLength(7);
    expect(r.steps.value).toBeNull();
    expect(r.recordedDays).toBe(0);
  });

  it("compares with the week before and leads with the biggest change", () => {
    const r = buildWeeklyRecap(fortnight({ steps: 6000, sleepDurationMinutes: 420, restingHeartRate: 60 }, { steps: 9000, sleepDurationMinutes: 425, restingHeartRate: 60 }), TODAY);
    expect(r.steps).toEqual({ value: 9000, previous: 6000, change: 3000 });
    expect(r.headline).toBe("You moved 50% more than the week before.");
  });

  it("does not compare a week with too few recorded days", () => {
    const history = [day("2026-12-24", { steps: 8000 }), ...lastDays("2026-12-17", 7).map((d) => day(d, { steps: 12000 }))];
    const r = buildWeeklyRecap(history, TODAY);
    expect(r.steps.value).toBe(8000);
    expect(r.steps.change).toBeNull();
  });

  it("totals active minutes, counts goal days and finds the best day", () => {
    const history = lastDays("2026-12-24", 7).map((d, i) => day(d, { steps: 8000 + i * 1000, activeZoneMinutes: 25 }));
    const r = buildWeeklyRecap(history, TODAY);
    expect(r.activeMinutes.value).toBe(175);
    expect(r.stepGoalDays).toBe(5);
    expect(r.bestDay).toEqual({ date: "2026-12-24", steps: 14000 });
    expect(r.headline).toContain("150-minute");
  });

  it("asks for more wear before writing a headline from almost nothing", () => {
    const r = buildWeeklyRecap([day("2026-12-24", { steps: 5000 })], TODAY);
    expect(r.headline).toMatch(/few more days/);
  });
});
