import { dailyLoad, effortScore } from "./effort";
import type { DailyMetricSummary } from "./types";
import { lastDays, meanOf, shiftIso } from "./utils";

/**
 * Weekly recap: the last seven complete days against the seven before them.
 *
 * Today is left out because its activity is still counting up. Each figure is
 * compared only when both weeks have enough recorded days, so one synced day
 * never reads as a 70% drop.
 */

/** Fewer recorded days than this in either week and a figure is shown without a change. */
const MIN_DAYS_TO_COMPARE = 4;
/** The WHO's weekly activity guideline, in Active Zone Minutes (cardio and peak count twice). */
export const WEEKLY_ACTIVE_MINUTES_TARGET = 150;

export interface RecapDay {
  date: string;
  effort: number;
  steps: number;
  hitStepGoal: boolean;
  hasData: boolean;
}

export interface RecapFigure {
  value: number | null;
  /** Same figure for the week before, when both weeks have enough data. */
  previous: number | null;
  /** value - previous, or null without a fair comparison. */
  change: number | null;
}

export interface WeeklyRecap {
  /** First and last date of the week (inclusive). */
  from: string;
  to: string;
  days: RecapDay[];
  steps: RecapFigure;
  sleepMinutes: RecapFigure;
  restingHeartRate: RecapFigure;
  activeMinutes: RecapFigure;
  stepGoalDays: number;
  recordedDays: number;
  /** Day with the most steps, if any were recorded. */
  bestDay: { date: string; steps: number } | null;
  /** One sentence on what changed most, written from the figures. */
  headline: string;
}

const hasActivity = (d: DailyMetricSummary) => d.steps > 0 || d.activeZoneMinutes > 0;

function figure(week: DailyMetricSummary[], before: DailyMetricSummary[], pick: (d: DailyMetricSummary) => number | null | undefined, total = false): RecapFigure {
  const sum = (days: DailyMetricSummary[]) => {
    const values = days.map(pick).filter((v): v is number => typeof v === "number" && v > 0);
    if (!values.length) return { value: null, count: 0 };
    return { value: total ? values.reduce((a, b) => a + b, 0) : meanOf(values, (v) => v), count: values.length };
  };
  const now = sum(week);
  const prev = sum(before);
  const comparable = now.count >= MIN_DAYS_TO_COMPARE && prev.count >= MIN_DAYS_TO_COMPARE;
  return {
    value: now.value,
    previous: comparable ? prev.value : null,
    change: comparable && now.value !== null && prev.value !== null ? now.value - prev.value : null,
  };
}

const pctChange = (f: RecapFigure) => (f.change !== null && f.previous ? Math.round((f.change / f.previous) * 100) : null);

function headlineFor(r: Omit<WeeklyRecap, "headline">): string {
  if (r.recordedDays < 3) return "Wear your watch for a few more days and your weekly recap fills in here.";
  const candidates: { weight: number; text: string }[] = [];
  const steps = pctChange(r.steps);
  if (steps !== null && Math.abs(steps) >= 10)
    candidates.push({ weight: Math.abs(steps), text: steps > 0 ? `You moved ${steps}% more than the week before.` : `You moved ${-steps}% less than the week before.` });
  if (r.sleepMinutes.change !== null && Math.abs(r.sleepMinutes.change) >= 15) {
    const m = Math.abs(r.sleepMinutes.change);
    candidates.push({ weight: m * 0.8, text: r.sleepMinutes.change > 0 ? `You slept ${m} min more a night than the week before.` : `You slept ${m} min less a night than the week before.` });
  }
  if (r.restingHeartRate.change !== null && Math.abs(r.restingHeartRate.change) >= 2) {
    const b = Math.abs(r.restingHeartRate.change);
    candidates.push({ weight: b * 8, text: r.restingHeartRate.change < 0 ? `Your resting heart rate eased ${b} bpm, a sign of good recovery.` : `Your resting heart rate rose ${b} bpm; worth an easier day or an earlier night.` });
  }
  const best = candidates.sort((a, b) => b.weight - a.weight)[0];
  if (best) return best.text;
  const active = r.activeMinutes.value ?? 0;
  if (active >= WEEKLY_ACTIVE_MINUTES_TARGET) return `${active} active minutes: you cleared the 150-minute weekly guideline.`;
  return r.stepGoalDays >= 5 ? `You hit your step goal on ${r.stepGoalDays} of 7 days. A steady week.` : "A steady week, close to your usual.";
}

/**
 * Builds the recap for the week that ended yesterday. `history` may hold any
 * number of days in any order; days missing from it count as not recorded.
 */
export function buildWeeklyRecap(history: DailyMetricSummary[], todayIso: string): WeeklyRecap {
  const byDate = new Map(history.map((d) => [d.date, d]));
  const to = shiftIso(todayIso, -1);
  const weekDates = lastDays(to, 7);
  const beforeDates = lastDays(shiftIso(to, -7), 7);
  const pick = (dates: string[]) => dates.map((d) => byDate.get(d)).filter((d): d is DailyMetricSummary => Boolean(d));
  const week = pick(weekDates);
  const before = pick(beforeDates);

  const days: RecapDay[] = weekDates.map((date) => {
    const d = byDate.get(date);
    const steps = d?.steps ?? 0;
    return {
      date,
      steps,
      effort: d ? effortScore(dailyLoad(d)) : 0,
      hitStepGoal: Boolean(d && d.stepsGoal > 0 && steps >= d.stepsGoal),
      hasData: Boolean(d && hasActivity(d)),
    };
  });
  const active = week.filter(hasActivity);
  const bestSource = active.reduce<DailyMetricSummary | null>((best, d) => (!best || d.steps > best.steps ? d : best), null);

  const recap = {
    from: weekDates[0],
    to,
    days,
    steps: figure(week, before, (d) => d.steps),
    sleepMinutes: figure(week, before, (d) => d.sleepDurationMinutes),
    restingHeartRate: figure(week, before, (d) => d.restingHeartRate),
    activeMinutes: figure(week, before, (d) => d.activeZoneMinutes, true),
    stepGoalDays: days.filter((d) => d.hitStepGoal).length,
    recordedDays: active.length,
    bestDay: bestSource && bestSource.steps > 0 ? { date: bestSource.date, steps: bestSource.steps } : null,
  };
  return { ...recap, headline: headlineFor(recap) };
}
