import type { DayPlan, SleepPlan } from "../coach/dayPlan";
import { humanMinutes } from "../coach/dayPlan";
import { HABITS, type HabitKey } from "../journal/habits";
import { completeText } from "../llm/complete";
import { settingsBedtime } from "./schedule";
import type { Settings } from "../settings/types";
import type { HealthMetricsPayload } from "../types";
import { shiftIso } from "../utils";
import { formatVital, vitalReadings } from "../vitals";
import { clock12, type PushMessage } from "./messages";

/** Lock screens cut a notification off after about this much text. */
export const TITLE_MAX = 48;
export const BODY_MAX = 200;
/** The in-app version a tapped notification opens to has room for the reasoning. */
export const DETAIL_MAX = 360;

/**
 * Everything the morning briefing may talk about, already worked out and worded, so the model
 * only chooses what matters and never does arithmetic. Absent fields were not measured.
 */
export interface MorningFacts {
  date: string;
  weekday: string;
  lastNight?: {
    asleep: string;
    sleepScore?: number;
    efficiencyPercent?: number;
    stagesMinutes?: Record<string, number>;
    fellAsleep?: string;
    wokeUp?: string;
    usualAsleep?: string;
  };
  /** True when last night's sleep hasn't synced; any sleep numbers are then missing. */
  sleepNotSynced?: boolean;
  readiness?: { score: number; dayType: DayPlan["mode"]; headline: string };
  vitals: { vital: string; lastNight: string; normalRange?: string; status: string; worthWatching: boolean }[];
  sleepDebtLast3Nights?: string;
  /** The days before today, newest first; each one's sleep is the night that ended that morning. */
  previousDays?: RecentDay[];
  averageAsleepPreviousNights?: string;
  yesterday?: { steps: number; stepsGoal: number; activeZoneMinutes: number };
  todayWorkout: { title: string; detail: string; why: string; changedFromPlan?: string };
  tonightBedtime?: string;
  /** Several readings moved together, a pattern that often comes with getting run down. */
  illnessPattern?: string[];
  habitsLoggedYesterday?: string[];
  /** What the user has told the coach about themselves (injuries, goals, preferences). */
  aboutUser?: string[];
}

/** One earlier day as the reminders describe it: the night that ended that morning, and the day's activity. */
export interface RecentDay {
  date: string;
  weekday: string;
  asleep?: string;
  sleepScore?: number;
  steps?: number;
  activeZoneMinutes?: number;
  restingHeartRate?: number;
}

/** The days before `date` (newest first), and the average sleep over the nights that synced. */
export function recentDays(history: HealthMetricsPayload["history7Days"], date: string): { days: RecentDay[]; averageAsleep?: string } {
  const earlier = history.filter((d) => d.date < date).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
  const days = earlier.map((d) => ({
    date: d.date,
    weekday: new Date(`${d.date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }),
    ...(d.sleepDurationMinutes > 0 && { asleep: humanMinutes(d.sleepDurationMinutes) }),
    ...(d.sleepScore > 0 && { sleepScore: d.sleepScore }),
    ...(d.steps > 0 && { steps: d.steps }),
    ...(d.activeZoneMinutes > 0 && { activeZoneMinutes: d.activeZoneMinutes }),
    ...(d.restingHeartRate && { restingHeartRate: d.restingHeartRate }),
  }));
  const nights = earlier.map((d) => d.sleepDurationMinutes).filter((m) => m > 0);
  return { days, ...(nights.length >= 2 && { averageAsleep: humanMinutes(Math.round(nights.reduce((a, b) => a + b, 0) / nights.length)) }) };
}

export interface MorningInput {
  date: string;
  payload: HealthMetricsPayload;
  plan: DayPlan;
  /** When the wake-up was seen in synced sleep data; null when the briefing went out without one. */
  wokeAt: Date | null;
  habitsYesterday?: HabitKey[];
  memories?: string[];
}

export function morningFacts({ date, payload, plan, wokeAt, habitsYesterday = [], memories = [] }: MorningInput): MorningFacts {
  const { today, history7Days, baseline, signals } = payload;
  // Without a synced wake-up, the "today" sleep may be an earlier night carried over.
  const sleepIsLastNight = today.sleepDurationMinutes > 0 && (wokeAt !== null || !payload.freshness.fallbackDate);
  const weekday = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  const yesterday = history7Days.find((d) => d.date === shiftIso(date, -1));

  const facts: MorningFacts = {
    date,
    weekday,
    vitals: sleepIsLastNight
      ? vitalReadings(today, history7Days, baseline)
          .filter((r) => r.value !== null)
          .map((r) => ({
            vital: r.info.label,
            lastNight: `${formatVital(r.value!, r.info)} ${r.info.unit}`,
            ...(r.range && { normalRange: `${formatVital(r.range.low, r.info)}–${formatVital(r.range.high, r.info)} ${r.info.unit}` }),
            status: r.status === "learning" ? "still learning their normal" : `${r.status} their normal range`,
            worthWatching: r.flagged,
          }))
      : [],
    todayWorkout: {
      title: plan.workout.title,
      detail: plan.workout.detail,
      why: plan.workout.reason,
      ...(plan.workout.original && { changedFromPlan: plan.workout.original.title }),
    },
  };
  if (sleepIsLastNight) {
    const stages = Object.fromEntries(today.sleepStages.filter((s) => s.durationMinutes > 0).map((s) => [s.stage, s.durationMinutes]));
    facts.lastNight = {
      asleep: humanMinutes(today.sleepDurationMinutes),
      ...(today.sleepScore > 0 && { sleepScore: today.sleepScore }),
      ...(today.sleepEfficiency && { efficiencyPercent: today.sleepEfficiency }),
      ...(Object.keys(stages).length && { stagesMinutes: stages }),
      ...(today.sleepStartTime && { fellAsleep: today.sleepStartTime }),
      ...(today.sleepEndTime && { wokeUp: today.sleepEndTime }),
      ...(baseline.sleepMinutes && { usualAsleep: humanMinutes(baseline.sleepMinutes) }),
    };
  } else {
    facts.sleepNotSynced = true;
  }
  if (plan.readinessScore !== null) facts.readiness = { score: plan.readinessScore, dayType: plan.mode, headline: plan.headline };
  if (plan.sleep) {
    if (plan.sleep.debtMinutes > 0) facts.sleepDebtLast3Nights = humanMinutes(plan.sleep.debtMinutes);
    facts.tonightBedtime = plan.sleep.bedtime;
  }
  const recent = recentDays(history7Days, date);
  if (recent.days.length) facts.previousDays = recent.days;
  if (recent.averageAsleep) facts.averageAsleepPreviousNights = recent.averageAsleep;
  if (yesterday && yesterday.steps > 0) facts.yesterday = { steps: yesterday.steps, stepsGoal: yesterday.stepsGoal, activeZoneMinutes: yesterday.activeZoneMinutes };
  if (signals?.illness) facts.illnessPattern = signals.illness.markers.map((m) => `${m.metric}: ${m.detail}`);
  if (habitsYesterday.length) facts.habitsLoggedYesterday = habitsYesterday.map((h) => HABITS[h]?.label ?? h);
  if (memories.length) facts.aboutUser = memories.slice(0, 12);
  return facts;
}

export const BRIEFING_SYSTEM_PROMPT = `You write the morning notification of a personal health app, read on a phone lock screen just after the user wakes up.

Reply with JSON only: {"title": "...", "body": "...", "detail": "..."}
- title: at most ${TITLE_MAX - 8} characters. The headline numbers, e.g. "Slept 6h 40m · Readiness 71".
- body: at most ${BODY_MAX - 20} characters, 2 short sentences. First, the one or two things in the data that matter most this morning and what they mean (what changed against their own normal, a sleep debt, a logged habit that likely cost recovery, a changed workout). Then one concrete thing to do today.
- detail: at most ${DETAIL_MAX - 60} characters, shown in the app when the notification is tapped. At most 3 short lines separated by "\n", each one fact and what it means: sleep against their usual and any sleep debt, readiness or a vital worth watching, today's workout and tonight's bedtime. Skip what has no facts.

Rules:
- Use only the facts given, and quote numbers exactly. Never invent a number. If last night's sleep has not synced, say so briefly and work from the rest.
- Prefer what is unusual or actionable over what is normal. Don't list every metric.
- Weigh last night against the previous days: a sleep debt building over several nights, a run of short nights, a streak of hard or idle days. Mention the sleep debt when there is one.
- If an illness pattern is present, lead with it gently and suggest an easier day; never call it an infection or a diagnosis.
- Never claim the heart is healthy, never diagnose, never advise on medication.
- Use what you know about the user (aboutUser) when it changes the advice, e.g. an injury.
- Keep it short: fewer, sharper words beat more information.
- Advice must be well established in sleep and exercise science, never fads or supplements. Good examples: a consistent wake time, morning daylight, easy aerobic work when recovery is low, no caffeine in the 8 hours before bed, alcohol fragments sleep, dim lights and screens in the last hour, a cool dark room, recovering a sleep debt over several nights rather than one long lie-in.
- Plain text: no markdown, no emoji, no greeting, no exclamation marks.`;

/** Pulls {"title","body","detail"} out of a model reply, tolerating code fences or text around it. */
export function parseBriefing(text: string | null): { title: string; body: string; detail?: string } | null {
  const json = text?.match(/\{[\s\S]*\}/)?.[0];
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as { title?: unknown; body?: unknown; detail?: unknown };
    const strip = (v: unknown) => (typeof v === "string" ? v.replace(/[*_`#]/g, "") : "");
    const clean = (v: unknown) => strip(v).replace(/\s+/g, " ").trim();
    const title = clean(parsed.title);
    const body = clean(parsed.body);
    if (!title || !body) return null;
    // The detail keeps its line breaks; bullets the model adds anyway are dropped.
    const detail = strip(parsed.detail)
      .split("\n")
      .map((line) => line.replace(/^\s*[-•]\s*/, "").replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join("\n");
    return { title: clip(title, TITLE_MAX), body: clip(body, BODY_MAX), ...(detail && { detail: clip(detail, DETAIL_MAX) }) };
  } catch {
    return null;
  }
}

/** Cuts at a word boundary with an ellipsis when over `max` characters. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, "")}…`;
}

/** The briefing without a model: the plan's own words. */
export function fallbackBriefing(facts: MorningFacts): { title: string; body: string; detail?: string } {
  const head = [facts.lastNight && `Slept ${facts.lastNight.asleep}`, facts.readiness && `Readiness ${facts.readiness.score}`].filter(Boolean).join(" · ");
  const parts = [
    facts.readiness?.headline ?? (facts.sleepNotSynced ? "Last night's sleep hasn't synced yet." : null),
    `Today: ${facts.todayWorkout.title}.`,
    facts.tonightBedtime && `In bed by ${facts.tonightBedtime} tonight.`,
  ].filter(Boolean);
  const detail = [
    facts.lastNight && `Slept ${facts.lastNight.asleep}${facts.lastNight.usualAsleep ? ` (usually ${facts.lastNight.usualAsleep})` : ""}${facts.sleepDebtLast3Nights ? `, ${facts.sleepDebtLast3Nights} short over 3 nights` : ""}.`,
    `Today: ${facts.todayWorkout.title}. ${facts.todayWorkout.why}`.trim(),
    facts.tonightBedtime && `In bed by ${facts.tonightBedtime} tonight.`,
  ].filter(Boolean);
  return { title: clip(head || "Good morning", TITLE_MAX), body: clip(parts.join(" "), BODY_MAX), detail: clip(detail.join("\n"), DETAIL_MAX) };
}

const MORNING = { url: "/", tag: "aht-morning" } as const;

/** The morning notification: written by the app's model from the facts, or the plan's own words if that fails. */
export async function writeMorningBriefing(facts: MorningFacts, complete = completeText): Promise<PushMessage & { byModel: boolean }> {
  try {
    const written = parseBriefing(await complete(BRIEFING_SYSTEM_PROMPT, JSON.stringify(facts)));
    if (written) return { ...written, ...MORNING, byModel: true };
  } catch (err) {
    console.warn("Morning briefing model call failed, using the plan's wording:", (err as Error)?.message);
  }
  return { ...fallbackBriefing(facts), ...MORNING, byModel: false };
}

/** The briefing for a user whose wearable can't be read (no stored sign-in): yesterday's steps only. */
export function basicMorningMessage(yesterday?: { steps: number } | null): PushMessage {
  const steps = yesterday && yesterday.steps > 0 ? `Yesterday: ${yesterday.steps.toLocaleString("en-US")} steps. ` : "";
  return { title: "Good morning", body: `${steps}Your plan for today is ready.`, ...MORNING };
}

/**
 * Everything the bedtime reminder may talk about, worked out and worded the same way as the
 * morning's facts. Absent fields were not measured.
 */
export interface EveningFacts {
  date: string;
  weekday: string;
  /**
   * When to be in bed, e.g. "10:40 PM", and the sleep that gets them before tomorrow's wake-up:
   * the usual one, or the one the user told the coach for tomorrow's weekday.
   */
  tonight: { bedtime: string; sleepTarget: string; wakeUp: string; wakeUpSource: "usual" | "user told the coach"; why?: string };
  sleepDebtLast3Nights?: string;
  lastNight?: { asleep: string; usualAsleep?: string };
  /** The days before today, newest first; each one's sleep is the night that ended that morning. */
  previousDays?: RecentDay[];
  averageAsleepPreviousNights?: string;
  readinessThisMorning?: { score: number; dayType: DayPlan["mode"] };
  today?: { steps: number; stepsGoal: number; activeZoneMinutes: number; effort: string };
  todayWorkout: { title: string; status: "done" | "skipped" | "not done" };
  workoutsRecorded?: string[];
  /** Habits the user logged today that tend to affect tonight's sleep. */
  habitsLoggedToday?: string[];
  illnessPattern?: string[];
  aboutUser?: string[];
}

export interface EveningInput {
  date: string;
  payload: HealthMetricsPayload;
  plan: DayPlan;
  habitsToday?: HabitKey[];
  memories?: string[];
}

export function eveningFacts({ date, payload, plan, habitsToday = [], memories = [] }: EveningInput): EveningFacts | null {
  const sleep = plan.sleep;
  if (!sleep) return null;
  const { today, baseline, signals, todayWorkouts } = payload;
  const facts: EveningFacts = {
    date,
    weekday: new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" }),
    tonight: { bedtime: sleep.bedtime, sleepTarget: humanMinutes(sleep.targetMinutes), wakeUp: sleep.wake, wakeUpSource: sleep.wakeFromCoachMemory ? "user told the coach" : "usual", ...(sleep.reason && { why: sleep.reason }) },
    todayWorkout: { title: plan.workout.title, status: plan.workout.done ? "done" : plan.workout.skipped ? "skipped" : "not done" },
  };
  if (sleep.debtMinutes > 0) facts.sleepDebtLast3Nights = humanMinutes(sleep.debtMinutes);
  if (today.sleepDurationMinutes > 0 && !payload.freshness.fallbackDate) {
    facts.lastNight = { asleep: humanMinutes(today.sleepDurationMinutes), ...(baseline.sleepMinutes && { usualAsleep: humanMinutes(baseline.sleepMinutes) }) };
  }
  const recent = recentDays(payload.history7Days, date);
  if (recent.days.length) facts.previousDays = recent.days;
  if (recent.averageAsleep) facts.averageAsleepPreviousNights = recent.averageAsleep;
  if (plan.readinessScore !== null) facts.readinessThisMorning = { score: plan.readinessScore, dayType: plan.mode };
  if (today.steps > 0 || today.activeZoneMinutes > 0) {
    facts.today = { steps: today.steps, stepsGoal: today.stepsGoal, activeZoneMinutes: today.activeZoneMinutes, effort: `${plan.effort.score}, ${plan.effort.status.replace("_", " ")} today's target` };
  }
  if (todayWorkouts?.length) facts.workoutsRecorded = todayWorkouts.map((w) => `${w.activityType}, ${w.durationMinutes} min, ended ${w.endTime}`);
  if (habitsToday.length) facts.habitsLoggedToday = habitsToday.map((h) => HABITS[h]?.label ?? h);
  if (signals?.illness) facts.illnessPattern = signals.illness.markers.map((m) => `${m.metric}: ${m.detail}`);
  if (memories.length) facts.aboutUser = memories.slice(0, 12);
  return facts;
}

export const EVENING_SYSTEM_PROMPT = `You write the bedtime notification of a personal health app, read on a phone lock screen about 30 minutes before the user should be in bed.

Reply with JSON only: {"title": "...", "body": "...", "detail": "..."}
- title: at most ${TITLE_MAX - 8} characters. When to be in bed, e.g. "In bed by 10:40 PM".
- body: at most ${BODY_MAX - 20} characters, 2 short sentences. Why tonight's sleep matters given today (a sleep debt, a hard workout to recover from, a low readiness morning, tomorrow's wake-up), then one concrete wind-down step for the next 30 minutes.
- detail: at most ${DETAIL_MAX - 60} characters, shown in the app when the notification is tapped. At most 3 short lines separated by "\n": tonight's target (bedtime, sleep, wake-up) and any sleep debt, how today went if it matters for tonight, and one wind-down tip that fits. Skip what has no facts.

Rules:
- Use only the facts given, and quote numbers and times exactly. Never invent a number.
- Prefer what is unusual or actionable over what is normal. Don't list every metric.
- Weigh today against the previous days: a sleep debt building over several nights, a run of short nights, several hard days in a row. Mention the sleep debt when there is one.
- If an illness pattern is present, suggest extra rest gently; never call it an infection or a diagnosis.
- If today's workout was not done, don't suggest doing it now; it is too close to bed.
- Never diagnose, never advise on medication or sleep aids.
- Use what you know about the user (aboutUser) when it changes the advice.
- The bedtime and wake-up in tonight already follow any wake-up time the user told the coach for tomorrow; quote them as given. When wakeUpSource is "user told the coach", mention the early or late start.
- Keep it short: fewer, sharper words beat more information.
- Advice must be well established in sleep and exercise science, never fads or supplements. Good examples: a consistent wake time, morning daylight, easy aerobic work when recovery is low, no caffeine in the 8 hours before bed, alcohol fragments sleep, dim lights and screens in the last hour, a cool dark room, recovering a sleep debt over several nights rather than one long lie-in.
- Plain text: no markdown, no emoji, no greeting, no exclamation marks.`;

const BEDTIME = { url: "/", tag: "aht-bedtime" } as const;

/** The bedtime notification: written by the app's model from the facts, or the plan's own words if that fails. */
export async function writeEveningReminder(facts: EveningFacts, settings: Pick<Settings, "wakeTime" | "sleepGoalMinutes">, sleep: SleepPlan, complete = completeText): Promise<PushMessage & { byModel: boolean }> {
  try {
    const written = parseBriefing(await complete(EVENING_SYSTEM_PROMPT, JSON.stringify(facts)));
    if (written) return { ...written, ...BEDTIME, byModel: true };
  } catch (err) {
    console.warn("Bedtime reminder model call failed, using the plan's wording:", (err as Error)?.message);
  }
  return { ...bedtimeMessage(sleep, settings), byModel: false };
}

/** The wind-down nudge for tonight's bedtime: the Today plan's when there is one, otherwise the settings'. */
export function bedtimeMessage(sleep: SleepPlan | null, settings: Pick<Settings, "wakeTime" | "sleepGoalMinutes">): PushMessage {
  const base = { title: "Time to wind down", ...BEDTIME };
  if (!sleep) {
    return { ...base, body: `Lights out by ${clock12(settingsBedtime(settings))} gets you ${humanMinutes(settings.sleepGoalMinutes)} before ${clock12(settings.wakeTime)}.` };
  }
  const debt = sleep.debtMinutes > 0 ? ` You're ${humanMinutes(sleep.debtMinutes)} short over the last 3 nights.` : "";
  const wake = sleep.wakeFromCoachMemory ? `your ${sleep.wake} wake-up tomorrow` : `your usual ${sleep.wake} wake-up`;
  return { ...base, body: `In bed by ${sleep.bedtime} for ${humanMinutes(sleep.targetMinutes)} of sleep before ${wake}.${debt}` };
}
