import { describe, expect, it } from "vitest";
import { reminderMessage } from "../push/messages";
import { dueReminders, localClock, reminderTimes } from "../push/schedule";
import { DEFAULT_SETTINGS, type Settings } from "../settings/types";

const on: Settings = { ...DEFAULT_SETTINGS, wakeTime: "07:00", sleepGoalMinutes: 480, reminders: { morning: true, bedtime: true } };
const at = (iso: string) => new Date(iso);

describe("reminder schedule", () => {
  it("reads the local clock in the user's zone", () => {
    expect(localClock(at("2026-12-09T15:30:00Z"), "America/Los_Angeles")).toEqual({ date: "2026-12-09", minutes: 7 * 60 + 30 });
    expect(localClock(at("2026-12-09T15:30:00Z"), "Not/AZone")).toEqual({ date: "2026-12-09", minutes: 15 * 60 + 30 });
  });

  it("nudges 30 minutes before target lights-out", () => {
    expect(reminderTimes(on)).toEqual({ morning: "07:00", bedtime: "22:30" });
  });

  it("sends the morning briefing within two hours of wake time, once a day", () => {
    const tz = "America/Los_Angeles";
    expect(dueReminders(on, {}, at("2026-12-09T14:59:00Z"), tz)).toEqual([]); // 06:59
    expect(dueReminders(on, {}, at("2026-12-09T15:20:00Z"), tz)).toEqual([{ kind: "morning", date: "2026-12-09" }]);
    expect(dueReminders(on, { morning: "2026-12-09" }, at("2026-12-09T16:10:00Z"), tz)).toEqual([]);
    expect(dueReminders(on, {}, at("2026-12-09T17:00:00Z"), tz)).toEqual([]); // 09:00, window over
  });

  it("only sends what the user turned on", () => {
    const morningOnly = { ...on, reminders: { morning: true, bedtime: false } };
    expect(dueReminders(morningOnly, {}, at("2026-12-10T06:40:00Z"), "America/Los_Angeles")).toEqual([]); // 22:40
    expect(dueReminders(on, {}, at("2026-12-10T06:40:00Z"), "America/Los_Angeles")).toEqual([{ kind: "bedtime", date: "2026-12-09" }]);
  });

  it("keeps a late-evening nudge on its own day after midnight", () => {
    const late = { ...on, wakeTime: "08:30", sleepGoalMinutes: 480 }; // lights out 00:30, nudge 00:00
    const owl = { ...on, wakeTime: "07:00", sleepGoalMinutes: 450 }; // lights out 23:30, nudge 23:00
    expect(dueReminders(owl, {}, at("2026-12-10T00:20:00Z"), "UTC")).toEqual([{ kind: "bedtime", date: "2026-12-09" }]);
    expect(dueReminders(owl, { bedtime: "2026-12-09" }, at("2026-12-10T00:20:00Z"), "UTC")).toEqual([]);
    expect(dueReminders(late, {}, at("2026-12-10T00:10:00Z"), "UTC")).toEqual([{ kind: "bedtime", date: "2026-12-10" }]);
  });

  it("words the messages from the settings", () => {
    expect(reminderMessage("bedtime", on).body).toBe("Lights out by 11:00 PM gets you 8h before 7:00 AM.");
    expect(reminderMessage("morning", on, { steps: 8432 }).body).toBe("Yesterday: 8,432 steps. Your plan for today is ready.");
    expect(reminderMessage("morning", on, null).body).toBe("Your plan for today is ready.");
  });
});
