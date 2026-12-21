import type { CachedRoutine } from "../coach/routine";
import { GOALS } from "../constants";

export type Units = "metric" | "imperial";
export type ReminderKind = "morning" | "bedtime";

/**
 * Everything a user can personalise. Signed-in users keep it on their account (user_settings);
 * everyone else keeps it in this browser only.
 */
export interface Settings {
  units: Units;
  stepsGoal: number;
  sleepGoalMinutes: number;
  /** Usual wake time, "HH:MM" in the user's own time zone; sets the morning reminder and target bedtime. */
  wakeTime: string;
  /** Keep the coach conversation on this device between visits (expires after CHAT_TTL_DAYS). */
  saveChatHistory: boolean;
  reminders: Record<ReminderKind, boolean>;
}

/**
 * Local date each reminder was last sent, e.g. { morning: "2026-12-09" }, plus the evening's
 * planned bedtime once worked out, so the hourly job doesn't re-read the wearable every run.
 * Also the routine read from the user's coach memories (wake-up times by weekday), cached for the
 * memory list it came from. Stored as JSON, so new keys need no migration.
 */
export type ReminderState = Partial<Record<ReminderKind, string>> & { plannedBedtime?: { date: string; at: string }; routine?: CachedRoutine };

export const STEP_GOAL_RANGE = { min: 1_000, max: 50_000 } as const;
export const SLEEP_GOAL_RANGE = { min: 300, max: 660 } as const;
export const CHAT_TTL_DAYS = 7;

export const DEFAULT_SETTINGS: Settings = {
  units: "metric",
  stepsGoal: GOALS.steps,
  sleepGoalMinutes: GOALS.sleepMinutes,
  wakeTime: "07:00",
  saveChatHistory: true,
  reminders: { morning: false, bedtime: false },
};

const clampInt = (raw: unknown, { min, max }: { min: number; max: number }, fallback: number) => {
  const n = Number(raw);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};

const isClock = (v: unknown): v is string => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

/** Coerces anything (stored JSON, a request body) into valid settings; unknown fields are dropped. */
export function sanitizeSettings(raw: unknown): Settings {
  const p = (raw && typeof raw === "object" ? raw : {}) as Partial<Settings>;
  const r = (p.reminders && typeof p.reminders === "object" ? p.reminders : {}) as Partial<Settings["reminders"]>;
  return {
    units: p.units === "imperial" ? "imperial" : "metric",
    stepsGoal: clampInt(p.stepsGoal, STEP_GOAL_RANGE, DEFAULT_SETTINGS.stepsGoal),
    sleepGoalMinutes: clampInt(p.sleepGoalMinutes, SLEEP_GOAL_RANGE, DEFAULT_SETTINGS.sleepGoalMinutes),
    wakeTime: isClock(p.wakeTime) ? p.wakeTime : DEFAULT_SETTINGS.wakeTime,
    saveChatHistory: p.saveChatHistory !== false,
    reminders: { morning: r.morning === true, bedtime: r.bedtime === true },
  };
}

/** Minutes after midnight for "HH:MM". */
export const clockMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const minutesClock = (mins: number) => {
  const m = ((Math.round(mins) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

/** Lights-out time that gives the sleep goal before the usual wake time. */
export const targetBedtime = (s: Pick<Settings, "wakeTime" | "sleepGoalMinutes">) => minutesClock(clockMinutes(s.wakeTime) - s.sleepGoalMinutes);
