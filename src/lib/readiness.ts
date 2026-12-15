import { baselineLabel as labelOf, statsOf } from "./baseline";
import { GOALS } from "./constants";
import { MIN_RANGE_NIGHTS, VITALS } from "./vitals";
import type { DailyMetricSummary, PersonalBaseline, VitalKey, VitalStats } from "./types";
import { formatDuration } from "./utils";

export type ReadinessTheme = "emerald" | "teal" | "amber";

export interface ReadinessFactor {
  /** Points earned out of `max`. */
  score: number;
  max: number;
  status: string;
  description: string;
  valueFormatted: string;
  /** False when nothing was recorded for this contributor; it then counts toward neither the score nor the total. */
  measured: boolean;
}

export interface ReadinessBreakdown {
  /** 0-100. Only meaningful when `sufficient` is true; never show it as measured otherwise. */
  score: number;
  /**
   * True when last night's sleep and a heart reading (HRV or resting HR) were recorded, and there are
   * at least MIN_BASELINE_NIGHTS earlier nights of that heart reading to compare against.
   */
  sufficient: boolean;
  /** Earlier nights with a heart reading, for "Building your baseline (3 of 7 nights)". */
  baselineNights: number;
  /** Window the personal baseline spans, e.g. "30-day". */
  baselineLabel: string;
  tier: { label: string; subtitle: string; theme: ReadinessTheme; guidance: string };
  /**
   * Set when last night was short or poor enough to hold the total down, whatever the other contributors say.
   * `uncapped` is what the contributors added up to before the cap.
   */
  sleepCap: { cap: number; uncapped: number; reason: string } | null;
  factors: {
    autonomic: ReadinessFactor & { hrvMs: number | null; baselineHrvMs: number | null; z: number | null; isPeak: boolean };
    sleep: ReadinessFactor & { sleepScore: number; durationMinutes: number; lastNight: number; weekBalance: number | null };
    cardiac: ReadinessFactor & { restingHr: number | null; baselineRestingHr: number | null; z: number | null };
    body: ReadinessFactor & { respiratoryRate: number | null; skinTempDeviation: number | null };
  };
}

/**
 * How the major wearables score readiness, and what this follows:
 *  - Inputs are overnight recovery signals only: HRV, resting HR, recent sleep, and (Oura, WHOOP) breathing
 *    rate and skin temperature. Same-day steps are not an input: Fitbit dropped activity from its score and
 *    Oura retired its activity contributors.
 *  - Each signal is judged against the person's own normal range (mean and spread over recent weeks), not
 *    fixed bpm or ms bands. "Your range" is mean ± 1 SD, as on the vitals card (lib/vitals.ts).
 *  - Sleep looks at the past week as well as last night (Fitbit; Oura's sleep balance).
 *  - No score until there is a baseline: Fitbit needs 7 nights, Oura about 2 weeks.
 *  - Bands: 85+ primed, 65-84 steady (Fitbit's "High" starts at 65), below 65 recover.
 */
export const FACTOR_MAX = { autonomic: 30, sleep: 35, cardiac: 20, body: 15 } as const;

/** Earlier nights of HRV or resting HR needed before a score is shown (Fitbit: 7). */
export const MIN_BASELINE_NIGHTS = 7;

/** Below this much sleep, last night scores zero for duration. */
const MIN_SLEEP_MINUTES = 180;

/**
 * A short or poor night caps the total. HRV and resting HR can look normal after one bad night,
 * but sleep under 5-6 hours still cuts strength, reaction time and recovery, and a weighted average
 * lets the other contributors hide it. Checked in order; the first match wins.
 */
const SLEEP_CAPS = [
  { maxMinutes: 300, maxScore: 50, cap: 45 }, // under 5h or a very poor night: rest and light movement only
  { maxMinutes: 360, maxScore: 60, cap: 64 }, // under 6h or a poor night: below "Steady", so no hard session
] as const;

const INSUFFICIENT_TIER: ReadinessBreakdown["tier"] = {
  label: "Not enough data",
  subtitle: "Waiting for overnight readings",
  theme: "teal",
  guidance: "Readiness needs last night's sleep and a heart reading (HRV or resting heart rate). Wear your watch overnight and sync in the morning; until then, train by feel.",
};

const clamp = (v: number, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, v));
const round1 = (v: number) => Math.round(v * 10) / 10;

/**
 * Today's value against the person's range: (value - mean) / spread, with the spread never narrower than the
 * vital's floor. Null without a reading or with fewer than MIN_RANGE_NIGHTS nights to build the range from.
 */
function zOf(value: number | null | undefined, stats: VitalStats | null | undefined, key: VitalKey): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || !stats || stats.n < MIN_RANGE_NIGHTS) return null;
  return (value - stats.mean) / Math.max(stats.sd, VITALS[key].minHalfWidth);
}

/** Spread of a vital over the baseline, or over the recent window when the baseline doesn't carry one. */
function statsFor(key: VitalKey, baseline: PersonalBaseline | undefined, prior: DailyMetricSummary[]): VitalStats | null {
  return baseline?.vitals?.[key] ?? statsOf(prior.map((d) => d[key]), key === "skinTemperatureDeviationCelsius");
}

/** HRV: at your mean scores 80; each spread above adds 20 (capped at 100), each spread below takes 20 off. */
const hrvPoints = (z: number) => clamp(80 + 20 * z);
/** Resting HR (lower is better): at your mean scores 85; each spread above takes 20 off, each below adds 10. */
const rhrPoints = (z: number) => clamp(z > 0 ? 85 - 20 * z : 85 - 10 * z);
/** Breathing rate and skin temperature only count against you once they rise past half a spread. */
const risePoints = (z: number) => clamp(100 - 25 * Math.max(0, z - 0.5));

const pct = (z: number) => `${z >= 0 ? "+" : ""}${z.toFixed(1)} SD`;

/**
 * Readiness (0-100) from four contributors, each scored 0-100 and weighted:
 *  1. HRV vs your normal range (30)
 *  2. Sleep: last night (60%) and the past 7 nights against sleep need (40%) (35)
 *  3. Resting HR vs your normal range (20)
 *  4. Body signals: breathing rate and skin temperature vs your normal range (15)
 * Contributors with no reading are left out and the rest are scaled up to 100.
 */
export function calculateReadiness(today: DailyMetricSummary, history: DailyMetricSummary[] = [], baseline?: PersonalBaseline): ReadinessBreakdown {
  const label = baseline ? labelOf(baseline) : "7-day";
  const prior = history.filter((d) => d.date < today.date);
  const hrv = today.heartRateVariability;
  const rhr = today.restingHeartRate;
  const hrvStats = statsFor("heartRateVariability", baseline, prior);
  const rhrStats = statsFor("restingHeartRate", baseline, prior);
  const hrvZ = zOf(hrv, hrvStats, "heartRateVariability");
  const rhrZ = zOf(rhr, rhrStats, "restingHeartRate");

  // 1. HRV. Without HRV, autonomic tone is estimated from resting HR and never scores above 85.
  let autonomic: { pts: number | null; status: string; description: string; isPeak: boolean } = {
    pts: null,
    status: "Not measured",
    description: "No HRV recorded last night.",
    isPeak: false,
  };
  if (hrvZ !== null) {
    const p = hrvPoints(hrvZ);
    const status = hrvZ > 1 ? "Above your range" : hrvZ >= -1 ? "Within your range" : hrvZ >= -2 ? "Below your range" : "Well below your range";
    autonomic = { pts: p, status, description: `HRV ${hrv} ms vs your ${label} normal of ${Math.round(hrvStats!.mean)} ms (${pct(hrvZ)}).`, isPeak: hrvZ >= 1 };
  } else if (rhrZ !== null) {
    autonomic = { pts: Math.min(85, rhrPoints(rhrZ)), status: "Estimated", description: "HRV not captured; estimated from resting heart rate.", isPeak: false };
  }

  // 2. Sleep
  const sleepMins = today.sleepDurationMinutes;
  const sleepMeasured = today.sleepScore > 0 || sleepMins > 0;
  const need = GOALS.sleepMinutes;
  const durationPts = clamp(((sleepMins - MIN_SLEEP_MINUTES) / (need - MIN_SLEEP_MINUTES)) * 100);
  const sleepScore = today.sleepScore || Math.round(durationPts);
  // Duration and quality count equally for last night, so a short night can't hide behind good stages.
  const lastNight = today.sleepScore > 0 && sleepMins > 0 ? (durationPts + today.sleepScore) / 2 : sleepMins > 0 ? durationPts : today.sleepScore;
  const week = [today, ...prior.slice(-6)].filter((d) => d.sleepDurationMinutes > 0);
  // Sleep balance: average sleep over the past week against need. 100% = 100, every 10% short takes 25 off.
  const weekRatio = week.length >= 3 ? week.reduce((s, d) => s + Math.min(d.sleepDurationMinutes, need), 0) / week.length / need : null;
  const weekBalance = weekRatio === null ? null : clamp(100 - (1 - weekRatio) * 250);
  const sleepPctScore = !sleepMeasured ? null : weekBalance === null ? lastNight : lastNight * 0.6 + weekBalance * 0.4;
  const sleepStatus = !sleepMeasured ? "Not recorded" : sleepPctScore! >= 85 ? "Optimal" : sleepPctScore! >= 70 ? "Good" : sleepPctScore! >= 55 ? "Fair" : "Insufficient";

  // 3. Resting HR
  const cardiacStatus = rhrZ === null ? "Not measured" : rhrZ < -1 ? "Below your range" : rhrZ <= 1 ? "Within your range" : rhrZ <= 2 ? "Above your range" : "Well above your range";
  const cardiacPts = rhrZ === null ? null : rhrPoints(rhrZ);

  // 4. Body signals: the worse of breathing rate and skin temperature, as a fever or infection shows in either.
  const rr = today.respiratoryRate && today.respiratoryRate > 0 ? today.respiratoryRate : null;
  const temp = today.skinTemperatureDeviationCelsius ?? null;
  const rrZ = zOf(rr, statsFor("respiratoryRate", baseline, prior), "respiratoryRate");
  const tempZ = zOf(temp, statsFor("skinTemperatureDeviationCelsius", baseline, prior), "skinTemperatureDeviationCelsius");
  const bodyParts = [rrZ, tempZ].filter((z): z is number => z !== null).map(risePoints);
  const bodyPts = bodyParts.length ? Math.min(...bodyParts) : null;
  const bodyStatus = bodyPts === null ? "Not measured" : bodyPts >= 85 ? "Within your range" : bodyPts >= 60 ? "Slightly elevated" : "Elevated";
  const bodyValue = [rr ? `${round1(rr)} br/min` : null, temp !== null ? `${temp > 0 ? "+" : ""}${round1(temp)}°C` : null].filter(Boolean).join(" · ");

  // Points per contributor, and the total scaled over the contributors that were measured.
  const toPts = (p: number | null, max: number) => (p === null ? 0 : Math.round((p / 100) * max));
  const parts = [
    { p: autonomic.pts, max: FACTOR_MAX.autonomic },
    { p: sleepPctScore, max: FACTOR_MAX.sleep },
    { p: cardiacPts, max: FACTOR_MAX.cardiac },
    { p: bodyPts, max: FACTOR_MAX.body },
  ];
  const measuredMax = parts.reduce((s, x) => s + (x.p === null ? 0 : x.max), 0);
  const earned = parts.reduce((s, x) => s + (x.p === null ? 0 : (x.p / 100) * x.max), 0);
  const uncapped = measuredMax ? Math.round((earned / measuredMax) * 100) : 0;

  const capRule = sleepMeasured ? SLEEP_CAPS.find((c) => (sleepMins > 0 && sleepMins < c.maxMinutes) || sleepScore < c.maxScore) : undefined;
  const sleepCap =
    capRule && uncapped > capRule.cap
      ? { cap: capRule.cap, uncapped, reason: sleepMins > 0 ? `You slept ${formatDuration(sleepMins)} (sleep score ${sleepScore}/100)` : `Your sleep score was ${sleepScore}/100` }
      : null;
  const score = sleepCap ? sleepCap.cap : uncapped;

  const baselineNights = Math.max(hrv ? hrvStats?.n ?? 0 : 0, rhr ? rhrStats?.n ?? 0 : 0);
  const sufficient = sleepMeasured && Boolean(hrv || rhr) && baselineNights >= MIN_BASELINE_NIGHTS;
  const shortNight = Boolean(capRule) && score < 65;
  const heartNormal = (hrvZ === null || hrvZ >= -1) && (rhrZ === null || rhrZ <= 1);

  const tier: ReadinessBreakdown["tier"] =
    score >= 85
      ? {
          label: "Primed for Performance",
          subtitle: "High Readiness",
          theme: "emerald",
          guidance: autonomic.isPeak
            ? `Your HRV is above your usual range (${hrv} ms) and your sleep has kept up. Your body has the green light to push harder, tackle a challenging workout, or go for a personal best.`
            : "HRV, resting heart rate and sleep all sit at or better than your usual. A good day for a high-intensity session or personal record attempt.",
        }
      : score >= 65
        ? {
            label: "Steady Recovery",
            subtitle: "Moderate Readiness",
            theme: "teal",
            guidance: "Your recovery is close to your usual. A good day for moderate cardio, routine strength training, or steady work.",
          }
        : shortNight
          ? {
              label: "Rest & Active Recovery",
              subtitle: "Short night",
              theme: "amber",
              guidance:
                (sleepMins > 0 ? `You slept only ${formatDuration(sleepMins)} last night (sleep score ${sleepScore}/100). ` : `Last night's sleep score was only ${sleepScore}/100. `) +
                (heartNormal && (hrvZ !== null || rhrZ !== null) ? "HRV and resting heart rate look close to usual, but one short night still blunts strength, reaction time and recovery. " : "") +
                (score < 50
                  ? "Skip strength training and hard cardio today. Keep to an easy walk, mobility or stretching, a short nap before mid-afternoon if you can, and an early bedtime tonight."
                  : "Keep today easy: an easy walk, light cardio or mobility instead of strength training or intervals, and get to bed early tonight."),
            }
          : {
              label: "Rest & Active Recovery",
              subtitle: "Recharge Needed",
              theme: "amber",
              guidance: "One or more overnight signals are outside your usual range. Prioritize hydration, light walks and mobility, and an earlier bedtime tonight.",
            };

  const insufficientTier: ReadinessBreakdown["tier"] =
    sleepMeasured && (hrv || rhr) && baselineNights < MIN_BASELINE_NIGHTS
      ? {
          label: "Building your baseline",
          subtitle: `${baselineNights} of ${MIN_BASELINE_NIGHTS} nights`,
          theme: "teal",
          guidance: `Readiness compares each night with your own normal, so it needs ${MIN_BASELINE_NIGHTS} nights of data first (${baselineNights} so far). Keep wearing your watch to bed; until then, train by feel.`,
        }
      : INSUFFICIENT_TIER;

  return {
    score,
    sufficient,
    baselineNights,
    baselineLabel: label,
    tier: sufficient ? tier : insufficientTier,
    sleepCap: sufficient ? sleepCap : null,
    factors: {
      autonomic: {
        score: toPts(autonomic.pts, FACTOR_MAX.autonomic),
        max: FACTOR_MAX.autonomic,
        status: autonomic.status,
        description: autonomic.description,
        valueFormatted: hrv ? `${hrv} ms` : autonomic.pts !== null ? "Estimated" : "No data",
        measured: autonomic.pts !== null,
        hrvMs: hrv,
        baselineHrvMs: hrvStats ? Math.round(hrvStats.mean) : null,
        z: hrvZ === null ? null : round1(hrvZ),
        isPeak: autonomic.isPeak,
      },
      sleep: {
        score: toPts(sleepPctScore, FACTOR_MAX.sleep),
        max: FACTOR_MAX.sleep,
        status: sleepStatus,
        description:
          sleepMins > 0
            ? `Logged ${formatDuration(sleepMins)} with a Sleep Score of ${sleepScore}/100${weekRatio !== null ? `; ${Math.round(weekRatio * 100)}% of your ${formatDuration(need)} need over the past ${week.length} nights` : ""}.`
            : "No sleep recorded last night.",
        valueFormatted: sleepMeasured ? `${sleepScore}/100` : "No data",
        measured: sleepMeasured,
        sleepScore,
        durationMinutes: sleepMins,
        lastNight: Math.round(lastNight),
        weekBalance: weekBalance === null ? null : Math.round(weekBalance),
      },
      cardiac: {
        score: toPts(cardiacPts, FACTOR_MAX.cardiac),
        max: FACTOR_MAX.cardiac,
        status: cardiacStatus,
        description: rhrZ === null ? "No resting heart rate recorded, or not enough nights to compare with." : `Resting HR ${rhr} bpm vs your ${label} normal of ${Math.round(rhrStats!.mean)} bpm (${pct(rhrZ)}).`,
        valueFormatted: rhr ? `${rhr} bpm` : "No data",
        measured: cardiacPts !== null,
        restingHr: rhr,
        baselineRestingHr: rhrStats ? Math.round(rhrStats.mean) : null,
        z: rhrZ === null ? null : round1(rhrZ),
      },
      body: {
        score: toPts(bodyPts, FACTOR_MAX.body),
        max: FACTOR_MAX.body,
        status: bodyStatus,
        description: bodyPts === null ? "No breathing rate or skin temperature recorded, or not enough nights to compare with." : `Breathing rate and skin temperature vs your ${label} normal range.`,
        valueFormatted: bodyValue || "No data",
        measured: bodyPts !== null,
        respiratoryRate: rr,
        skinTempDeviation: temp,
      },
    },
  };
}
