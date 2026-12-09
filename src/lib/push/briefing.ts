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
  yesterday?: { steps: number; stepsGoal: number; activeZoneMinutes: number };
  todayWorkout: { title: string; detail: string; why: string; changedFromPlan?: string };
  tonightBedtime?: string;
  /** Several readings moved together, a pattern that often comes with getting run down. */
  illnessPattern?: string[];
  habitsLoggedYesterday?: string[];
  /** What the user has told the coach about themselves (injuries, goals, preferences). */
  aboutUser?: string[];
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
  if (yesterday && yesterday.steps > 0) facts.yesterday = { steps: yesterday.steps, stepsGoal: yesterday.stepsGoal, activeZoneMinutes: yesterday.activeZoneMinutes };
  if (signals?.illness) facts.illnessPattern = signals.illness.markers.map((m) => `${m.metric}: ${m.detail}`);
  if (habitsYesterday.length) facts.habitsLoggedYesterday = habitsYesterday.map((h) => HABITS[h]?.label ?? h);
  if (memories.length) facts.aboutUser = memories.slice(0, 12);
  return facts;
}

export const BRIEFING_SYSTEM_PROMPT = `You write the morning notification of a personal health app, read on a phone lock screen just after the user wakes up.

Reply with JSON only: {"title": "...", "body": "..."}
- title: at most ${TITLE_MAX - 8} characters. The headline numbers, e.g. "Slept 6h 40m · Readiness 71".
- body: at most ${BODY_MAX - 20} characters, 2 short sentences. First, the one or two things in the data that matter most this morning and what they mean (what changed against their own normal, a sleep debt, a logged habit that likely cost recovery, a changed workout). Then one concrete thing to do today.

Rules:
- Use only the facts given, and quote numbers exactly. Never invent a number. If last night's sleep has not synced, say so briefly and work from the rest.
- Prefer what is unusual or actionable over what is normal. Don't list every metric.
- If an illness pattern is present, lead with it gently and suggest an easier day; never call it an infection or a diagnosis.
- Never claim the heart is healthy, never diagnose, never advise on medication.
- Use what you know about the user (aboutUser) when it changes the advice, e.g. an injury.
- Plain text: no markdown, no emoji, no greeting, no exclamation marks.`;

/** Pulls {"title","body"} out of a model reply, tolerating code fences or text around it. */
export function parseBriefing(text: string | null): { title: string; body: string } | null {
  const json = text?.match(/\{[\s\S]*\}/)?.[0];
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as { title?: unknown; body?: unknown };
    const clean = (v: unknown) => (typeof v === "string" ? v.replace(/[*_`#]/g, "").replace(/\s+/g, " ").trim() : "");
    const title = clean(parsed.title);
    const body = clean(parsed.body);
    if (!title || !body) return null;
    return { title: clip(title, TITLE_MAX), body: clip(body, BODY_MAX) };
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
export function fallbackBriefing(facts: MorningFacts): { title: string; body: string } {
  const head = [facts.lastNight && `Slept ${facts.lastNight.asleep}`, facts.readiness && `Readiness ${facts.readiness.score}`].filter(Boolean).join(" · ");
  const parts = [
    facts.readiness?.headline ?? (facts.sleepNotSynced ? "Last night's sleep hasn't synced yet." : null),
    `Today: ${facts.todayWorkout.title}.`,
    facts.tonightBedtime && `In bed by ${facts.tonightBedtime} tonight.`,
  ].filter(Boolean);
  return { title: clip(head || "Good morning", TITLE_MAX), body: clip(parts.join(" "), BODY_MAX) };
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

/** The wind-down nudge for tonight's bedtime: the Today plan's when there is one, otherwise the settings'. */
export function bedtimeMessage(sleep: SleepPlan | null, settings: Pick<Settings, "wakeTime" | "sleepGoalMinutes">): PushMessage {
  const base = { title: "Time to wind down", url: "/", tag: "aht-bedtime" };
  if (!sleep) {
    return { ...base, body: `Lights out by ${clock12(settingsBedtime(settings))} gets you ${humanMinutes(settings.sleepGoalMinutes)} before ${clock12(settings.wakeTime)}.` };
  }
  const debt = sleep.debtMinutes > 0 ? ` You're ${humanMinutes(sleep.debtMinutes)} short over the last 3 nights.` : "";
  return { ...base, body: `In bed by ${sleep.bedtime} for ${humanMinutes(sleep.targetMinutes)} of sleep before your usual ${sleep.wake} wake-up.${debt}` };
}
