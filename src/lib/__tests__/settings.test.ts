import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, sanitizeSettings, targetBedtime } from "../settings/types";

describe("sanitizeSettings", () => {
  it("falls back to defaults for junk", () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ units: "furlongs", stepsGoal: "lots", wakeTime: "25:00", reminders: "yes" })).toEqual(DEFAULT_SETTINGS);
  });

  it("clamps goals and keeps valid values", () => {
    const s = sanitizeSettings({ units: "imperial", stepsGoal: 99_999, sleepGoalMinutes: 100, wakeTime: "06:15", saveChatHistory: false, reminders: { morning: true }, extra: 1 });
    expect(s).toEqual({ units: "imperial", stepsGoal: 50_000, sleepGoalMinutes: 300, wakeTime: "06:15", saveChatHistory: false, reminders: { morning: true, bedtime: false } });
  });

  it("targets lights-out a sleep goal before waking, across midnight", () => {
    expect(targetBedtime({ wakeTime: "07:00", sleepGoalMinutes: 480 })).toBe("23:00");
    expect(targetBedtime({ wakeTime: "05:30", sleepGoalMinutes: 450 })).toBe("22:00");
    expect(targetBedtime({ wakeTime: "10:00", sleepGoalMinutes: 540 })).toBe("01:00");
  });
});
