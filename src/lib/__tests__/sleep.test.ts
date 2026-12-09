import { describe, expect, it } from "vitest";
import { calculateSleepQualityIndex } from "../health/sleep";

const night = (asleep: number, inBed: number, deep: number, rem: number, awake = 0) => ({
  minutesAsleep: asleep,
  minutesInSleepPeriod: inBed,
  minutesAwake: awake,
  stagesSummary: [
    { type: "DEEP", minutes: deep },
    { type: "REM", minutes: rem },
    { type: "LIGHT", minutes: asleep - deep - rem },
  ],
});

describe("calculateSleepQualityIndex", () => {
  it("is zero with no sleep", () => {
    expect(calculateSleepQualityIndex(undefined).score).toBe(0);
    expect(calculateSleepQualityIndex({ minutesAsleep: 0 }).score).toBe(0);
  });

  it("scores a full, efficient night with healthy stages near the top", () => {
    const sqi = calculateSleepQualityIndex(night(480, 500, 80, 105, 10));
    expect(sqi.score).toBeGreaterThanOrEqual(90);
    expect(sqi.efficiencyPercent).toBe(96);
  });

  it("scores a short, broken night low", () => {
    expect(calculateSleepQualityIndex(night(300, 420, 20, 30, 90), 15).score).toBeLessThan(60);
  });

  it("does not penalise devices that can't detect stages", () => {
    const staged = calculateSleepQualityIndex({ minutesAsleep: 480, minutesInSleepPeriod: 500, minutesAwake: 10 });
    expect(staged.score).toBeGreaterThanOrEqual(90);
  });

  it("stays within 20–100 for any real night", () => {
    for (const asleep of [30, 200, 480, 900]) {
      const s = calculateSleepQualityIndex(night(asleep, asleep + 30, Math.round(asleep * 0.15), Math.round(asleep * 0.2))).score;
      expect(s).toBeGreaterThanOrEqual(20);
      expect(s).toBeLessThanOrEqual(100);
    }
  });
});
