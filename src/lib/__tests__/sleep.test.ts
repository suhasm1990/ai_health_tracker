import { describe, expect, it } from "vitest";
import { calculateSleepQualityIndex } from "../health/sleep";
import { emptyDay, latestNightBefore } from "../utils";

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

describe("latestNightBefore", () => {
  const day = (date: string, minutes: number) => ({ ...emptyDay(date, date), sleepDurationMinutes: minutes });

  it("points to the newest earlier night with sleep, skipping nights without the watch", () => {
    const days = [day("2026-12-08", 420), day("2026-12-09", 477), day("2026-12-10", 0)];
    expect(latestNightBefore("2026-12-10", days)?.date).toBe("2026-12-09");
    expect(latestNightBefore("2026-12-11", days)?.date).toBe("2026-12-09");
  });

  it("never returns today itself, and is null with no earlier sleep", () => {
    expect(latestNightBefore("2026-12-10", [day("2026-12-10", 450)])).toBeNull();
    expect(latestNightBefore("2026-12-10", [])).toBeNull();
  });
});
