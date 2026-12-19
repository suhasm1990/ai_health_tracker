import { clockMinutes, minutesClock, targetBedtime, type ReminderState, type Settings } from "../settings/types";
import { shiftIso } from "../utils";

/** The bedtime nudge comes this long before lights-out, to leave time to wind down. */
export const WIND_DOWN_MINUTES = 30;
/**
 * The job runs about once an hour, at any minute within the hour. Sending a nudge up to this much
 * early means it lands before bedtime rather than after it.
 */
export const BEDTIME_LEAD_MINUTES = 30;
/** Start watching for a wake-up this long before the usual wake time, for early mornings. */
export const WAKE_WATCH_BEFORE_MINUTES = 180;
/** With no wake-up synced by this long after the usual wake time, the briefing goes out anyway. */
export const WAKE_FALLBACK_AFTER_MINUTES = 120;
/**
 * Steps since a sleep session ended that show the user is up for the day. A watch can close a
 * session at a brief awakening in the night and extend it later, so an ended session alone is not
 * proof; a bathroom trip is a few dozen steps, a morning on your feet is hundreds.
 */
export const WAKE_STEPS = 150;
/** A missed fallback may still go out this long after its time; later than that it is stale. */
export const SEND_WINDOW_MINUTES = 120;
/** The evening in which a bedtime nudge can go out: 5 PM to 4 AM. */
const EVENING_START = 17 * 60;
const EVENING_LENGTH = 11 * 60;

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

const wrap = (mins: number) => ((mins % 1440) + 1440) % 1440;

/**
 * Where `now` sits in a daily window that opens at `start` (minutes after midnight, may be negative
 * or past 1440) and lasts `length` minutes: minutes since it opened and the local date it opened on,
 * or null outside it.
 */
function inWindow(now: Date, timeZone: string | null | undefined, start: number, length: number) {
  const local = localClock(now, timeZone);
  const since = wrap(local.minutes - start);
  if (since >= length) return null;
  const openedOn = since > local.minutes ? shiftIso(local.date, -1) : local.date;
  return { since, openedOn };
}

/** The bedtime from the settings alone (sleep goal before usual wake time), used when there is no sleep data to plan from. */
export const settingsBedtime = (settings: Pick<Settings, "wakeTime" | "sleepGoalMinutes">) => targetBedtime(settings);

/** When the morning briefing goes out at the latest, "HH:MM" local, if no wake-up syncs first. */
export const morningFallbackTime = (settings: Pick<Settings, "wakeTime">) => minutesClock(clockMinutes(settings.wakeTime) + WAKE_FALLBACK_AFTER_MINUTES);

export interface MorningWindow {
  /** The local date of the morning. */
  date: string;
  /** Past the fallback time: send now even without a synced wake-up. */
  fallbackDue: boolean;
}

/**
 * While the morning briefing is on and unsent, from 3 hours before the usual wake time until the
 * fallback's send window closes. The caller sends it once a wake-up is seen, or when `fallbackDue`.
 */
export function morningWindow(settings: Settings, state: ReminderState, now: Date, timeZone?: string | null): MorningWindow | null {
  if (!settings.reminders.morning) return null;
  const wake = clockMinutes(settings.wakeTime);
  const start = wake - WAKE_WATCH_BEFORE_MINUTES;
  const at = inWindow(now, timeZone, start, WAKE_WATCH_BEFORE_MINUTES + WAKE_FALLBACK_AFTER_MINUTES + SEND_WINDOW_MINUTES);
  if (!at) return null;
  // A window opening the evening before (very early wake times) still belongs to the morning after.
  const date = start < 0 ? shiftIso(at.openedOn, 1) : at.openedOn;
  if (state.morning === date) return null;
  return { date, fallbackDue: at.since >= WAKE_WATCH_BEFORE_MINUTES + WAKE_FALLBACK_AFTER_MINUTES };
}

/** While the bedtime nudge is on and unsent this evening (5 PM to 4 AM): the date of the evening. */
export function eveningWindow(settings: Settings, state: ReminderState, now: Date, timeZone?: string | null): { date: string } | null {
  if (!settings.reminders.bedtime) return null;
  const at = inWindow(now, timeZone, EVENING_START, EVENING_LENGTH);
  if (!at || state.bedtime === at.openedOn) return null;
  return { date: at.openedOn };
}

/**
 * Whether a main sleep session that ended at `end` means the user is up: it ended before `now`
 * and they have walked at least `WAKE_STEPS` since. `stepsSince` is null when steps could not be
 * read, and then only the fallback time sends the briefing.
 */
export function awakeAfter(end: Date, stepsSince: number | null, now: Date): boolean {
  return end.getTime() <= now.getTime() && stepsSince !== null && stepsSince >= WAKE_STEPS;
}

/** The nudge time for a bedtime, "HH:MM". */
export const nudgeTime = (bedtime: string) => minutesClock(clockMinutes(bedtime) - WIND_DOWN_MINUTES);

/**
 * Whether the nudge for `bedtime` ("HH:MM") should go out in this run: from `lead` minutes before
 * the nudge time onwards, so an hourly run never delivers it after lights-out.
 */
export function bedtimeNudgeDue(bedtime: string, now: Date, timeZone?: string | null, lead = BEDTIME_LEAD_MINUTES): boolean {
  const at = inWindow(now, timeZone, EVENING_START, EVENING_LENGTH);
  if (!at) return false;
  const offset = wrap(clockMinutes(nudgeTime(bedtime)) - EVENING_START);
  // A nudge time outside the evening (a bedtime before 5:30 PM) goes out as the evening starts.
  const nudgeAt = offset < EVENING_LENGTH ? offset : 0;
  return at.since >= nudgeAt - lead;
}
