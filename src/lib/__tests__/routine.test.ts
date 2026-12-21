import { describe, expect, it, vi } from "vitest";
import { buildDayPlan, planSleep, type SleepPlan } from "../coach/dayPlan";
import { mentionsSchedule, parseRoutine, routineKey, wakeOn, weekdayOf } from "../coach/routine";
import { routineFromMemories } from "../coach/routineLoader";
import { getMockMetrics } from "../mockData";
import { bedtimeMessage, eveningFacts } from "../push/briefing";
import { DEFAULT_SETTINGS } from "../settings/types";

const FACT = "Wakes up at 6 AM on Mondays and Wednesdays.";

describe("routine from coach memories", () => {
  it("reads wake-up times by weekday and drops anything invalid", () => {
    expect(parseRoutine('```json\n{"wake": {"mon": "06:00", "wed": "06:00", "fri": "6am", "xyz": "07:00"}}\n```')).toEqual({ wake: { mon: "06:00", wed: "06:00" } });
    expect(parseRoutine("not json")).toBeNull();
    expect(parseRoutine(null)).toBeNull();
  });

  it("only asks the model when a memory could be about getting up", async () => {
    expect(mentionsSchedule([FACT])).toBe(true);
    expect(mentionsSchedule(["Alarm goes off at 5:45 on weekdays"])).toBe(true);
    expect(mentionsSchedule(["Has a sore left knee; avoids downhill running."])).toBe(false);
    const complete = vi.fn(async () => '{"wake": {}}');
    expect(await routineFromMemories(["Prefers morning runs outdoors."], null, complete)).toEqual({ key: routineKey(["Prefers morning runs outdoors."]), wake: {} });
    expect(complete).not.toHaveBeenCalled();
  });

  it("asks once per memory list and keeps a failure out of the cache", async () => {
    const complete = vi.fn(async () => '{"wake": {"mon": "06:00", "wed": "06:00"}}');
    const first = await routineFromMemories([FACT], null, complete);
    expect(first?.wake).toEqual({ mon: "06:00", wed: "06:00" });
    expect(await routineFromMemories([FACT], first, complete)).toBe(first);
    expect(complete).toHaveBeenCalledTimes(1);
    // A changed memory list is read again.
    await routineFromMemories([FACT, "Wakes at 5:30 on Fridays."], first, complete);
    expect(complete).toHaveBeenCalledTimes(2);
    expect(await routineFromMemories([FACT], null, async () => null)).toBeNull();
    expect(await routineFromMemories([FACT], null, async () => { throw new Error("down"); })).toBeNull();
  });

  it("finds the wake-up for a date's weekday", () => {
    expect(weekdayOf("2026-12-21")).toBe("mon");
    const routine = { wake: { mon: "06:00", wed: "06:00" } };
    expect(wakeOn(routine, "2026-12-21")).toBe("06:00");
    expect(wakeOn(routine, "2026-12-22")).toBeNull();
    expect(wakeOn(null, "2026-12-21")).toBeNull();
  });
});

describe("bedtime from tomorrow's wake-up", () => {
  const { today, history7Days, baseline } = getMockMetrics();

  it("works back from the wake-up the user told the coach", () => {
    const usual = planSleep(today, history7Days, false)!;
    const told = planSleep(today, history7Days, false, "06:00")!;
    expect(told.wake).toBe("6:00 AM");
    expect(told.wakeFromCoachMemory).toBe(true);
    expect(usual.wakeFromCoachMemory).toBeUndefined();
    expect(told.targetMinutes).toBe(usual.targetMinutes);
    expect(told.reason).toContain("6:00 AM wake-up tomorrow (as you told the coach)");
    // 8h+ asleep and 15 minutes to fall asleep before 6 AM means in bed before 10 PM.
    expect(told.bedtime).toMatch(/PM$/);
    expect(Number(told.bedtime.split(":")[0])).toBeLessThan(10);
  });

  it("still plans tonight from a told wake-up with no nights synced", () => {
    const empty = { ...today, sleepDurationMinutes: 0, sleepEndTime: null };
    expect(planSleep(empty, [], false)).toBeNull();
    expect(planSleep(empty, [], false, "06:00")?.bedtime).toBe("9:45 PM");
  });

  it("flows into the Today plan, the bedtime notification and the model's facts", () => {
    const plan = buildDayPlan({ today, history: history7Days, baseline, hour: 20, wakeTomorrow: "06:00" });
    expect(plan.sleep?.wake).toBe("6:00 AM");
    expect(plan.actions.find((a) => a.id === "sleep")?.label).toBe(`In bed by ${plan.sleep?.bedtime}`);
    expect(bedtimeMessage(plan.sleep as SleepPlan, DEFAULT_SETTINGS).body).toContain("before your 6:00 AM wake-up tomorrow.");
    const facts = eveningFacts({ date: today.date, payload: getMockMetrics(), plan });
    expect(facts?.tonight).toMatchObject({ wakeUp: "6:00 AM", wakeUpSource: "user told the coach" });
  });
});
