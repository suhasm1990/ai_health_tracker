import { describe, expect, it } from "vitest";
import { buildDayPlan } from "../coach/dayPlan";
import { calculateReadiness } from "../readiness";
import type { DailyMetricSummary } from "../types";
import { emptyDay } from "../utils";

const day = (overrides: Partial<DailyMetricSummary> = {}): DailyMetricSummary => ({ ...emptyDay("2026-12-09", "Today"), ...overrides });
const stages = (deep: number, rem: number, light: number) => [
  { stage: "Deep" as const, durationMinutes: deep, percentage: 0 },
  { stage: "REM" as const, durationMinutes: rem, percentage: 0 },
  { stage: "Light" as const, durationMinutes: light, percentage: 0 },
];

describe("calculateReadiness", () => {
  it("never invents a good score for an empty day", () => {
    const r = calculateReadiness(day());
    expect(r.sufficient).toBe(false);
    expect(r.tier.label).toBe("Not enough data");
    expect(r.factors.autonomic.measured).toBe(false);
    expect(r.factors.sleep.measured).toBe(false);
    expect(r.factors.cardiac.measured).toBe(false);
    // Placeholders are cautious: the old code scored an empty day around 81.
    expect(r.score).toBeLessThan(65);
  });

  it("needs sleep, a heart reading and 7 earlier nights to be sufficient", () => {
    const week = Array.from({ length: 7 }, (_, i) => day({ date: `2026-12-0${i + 1}`, restingHeartRate: 58 + (i % 3), sleepDurationMinutes: 450 }));
    expect(calculateReadiness(day({ sleepDurationMinutes: 450, sleepScore: 82 }), week).sufficient).toBe(false);
    expect(calculateReadiness(day({ restingHeartRate: 58 }), week).sufficient).toBe(false);
    expect(calculateReadiness(day({ sleepDurationMinutes: 450, sleepScore: 82, restingHeartRate: 58 }), week).sufficient).toBe(true);
  });

  it("waits for a baseline before scoring, like Fitbit's first 7 nights", () => {
    const three = Array.from({ length: 3 }, (_, i) => day({ date: `2026-12-0${i + 6}`, restingHeartRate: 58, heartRateVariability: 50, sleepDurationMinutes: 450 }));
    const r = calculateReadiness(day({ sleepDurationMinutes: 450, sleepScore: 82, restingHeartRate: 58, heartRateVariability: 50 }), three);
    expect(r.sufficient).toBe(false);
    expect(r.baselineNights).toBe(3);
    expect(r.tier.label).toBe("Building your baseline");
  });

  it("scores a well-recovered day as high readiness", () => {
    const history = Array.from({ length: 7 }, (_, i) => day({ date: `2026-12-0${i + 1}`, heartRateVariability: 50, restingHeartRate: 60 }));
    const r = calculateReadiness(day({ heartRateVariability: 62, restingHeartRate: 56, sleepDurationMinutes: 490, sleepScore: 91, sleepStages: stages(90, 120, 280), steps: 3000 }), history);
    expect(r.sufficient).toBe(true);
    expect(r.score).toBeGreaterThanOrEqual(85);
    expect(r.factors.autonomic.isPeak).toBe(true);
  });

  it("drops for suppressed HRV and elevated resting HR", () => {
    const history = Array.from({ length: 7 }, (_, i) => day({ date: `2026-12-0${i + 1}`, heartRateVariability: 60, restingHeartRate: 55 }));
    const r = calculateReadiness(day({ heartRateVariability: 38, restingHeartRate: 63, sleepDurationMinutes: 330, sleepScore: 58, steps: 2000 }), history);
    expect(r.score).toBeLessThan(65);
    expect(r.tier.theme).toBe("amber");
  });

  it("labels an HRV-less day as estimated, not measured HRV", () => {
    const history = Array.from({ length: 7 }, (_, i) => day({ date: `2026-12-0${i + 1}`, restingHeartRate: 57 + (i % 3) }));
    const r = calculateReadiness(day({ restingHeartRate: 58, sleepDurationMinutes: 450, sleepScore: 80 }), history);
    expect(r.factors.autonomic.status).toBe("Estimated");
    expect(r.factors.autonomic.score).toBeLessThanOrEqual(Math.round(r.factors.autonomic.max * 0.85));
  });

  it("judges HRV against personal spread, not fixed ratio bands", () => {
    const history = Array.from({ length: 7 }, (_, i) => day({ date: `2026-12-0${i + 1}`, heartRateVariability: [40, 50, 60][i % 3], restingHeartRate: 60, sleepDurationMinutes: 460, sleepScore: 85 }));
    const base = { restingHeartRate: 60, sleepDurationMinutes: 460, sleepScore: 85, steps: 3000 };
    // 44 ms is 12% below a 50 ms mean but inside a wide personal range, so it is not "suppressed".
    expect(calculateReadiness(day({ ...base, heartRateVariability: 44 }), history).factors.autonomic.status).toBe("Within your range");
    expect(calculateReadiness(day({ ...base, heartRateVariability: 30 }), history).factors.autonomic.status).toMatch(/below your range/);
  });

  it("ignores today's step count", () => {
    const history = Array.from({ length: 7 }, (_, i) => day({ date: `2026-12-0${i + 1}`, heartRateVariability: 50 + (i % 3), restingHeartRate: 60, sleepDurationMinutes: 460 }));
    const base = { heartRateVariability: 51, restingHeartRate: 60, sleepDurationMinutes: 460, sleepScore: 85 };
    expect(calculateReadiness(day({ ...base, steps: 500 }), history).score).toBe(calculateReadiness(day({ ...base, steps: 18000 }), history).score);
  });

  it("drops for a raised breathing rate or skin temperature", () => {
    const history = Array.from({ length: 7 }, (_, i) => day({ date: `2026-12-0${i + 1}`, heartRateVariability: 50 + (i % 3), restingHeartRate: 60, sleepDurationMinutes: 460, respiratoryRate: 14 + (i % 2) * 0.4, skinTemperatureDeviationCelsius: (i % 3) * 0.1 }));
    const base = { heartRateVariability: 51, restingHeartRate: 60, sleepDurationMinutes: 460, sleepScore: 85 };
    const normal = calculateReadiness(day({ ...base, respiratoryRate: 14.2, skinTemperatureDeviationCelsius: 0.1 }), history);
    const feverish = calculateReadiness(day({ ...base, respiratoryRate: 16.5, skinTemperatureDeviationCelsius: 1.2 }), history);
    expect(normal.factors.body.status).toBe("Within your range");
    expect(feverish.factors.body.status).toBe("Elevated");
    expect(feverish.score).toBeLessThan(normal.score);
  });

  it("counts a week of short sleep, not just last night", () => {
    const rested = Array.from({ length: 7 }, (_, i) => day({ date: `2026-12-0${i + 1}`, heartRateVariability: 50 + (i % 3), restingHeartRate: 60, sleepDurationMinutes: 480 }));
    const shortWeek = rested.map((d) => ({ ...d, sleepDurationMinutes: 370 }));
    const tonight = day({ heartRateVariability: 51, restingHeartRate: 60, sleepDurationMinutes: 450, sleepScore: 84 });
    expect(calculateReadiness(tonight, shortWeek).score).toBeLessThan(calculateReadiness(tonight, rested).score);
  });
});

describe("buildDayPlan without enough data", () => {
  it("plans a normal day and shows no readiness number", () => {
    const plan = buildDayPlan({ today: day(), history: [], baseline: { restingHeartRate: null, heartRateVariability: null, sleepMinutes: null, steps: null, days: 0, windowDays: 7, source: "recent" }, hour: 9 });
    expect(plan.readinessScore).toBeNull();
    expect(plan.mode).toBe("steady");
    expect(plan.summary).toMatch(/Not enough overnight data/);
  });
});

describe("a short or poor night", () => {
  // 2026-12-14: HRV and resting HR at baseline after 4h 36m of sleep scored 74 ("Steady") and suggested strength training.
  const history = Array.from({ length: 7 }, (_, i) => day({ date: `2026-12-0${i + 1}`, heartRateVariability: 25, restingHeartRate: 66, sleepDurationMinutes: 430, sleepScore: 85 }));
  const shortNight = day({ heartRateVariability: 25, restingHeartRate: 66, sleepDurationMinutes: 276, sleepScore: 50, sleepStages: stages(40, 50, 186), steps: 6734 });

  it("caps readiness and recommends rest over strength training", () => {
    const r = calculateReadiness(shortNight, history);
    expect(r.sleepCap).not.toBeNull();
    expect(r.sleepCap!.uncapped).toBeGreaterThanOrEqual(65);
    expect(r.score).toBeLessThan(50);
    expect(r.tier.label).toBe("Rest & Active Recovery");
    expect(r.tier.guidance).toMatch(/4h 36m/);
    expect(r.tier.guidance).toMatch(/Skip strength training/);
    expect(r.tier.guidance).not.toMatch(/great day/i);
  });

  it("plans an easy day in the coach", () => {
    const plan = buildDayPlan({ today: shortNight, history, baseline: { restingHeartRate: 66, heartRateVariability: 25, sleepMinutes: 430, steps: 6000, days: 7, windowDays: 7, source: "recent" }, hour: 9 });
    expect(plan.mode).toBe("recover");
    expect(plan.workout.intensity).toBe("easy");
    expect(plan.summary).toMatch(/4h 36m/);
  });

  it("keeps a just-under-6-hour night below Steady", () => {
    const r = calculateReadiness(day({ heartRateVariability: 27, restingHeartRate: 65, sleepDurationMinutes: 353, sleepScore: 81, steps: 3000 }), history);
    expect(r.score).toBe(64);
    expect(r.tier.subtitle).toBe("Short night");
  });

  it("leaves a normal night alone", () => {
    const r = calculateReadiness(day({ heartRateVariability: 25, restingHeartRate: 66, sleepDurationMinutes: 430, sleepScore: 86, steps: 5000 }), history);
    expect(r.sleepCap).toBeNull();
    expect(r.score).toBeGreaterThanOrEqual(65);
  });
});
