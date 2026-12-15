import { GOALS } from "./constants";
import { baselineLabel as labelOf } from "./baseline";
import type { DailyMetricSummary, PersonalBaseline } from "./types";
import { formatDuration, meanOf, restorativeMinutes } from "./utils";

export type ReadinessTheme = "emerald" | "teal" | "amber";

export interface ReadinessFactor {
  score: number;
  max: number;
  status: string;
  description: string;
  valueFormatted: string;
  /** False when nothing was recorded for this pillar and its score is a cautious placeholder. */
  measured: boolean;
}

export interface ReadinessBreakdown {
  /** 0-100. Only meaningful when `sufficient` is true; never show it as measured otherwise. */
  score: number;
  /**
   * True when last night's sleep and at least one heart reading (HRV or resting HR) were recorded.
   * Without them the total would mostly be placeholders, so the UI says "not enough data" instead.
   */
  sufficient: boolean;
  /** Window the personal baseline spans, e.g. "30-day". */
  baselineLabel: string;
  tier: { label: string; subtitle: string; theme: ReadinessTheme; guidance: string };
  /**
   * Set when last night was short or poor enough to hold the total down, whatever HRV and resting HR say.
   * `uncapped` is what the four pillars added up to before the cap.
   */
  sleepCap: { cap: number; uncapped: number; reason: string } | null;
  factors: {
    autonomic: ReadinessFactor & { hrvMs: number | null; baselineHrvMs: number; ratio: number; isPeak: boolean };
    sleep: ReadinessFactor & { sleepScore: number; durationMinutes: number };
    cardiac: ReadinessFactor & { restingHr: number | null; baselineRestingHr: number; diffBpm: number };
    vitality: ReadinessFactor & { steps: number; strainLevel: "Low" | "Moderate" | "High" };
  };
}

export const FACTOR_MAX = { autonomic: 40, sleep: 35, cardiac: 15, vitality: 10 } as const;

/** Population adult reference RMSSD used until a personal baseline exists. */
const REFERENCE_HRV_MS = 26;
const REFERENCE_RESTING_HR = 70;

/** Autonomic tone bands: HRV / personal-baseline ratio thresholds (Plews & Buchheit, 2014). */
const HRV_BANDS: { min: number; score: number; status: string; describe: (hrv: number, ratio: number, label: string) => string }[] = [
  { min: 1.15, score: 40, status: "Peak Recovery", describe: (h, r, l) => `HRV is ${h} ms (+${pctDelta(r)}% above ${l} baseline), signaling parasympathetic supercompensation.` },
  { min: 1.05, score: 36, status: "Optimal", describe: (h, r, l) => `HRV is ${h} ms (+${pctDelta(r)}% above ${l} baseline), reflecting optimal vagal modulation.` },
  { min: 0.95, score: 31, status: "Balanced", describe: (h, _r, l) => `HRV of ${h} ms matches your ${l} physiological baseline.` },
  { min: 0.85, score: 24, status: "Mild Suppression", describe: (h, r, l) => `HRV is ${h} ms (${pctDelta(r)}% below ${l} baseline), showing mild autonomic fatigue.` },
  { min: 0.7, score: 18, status: "Suppressed", describe: (h, r, l) => `HRV is ${h} ms (${pctDelta(r)}% below ${l} baseline), reflecting delayed autonomic recovery.` },
  { min: 0, score: 10, status: "Elevated Strain", describe: (h) => `HRV is ${h} ms, indicating heavy sympathetic stress.` },
];

const INSUFFICIENT_TIER: ReadinessBreakdown["tier"] = {
  label: "Not enough data",
  subtitle: "Waiting for overnight readings",
  theme: "teal",
  guidance: "Readiness needs last night's sleep and a heart reading (HRV or resting heart rate). Wear your watch overnight and sync in the morning; until then, train by feel.",
};

const pctDelta = (ratio: number) => Math.round(Math.abs(ratio - 1) * 100);

/** Below this much sleep, a high Deep + REM share cannot stand in for duration. */
const MIN_RESTORATIVE_NIGHT_MINUTES = 420;

/**
 * A short or poor night caps the total. HRV and resting HR can look normal after one bad night,
 * but sleep under 5-6 hours still cuts strength, reaction time and recovery, so the pillars alone
 * would call it a normal training day. Checked in order; the first match wins.
 */
const SLEEP_CAPS = [
  { maxMinutes: 300, maxScore: 50, cap: 45 }, // under 5h or a very poor night: rest and light movement only
  { maxMinutes: 360, maxScore: 60, cap: 64 }, // under 6h or a poor night: below "Steady", so no hard session
] as const;

/**
 * Four-pillar readiness score (0-100):
 *  1. Autonomic tone / HRV vs personal baseline (40 pts)
 *  2. Sleep restoration: sleep score and Deep + REM share (35 pts)
 *  3. Cardiac rest: resting HR vs personal baseline (15 pts)
 *  4. Vitality & acute strain from today's movement (10 pts)
 */
export function calculateReadiness(today: DailyMetricSummary, history: DailyMetricSummary[] = [], baseline?: PersonalBaseline): ReadinessBreakdown {
  const label = baseline ? labelOf(baseline) : "7-day";
  const hrv = today.heartRateVariability;
  const rhr = today.restingHeartRate;
  const baselineHrvMs = baseline?.heartRateVariability ?? meanOf(history, (d) => d.heartRateVariability) ?? REFERENCE_HRV_MS;
  const baselineRestingHr = baseline?.restingHeartRate ?? meanOf(history, (d) => d.restingHeartRate) ?? rhr ?? REFERENCE_RESTING_HR;
  const hrDiff = rhr ? baselineRestingHr - rhr : 0;

  // 1. Autonomic
  // Without HRV the pillar is estimated from resting HR, so it never scores above a measured "Optimal" reading.
  // With neither, it gets a cautious placeholder (60% of the pillar) and is marked as not measured.
  let autonomic = { score: 24, status: "Not measured", description: "No HRV or resting heart rate recorded, so autonomic tone is unknown.", ratio: 1, isPeak: false, measured: false };
  if (hrv && baselineHrvMs > 0) {
    const ratio = Number((hrv / baselineHrvMs).toFixed(2));
    const band = HRV_BANDS.find((b) => ratio >= b.min)!;
    autonomic = { score: band.score, status: band.status, description: band.describe(hrv, ratio, label), ratio, isPeak: band.score === 40, measured: true };
  } else if (rhr) {
    autonomic = { ...autonomic, score: hrDiff >= 3 ? 34 : hrDiff >= 0 ? 31 : 24, status: "Estimated", description: "HRV not captured; autonomic tone estimated from resting cardiac recovery.", measured: true };
  }

  // 2. Sleep
  const sleepMins = today.sleepDurationMinutes;
  const sleepMeasured = today.sleepScore > 0 || sleepMins > 0;
  // No sleep recorded: a cautious placeholder (60% of the pillar), never an assumed good night.
  const sleepScore = today.sleepScore || (sleepMins ? Math.min(100, Math.round((sleepMins / GOALS.sleepMinutes) * 85)) : 0);
  const restorativeShare = sleepMins > 0 ? restorativeMinutes(today.sleepStages) / sleepMins : 0;
  const basePts = Math.round((sleepScore / 100) * FACTOR_MAX.sleep);
  const restorativeNight = restorativeShare >= 0.35 && sleepMins >= MIN_RESTORATIVE_NIGHT_MINUTES;
  const sleepPts = !sleepMeasured ? Math.round(FACTOR_MAX.sleep * 0.6) : sleepScore >= 90 ? 35 : sleepScore >= 85 || restorativeNight ? Math.max(34, basePts) : basePts;
  const sleepStatus = !sleepMeasured ? "Not recorded" : sleepScore >= 85 ? "Optimal" : sleepScore >= 75 ? "Good" : sleepScore >= 60 ? "Moderate" : "Insufficient";

  // 3. Cardiac
  let cardiac = { score: 9, status: "Not measured", description: "No resting heart rate recorded today." };
  if (rhr) {
    cardiac =
      hrDiff >= 2
        ? { score: 15, status: "Superior Rest", description: `Resting HR is ${rhr} bpm (${hrDiff} bpm lower than ${label} average), reflecting deep cardiovascular rest.` }
        : hrDiff >= -1
          ? { score: 15, status: "Optimal Homeostasis", description: `Resting HR of ${rhr} bpm aligns comfortably with your ${label} baseline (${baselineRestingHr} bpm).` }
          : hrDiff >= -3
            ? { score: 12, status: "Mild Strain", description: `Resting HR is ${rhr} bpm (+${Math.abs(hrDiff)} bpm vs ${label} baseline), indicating mild physiological workload.` }
            : { score: 8, status: "Elevated", description: `Resting HR is elevated at ${rhr} bpm (+${Math.abs(hrDiff)} bpm vs ${label} baseline).` };
  }

  // 4. Vitality
  const steps = today.steps;
  const stepsText = `${steps.toLocaleString()} steps`;
  const vitality =
    steps === 0
      ? { score: 8, strainLevel: "Low" as const, status: "No steps yet", description: "No steps recorded yet today, so strain is assumed low but not confirmed." }
      : steps > 15000
      ? { score: 7, strainLevel: "High" as const, status: "Strained", description: `High physical strain accumulated today (${stepsText}).` }
      : steps > 8000
        ? { score: 9, strainLevel: "Moderate" as const, status: "Active", description: `Moderate active movement logged today (${stepsText}).` }
        : { score: 10, strainLevel: "Low" as const, status: "Fresh", description: `Fresh physical capacity with low strain so far today (${stepsText}).` };

  const uncapped = Math.min(100, Math.max(0, autonomic.score + sleepPts + cardiac.score + vitality.score));
  const capRule = sleepMeasured ? SLEEP_CAPS.find((c) => (sleepMins > 0 && sleepMins < c.maxMinutes) || sleepScore < c.maxScore) : undefined;
  const sleepCap =
    capRule && uncapped > capRule.cap
      ? { cap: capRule.cap, uncapped, reason: sleepMins > 0 ? `You slept ${formatDuration(sleepMins)} (sleep score ${sleepScore}/100)` : `Your sleep score was ${sleepScore}/100` }
      : null;
  const score = sleepCap ? sleepCap.cap : uncapped;
  const sufficient = sleepMeasured && Boolean(hrv || rhr);
  const shortNight = Boolean(capRule) && score < 65;

  const tier: ReadinessBreakdown["tier"] =
    score >= 85
      ? {
          label: "Primed for Performance",
          subtitle: "High Readiness",
          theme: "emerald",
          guidance: autonomic.isPeak
            ? `Your autonomic recovery hit a peak today (HRV at ${hrv} ms). With optimal sleep restoration (${sleepScore}/100), your body has the green light to push harder, tackle challenging workouts, or maintain sustained focus.`
            : "Your cardiovascular recovery, restorative sleep, and autonomic tone are primed today. Excellent day for a high-intensity session or personal record attempt.",
        }
      : score >= 65
        ? {
            label: "Steady Recovery",
            subtitle: "Moderate Readiness",
            theme: "teal",
            guidance: "Your recovery is solid and stable around baseline. A great day for moderate cardio, routine strength training, or sustained work capacity.",
          }
        : shortNight
          ? {
              label: "Rest & Active Recovery",
              subtitle: "Short night",
              theme: "amber",
              guidance:
                (sleepMins > 0 ? `You slept only ${formatDuration(sleepMins)} last night (sleep score ${sleepScore}/100). ` : `Last night's sleep score was only ${sleepScore}/100. `) +
                (autonomic.score >= 31 && cardiac.score >= 12 ? "HRV and resting heart rate look close to usual, but one short night still blunts strength, reaction time and recovery. " : "") +
                (score < 50
                  ? "Skip strength training and hard cardio today. Keep to an easy walk, mobility or stretching, a short nap before mid-afternoon if you can, and an early bedtime tonight."
                  : "Keep today easy: an easy walk, light cardio or mobility instead of strength training or intervals, and get to bed early tonight."),
            }
          : {
              label: "Rest & Active Recovery",
              subtitle: "Recharge Needed",
              theme: "amber",
              guidance: "Physiological strain or sleep debt is elevated today. Prioritize hydration, restorative mobility, light walks, and an earlier bedtime tonight.",
            };

  return {
    score,
    sufficient,
    baselineLabel: label,
    tier: sufficient ? tier : INSUFFICIENT_TIER,
    sleepCap: sufficient ? sleepCap : null,
    factors: {
      autonomic: { ...autonomic, max: FACTOR_MAX.autonomic, valueFormatted: hrv ? `${hrv} ms` : rhr ? "Estimated" : "No data", hrvMs: hrv, baselineHrvMs },
      sleep: {
        score: sleepPts,
        max: FACTOR_MAX.sleep,
        status: sleepStatus,
        description: sleepMins > 0 ? `Logged ${formatDuration(sleepMins)} with a Sleep Score of ${sleepScore}/100.` : "No sleep recorded last night.",
        valueFormatted: sleepMeasured ? `${sleepScore}/100` : "No data",
        measured: sleepMeasured,
        sleepScore,
        durationMinutes: sleepMins,
      },
      cardiac: { ...cardiac, max: FACTOR_MAX.cardiac, valueFormatted: rhr ? `${rhr} bpm` : "No data", measured: Boolean(rhr), restingHr: rhr, baselineRestingHr, diffBpm: hrDiff },
      vitality: { ...vitality, max: FACTOR_MAX.vitality, valueFormatted: stepsText, measured: steps > 0, steps },
    },
  };
}
