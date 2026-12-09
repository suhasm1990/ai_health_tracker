import { clockMinutes, minutesClock, targetBedtime, type ReminderKind, type ReminderState, type Settings } from "../settings/types";
import { shiftIso } from "../utils";

/** The bedtime nudge comes this long before target lights-out, to leave time to wind down. */
export const WIND_DOWN_MINUTES = 30;
/**
 * A reminder may go out up to this long after its time. The job runs hourly and a run can land
 * anywhere in its hour, so a window this wide never misses one; the reminder state stops repeats.
 */
export const SEND_WINDOW_MINUTES = 120;

/** Local calendar date and minutes after midnight at `now` in `timeZone`. */
export function localClock(now: Date, timeZone?: string | null): { date: string; minutes: number } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", { timeZone: timeZone ?? "UTC", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(now);
  } catch {
    return localClock(now, "UTC");
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

/** When each reminder is due, "HH:MM" local. */
export function reminderTimes(settings: Pick<Settings, "wakeTime" | "sleepGoalMinutes">): Record<ReminderKind, string> {
  return { morning: settings.wakeTime, bedtime: minutesClock(clockMinutes(targetBedtime(settings)) - WIND_DOWN_MINUTES) };
}

export interface DueReminder {
  kind: ReminderKind;
  /** The local date the reminder belongs to (a nudge at 23:30 that goes out at 00:20 still counts for the day before). */
  date: string;
}

/** Reminders the user turned on, whose time has come and that were not sent yet for that day. */
export function dueReminders(settings: Settings, state: ReminderState, now: Date, timeZone?: string | null): DueReminder[] {
  const local = localClock(now, timeZone);
  const times = reminderTimes(settings);
  const due: DueReminder[] = [];
  for (const kind of ["morning", "bedtime"] as const) {
    if (!settings.reminders[kind]) continue;
    const since = (local.minutes - clockMinutes(times[kind]) + 1440) % 1440;
    if (since >= SEND_WINDOW_MINUTES) continue;
    const date = since > local.minutes ? shiftIso(local.date, -1) : local.date;
    if (state[kind] === date) continue;
    due.push({ kind, date });
  }
  return due;
}
