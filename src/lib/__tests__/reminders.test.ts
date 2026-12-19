import { describe, expect, it } from "vitest";
import { buildDayPlan, type SleepPlan } from "../coach/dayPlan";
import { wakeUpOn } from "../health/sleep";
import type { DataPoint } from "../health/client";
import { getMockMetrics } from "../mockData";
import { BODY_MAX, DETAIL_MAX, TITLE_MAX, basicMorningMessage, bedtimeMessage, clip, eveningFacts, fallbackBriefing, morningFacts, parseBriefing, recentDays, writeEveningReminder, writeMorningBriefing } from "../push/briefing";
import { inboxUrl } from "../push/inbox";
import { awakeAfter, bedtimeNudgeDue, eveningWindow, localClock, morningFallbackTime, morningWindow, nudgeTime, settingsBedtime } from "../push/schedule";
import { DEFAULT_SETTINGS, type Settings } from "../settings/types";

const on: Settings = { ...DEFAULT_SETTINGS, wakeTime: "07:00", sleepGoalMinutes: 480, reminders: { morning: true, bedtime: true } };
const at = (iso: string) => new Date(iso);
const LA = "America/Los_Angeles"; // UTC-8 in December

describe("reminder schedule", () => {
  it("reads the local clock in the user's zone", () => {
    expect(localClock(at("2026-12-09T15:30:00Z"), LA)).toEqual({ date: "2026-12-09", minutes: 7 * 60 + 30 });
    expect(localClock(at("2026-12-09T15:30:00Z"), "Not/AZone")).toEqual({ date: "2026-12-09", minutes: 15 * 60 + 30 });
  });

  it("watches for a wake-up from 3 hours before the usual wake time, falling back 2 hours after it", () => {
    expect(morningWindow(on, {}, at("2026-12-09T11:59:00Z"), LA)).toBeNull(); // 03:59
    expect(morningWindow(on, {}, at("2026-12-09T12:10:00Z"), LA)).toEqual({ date: "2026-12-09", fallbackDue: false }); // 04:10
    expect(morningWindow(on, {}, at("2026-12-09T16:30:00Z"), LA)).toEqual({ date: "2026-12-09", fallbackDue: false }); // 08:30
    expect(morningWindow(on, {}, at("2026-12-09T17:05:00Z"), LA)).toEqual({ date: "2026-12-09", fallbackDue: true }); // 09:05
    expect(morningWindow(on, {}, at("2026-12-09T19:05:00Z"), LA)).toBeNull(); // 11:05, too late to be useful
    expect(morningWindow(on, { morning: "2026-12-09" }, at("2026-12-09T15:20:00Z"), LA)).toBeNull();
    expect(morningFallbackTime(on)).toBe("09:00");
  });

  it("keeps a very early wake time's window on the right morning", () => {
    const early = { ...on, wakeTime: "01:30" }; // watching from 22:30 the evening before
    expect(morningWindow(early, {}, at("2026-12-09T23:00:00Z"), "UTC")).toEqual({ date: "2026-12-10", fallbackDue: false });
    expect(morningWindow(early, {}, at("2026-12-10T01:00:00Z"), "UTC")).toEqual({ date: "2026-12-10", fallbackDue: false });
  });

  it("only sends what the user turned on", () => {
    const morningOnly = { ...on, reminders: { morning: true, bedtime: false } };
    expect(eveningWindow(morningOnly, {}, at("2026-12-10T06:40:00Z"), LA)).toBeNull();
    expect(eveningWindow(on, {}, at("2026-12-10T06:40:00Z"), LA)).toEqual({ date: "2026-12-09" });
    const bedtimeOnly = { ...on, reminders: { morning: false, bedtime: true } };
    expect(morningWindow(bedtimeOnly, {}, at("2026-12-09T15:20:00Z"), LA)).toBeNull();
  });

  it("keeps the evening on its own date after midnight, once per evening", () => {
    expect(eveningWindow(on, {}, at("2026-12-10T00:20:00Z"), "UTC")).toEqual({ date: "2026-12-09" });
    expect(eveningWindow(on, { bedtime: "2026-12-09" }, at("2026-12-10T00:20:00Z"), "UTC")).toBeNull();
    expect(eveningWindow(on, {}, at("2026-12-10T04:10:00Z"), "UTC")).toBeNull();
    expect(eveningWindow(on, {}, at("2026-12-10T16:59:00Z"), "UTC")).toBeNull();
  });

  it("nudges up to half an hour ahead of the 30-minutes-before time, never after lights-out", () => {
    expect(nudgeTime("22:40")).toBe("22:10");
    expect(bedtimeNudgeDue("22:40", at("2026-12-09T21:30:00Z"), "UTC")).toBe(false); // 21:30
    expect(bedtimeNudgeDue("22:40", at("2026-12-09T21:45:00Z"), "UTC")).toBe(true); // 21:45, 55 min before bed
    expect(bedtimeNudgeDue("22:40", at("2026-12-09T22:30:00Z"), "UTC")).toBe(true);
    // A bedtime after midnight
    expect(bedtimeNudgeDue("00:30", at("2026-12-09T23:00:00Z"), "UTC")).toBe(false);
    expect(bedtimeNudgeDue("00:30", at("2026-12-09T23:35:00Z"), "UTC")).toBe(true);
    // Re-planning starts two hours ahead
    expect(bedtimeNudgeDue("22:40", at("2026-12-09T20:15:00Z"), "UTC", 120)).toBe(true);
    expect(bedtimeNudgeDue("22:40", at("2026-12-09T19:00:00Z"), "UTC", 120)).toBe(false);
  });

  it("falls back to the settings bedtime", () => {
    expect(settingsBedtime(on)).toBe("23:00");
  });
});

const sleepPoint = (start: string, end: string, minutesAsleep: number, endUtcOffset = "-28800s"): DataPoint => ({
  sleep: { interval: { startTime: start, endTime: end, endUtcOffset }, summary: { minutesAsleep, minutesInSleepPeriod: minutesAsleep + 20, minutesAwake: 20 } },
});

describe("wake-up detection", () => {
  it("finds this morning's main sleep and ignores naps and earlier nights", () => {
    const points = [
      sleepPoint("2026-12-09T23:00:00Z", "2026-12-10T00:00:00Z", 55), // afternoon nap on the 9th... ends 16:00 local
      sleepPoint("2026-12-09T07:10:00Z", "2026-12-09T14:48:00Z", 430), // last night, woke 06:48 local
      sleepPoint("2026-12-08T07:00:00Z", "2026-12-08T15:00:00Z", 450),
    ];
    expect(wakeUpOn(points, "2026-12-09", LA)?.toISOString()).toBe("2026-12-09T14:48:00.000Z");
    expect(wakeUpOn(points.slice(0, 1), "2026-12-09", LA)).toBeNull();
    expect(wakeUpOn(points, "2026-12-10", LA)).toBeNull();
  });
});

describe("awake for the day", () => {
  // 2026-12-18: the watch closed the night at 5:45 AM during a brief awakening; the user slept on to 7:55 AM.
  const splitEnd = at("2026-12-18T13:45:00Z");

  it("waits while there are no steps after a session ends", () => {
    expect(awakeAfter(splitEnd, 0, at("2026-12-18T14:04:00Z"))).toBe(false); // 6:04 AM, still asleep
    expect(awakeAfter(splitEnd, 40, at("2026-12-18T15:04:00Z"))).toBe(false); // a bathroom trip is not a wake-up
  });

  it("sends once the user is on their feet", () => {
    expect(awakeAfter(at("2026-12-18T15:55:00Z"), 228, at("2026-12-18T16:50:00Z"))).toBe(true);
  });

  it("leaves unreadable steps to the fallback time", () => {
    expect(awakeAfter(splitEnd, null, at("2026-12-18T16:00:00Z"))).toBe(false);
  });

  it("ignores a session that has not ended yet", () => {
    expect(awakeAfter(at("2026-12-18T16:00:00Z"), 500, at("2026-12-18T15:00:00Z"))).toBe(false);
  });
});

describe("morning briefing", () => {
  const date = "2026-12-09";
  const payload = getMockMetrics(date);
  const plan = buildDayPlan({ today: payload.today, history: payload.history7Days, baseline: payload.baseline, signals: payload.signals, todayWorkouts: payload.todayWorkouts, hour: 7 });

  it("hands the model last night's sleep, the plan and what the user told the coach", () => {
    const facts = morningFacts({ date, payload, plan, wokeAt: new Date(), habitsYesterday: ["alcohol"], memories: ["Sore left knee"] });
    expect(facts.weekday).toBe("Wednesday");
    expect(facts.lastNight?.asleep).toBeTruthy();
    expect(facts.todayWorkout.title).toBe(plan.workout.title);
    expect(facts.habitsLoggedYesterday).toEqual(["Alcohol"]);
    expect(facts.aboutUser).toEqual(["Sore left knee"]);
  });

  it("says when last night hasn't synced instead of using an older night", () => {
    const stale = { ...payload, freshness: { ...payload.freshness, fallbackDate: "2026-12-08" } };
    const facts = morningFacts({ date, payload: stale, plan, wokeAt: null });
    expect(facts.lastNight).toBeUndefined();
    expect(facts.sleepNotSynced).toBe(true);
    expect(facts.vitals).toEqual([]);
  });

  it("reads the model's JSON, even fenced, and keeps it lock-screen length", () => {
    expect(parseBriefing('```json\n{"title":"Slept 6h 40m · Readiness 71","body":"**HRV** is low."}\n```')).toEqual({ title: "Slept 6h 40m · Readiness 71", body: "HRV is low." });
    expect(parseBriefing("no json here")).toBeNull();
    expect(parseBriefing('{"title":"","body":"x"}')).toBeNull();
    const long = parseBriefing(JSON.stringify({ title: "t".repeat(80), body: "word ".repeat(80) }))!;
    expect(long.title.length).toBeLessThanOrEqual(TITLE_MAX);
    expect(long.body.length).toBeLessThanOrEqual(BODY_MAX);
    expect(clip("one two three", 9)).toBe("one two…");
  });

  it("uses the model's words, and the plan's own when the model fails", async () => {
    const facts = morningFacts({ date, payload, plan, wokeAt: new Date() });
    const written = await writeMorningBriefing(facts, async () => '{"title":"Slept 7h · Readiness 80","body":"Recovery is on track. Run as planned."}');
    expect(written).toMatchObject({ title: "Slept 7h · Readiness 80", byModel: true, url: "/" });
    const failed = await writeMorningBriefing(facts, async () => {
      throw new Error("down");
    });
    expect(failed.byModel).toBe(false);
    expect(failed).toMatchObject(fallbackBriefing(facts));
    expect(failed.body).toContain(plan.workout.title);
    const none = await writeMorningBriefing(facts, async () => null);
    expect(none.byModel).toBe(false);
  });

  it("keeps the basic briefing for users whose wearable can't be read", () => {
    expect(basicMorningMessage({ steps: 8432 }).body).toBe("Yesterday: 8,432 steps. Your plan for today is ready.");
    expect(basicMorningMessage(null).body).toBe("Your plan for today is ready.");
  });
});

describe("bedtime nudge", () => {
  it("names the Today plan's bedtime and the sleep debt", () => {
    const sleep: SleepPlan = { bedtime: "10:25 PM", wake: "6:45 AM", targetMinutes: 495, debtMinutes: 90, reason: "" };
    expect(bedtimeMessage(sleep, on).body).toBe("In bed by 10:25 PM for 8h 15m of sleep before your usual 6:45 AM wake-up. You're 1h 30m short over the last 3 nights.");
  });

  it("uses the settings without sleep data", () => {
    expect(bedtimeMessage(null, on).body).toBe("Lights out by 11:00 PM gets you 8h before 7:00 AM.");
  });
});

describe("previous days and the in-app detail", () => {
  const date = "2026-12-09";
  const payload = getMockMetrics(date);

  it("describes the days before today, newest first, with their average sleep", () => {
    const { days, averageAsleep } = recentDays(payload.history7Days, date);
    expect(days.length).toBeGreaterThan(0);
    expect(days.every((d) => d.date < date)).toBe(true);
    expect([...days].sort((a, b) => b.date.localeCompare(a.date))).toEqual(days);
    expect(averageAsleep).toMatch(/\d+h/);
  });

  it("keeps the detail's lines, drops bullets and stays short", () => {
    const parsed = parseBriefing(JSON.stringify({ title: "In bed by 10:40 PM", body: "You're 1h 20m short.", detail: "- Bed by 10:40 PM for 8h\n\n• **Dim** the lights now" }))!;
    expect(parsed.detail).toBe("Bed by 10:40 PM for 8h\nDim the lights now");
    const long = parseBriefing(JSON.stringify({ title: "t", body: "b", detail: "word ".repeat(200) }))!;
    expect(long.detail!.length).toBeLessThanOrEqual(DETAIL_MAX);
    expect(parseBriefing('{"title":"t","body":"b"}')).toEqual({ title: "t", body: "b" });
  });

  it("gives the morning fallback a short detail too", () => {
    const plan = buildDayPlan({ today: payload.today, history: payload.history7Days, baseline: payload.baseline, signals: payload.signals, todayWorkouts: payload.todayWorkouts, hour: 7 });
    const facts = morningFacts({ date, payload, plan, wokeAt: new Date() });
    expect(facts.previousDays?.length).toBeGreaterThan(0);
    const detail = fallbackBriefing(facts).detail!;
    expect(detail.split("\n").length).toBeLessThanOrEqual(3);
  });

  it("points a tapped notification at its saved copy", () => {
    expect(inboxUrl("abc-123")).toBe("/notifications?open=abc-123");
  });
});

describe("bedtime reminder written by the model", () => {
  const date = "2026-12-09";
  const payload = getMockMetrics(date);
  const plan = buildDayPlan({ today: payload.today, history: payload.history7Days, baseline: payload.baseline, signals: payload.signals, todayWorkouts: payload.todayWorkouts, hour: 21 });
  const settings = { wakeTime: "07:00", sleepGoalMinutes: 480 };

  it("hands the model tonight's target, today, the previous days and logged habits", () => {
    const facts = eveningFacts({ date, payload, plan, habitsToday: ["late_caffeine"], memories: ["Sore left knee"] })!;
    expect(facts.tonight.bedtime).toBe(plan.sleep!.bedtime);
    expect(facts.previousDays?.length).toBeGreaterThan(0);
    expect(facts.habitsLoggedToday).toEqual([expect.any(String)]);
    expect(facts.aboutUser).toEqual(["Sore left knee"]);
    expect(["done", "skipped", "not done"]).toContain(facts.todayWorkout.status);
    expect(eveningFacts({ date, payload, plan: { ...plan, sleep: null } })).toBeNull();
  });

  it("uses the model's words, and the plan's own when the model fails", async () => {
    const facts = eveningFacts({ date, payload, plan })!;
    const written = await writeEveningReminder(facts, settings, plan.sleep!, async () => '{"title":"In bed by 10:40 PM","body":"Two short nights in a row. Dim the lights now.","detail":"Bed 10:40 PM, up 7:00 AM"}');
    expect(written).toMatchObject({ title: "In bed by 10:40 PM", detail: "Bed 10:40 PM, up 7:00 AM", tag: "aht-bedtime", byModel: true });
    const failed = await writeEveningReminder(facts, settings, plan.sleep!, async () => {
      throw new Error("down");
    });
    expect(failed).toMatchObject({ ...bedtimeMessage(plan.sleep!, settings), byModel: false });
  });
});
