import type { AuthState } from "../auth";
import { getAllHealthMetrics, getPairedDevices } from "../health";
import { baselineLabel, hasData } from "../baseline";
import { getDb } from "../db";
import { buildDayPlan } from "../coach/dayPlan";
import { wakeOn } from "../coach/routine";
import { loadRoutine } from "../coach/routineLoader";
import { coachStore } from "../coach/store";
import { COACH_TOOLS, coachHandlers } from "../coach/tools";
import { sleepHabits } from "../sleepHabits";
import { formatVital, vitalReadings } from "../vitals";
import { loadGoals } from "../goals/service";
import { GOAL_TOOLS, goalHandlers } from "../goals/tools";
import { loadTrendData, type TrendDay } from "../history";
import { calculateReadiness } from "../readiness";
import { DRIFT_WINDOW_DAYS, wellnessSignals } from "../signals";
import type { HealthMetricsPayload } from "../types";
import { civilInZone, formatDuration, formatShortDate, latestNightBefore, meanOf, shiftIso, todayIso, withUnit } from "../utils";
import type { ToolDefinition, ToolExecutionSummary } from "./types";

export const HEALTH_TOOLS: ToolDefinition[] = [
  {
    name: "get_today_health_summary",
    description:
      "Get today's overall health and activity metrics including steps, distance, calories, active zone minutes, resting heart rate, average heart rate, blood oxygen (SpO2), HRV, breathing rate, skin temperature, weight/BMI, the readiness score, and wellness signals (a possible illness pattern, 3-month changes).",
    parameters: { type: "object", properties: {}, required: [] },
  },
  {
    name: "get_sleep_analysis",
    description:
      "Get detailed sleep analysis for the most recent night: total duration, sleep score, efficiency and the Deep / REM / Light / Awake stage breakdown.",
    parameters: {
      type: "object",
      properties: {
        includeStages: { type: "string", description: "Whether to include the full stage breakdown (default true)", enum: ["true", "false"] },
      },
      required: [],
    },
  },
  {
    name: "get_heart_rate_insights",
    description:
      "Get heart rate metrics: resting, average and peak heart rate, heart rate variability (HRV), cardio zone minutes and recent hourly intraday readings.",
    parameters: {
      type: "object",
      properties: {
        includeIntraday: { type: "string", description: "Whether to include hourly intraday readings (default true)", enum: ["true", "false"] },
      },
      required: [],
    },
  },
  {
    name: "get_weekly_trends",
    description:
      "Get the 7-day trend of daily steps, active minutes, calories, sleep duration and resting heart rate to evaluate consistency over the past week.",
    parameters: {
      type: "object",
      properties: {
        metric: { type: "string", description: "Focus metric, or 'all'", enum: ["all", "steps", "sleep", "heart_rate", "calories"] },
      },
      required: [],
    },
  },
  {
    name: "get_long_term_trends",
    description:
      "Get the last 4 weeks, week by week: average steps, sleep, resting heart rate, HRV and readiness score, plus workout count and minutes, with the change from the first to the last week, and wellness signals including the 3-month comparison. Use for overall health, how someone has been doing lately, or monthly trends.",
    parameters: { type: "object", properties: {}, required: [] },
  },
  {
    name: "get_today_plan",
    description:
      "Get the coach's plan for today, the same one shown at the top of the dashboard: the day type (push / steady / recover / rest) from readiness and wellness signals, today's workout (from the training program when there is one, adjusted for recovery, with the original session and the reason when it was changed), tonight's target bedtime with the sleep-debt reasoning, and the day's checklist. Use for 'what should I do today', 'why did you change my workout', 'when should I go to bed', sleep debt, or planning the week.",
    parameters: { type: "object", properties: {}, required: [] },
  },
  {
    name: "get_body_status",
    description:
      "Get last night's vitals against the user's own normal range (resting heart rate, HRV, breathing rate, blood oxygen, skin temperature), today's effort score (0-100) with today's target range, this week's training load compared with their usual (easing off / maintaining / building / overreaching), and sleep rhythm (bed and wake time regularity, 7-night sleep debt). Use for 'is anything off?', vitals, effort, strain, training load, overtraining, sleep consistency or sleep debt.",
    parameters: { type: "object", properties: {}, required: [] },
  },
  {
    name: "get_connected_devices",
    description:
      "Get paired trackers and smartwatches (e.g. Fitbit Air, Pixel Watch) with battery percentage, battery status and last synchronisation time.",
    parameters: { type: "object", properties: {}, required: [] },
  },
  ...GOAL_TOOLS,
  ...COACH_TOOLS,
];

export interface ToolResult {
  data: unknown;
  summary: ToolExecutionSummary;
}

type ToolArgs = Record<string, unknown>;

/** Per-request context so every tool shares one auth read and the user's own calendar date. */
export interface ToolContext {
  state: AuthState;
  clientDate?: string;
  clientTz?: string;
  /** Guest cookie id for signed-out visitors, so their demo goals stay their own. */
  guestId?: string;
}

type ToolHandler = (args: ToolArgs, ctx: ToolContext) => Promise<ToolResult>;

const metricsFor = (ctx: ToolContext) => getAllHealthMetrics({ clientDate: ctx.clientDate, clientTz: ctx.clientTz }, ctx.state);

/**
 * When the data is from and how complete it is, so the model never treats an unsynced or
 * half-finished day as a full one, or an earlier night's reading as today's.
 */
function dataContext(payload: HealthMetricsPayload, ctx: ToolContext) {
  const { hour } = civilInZone(new Date(), ctx.clientTz);
  return {
    localHour: hour,
    dayInProgress: "Steps, calories, distance and active minutes are running totals for today so far, not a full day.",
    syncedToday: payload.freshness.syncedToday,
    readingsFromEarlierDay: payload.freshness.fallbackDate
      ? `No heart/HRV reading for today yet; those values are from ${payload.freshness.fallbackDate}. Sleep is never carried over: 0 sleep means none was recorded last night.`
      : null,
  };
}

const TREND_WEEKS = 4;

/** Averages for one week of stored days; changes are computed here so the model never does the arithmetic. */
function weekSummary(days: TrendDay[], workouts: { date: string; minutes: number }[], startIso: string, endIso: string) {
  const inWeek = days.filter(({ day }) => day.date >= startIso && day.date < endIso && hasData(day)).map(({ day, readinessScore }) => ({ ...day, readinessScore }));
  const sessions = workouts.filter((w) => w.date >= startIso && w.date < endIso);
  const sleep = meanOf(inWeek, (d) => d.sleepDurationMinutes);
  return {
    week: `${formatShortDate(startIso)} – ${formatShortDate(shiftIso(endIso, -1))}`,
    daysWithData: inWeek.length,
    avgDailySteps: meanOf(inWeek, (d) => d.steps),
    avgSleepMinutes: sleep,
    avgSleep: sleep === null ? null : formatDuration(sleep),
    avgRestingHeartRateBpm: meanOf(inWeek, (d) => d.restingHeartRate),
    avgHeartRateVariabilityMs: meanOf(inWeek, (d) => d.heartRateVariability),
    avgReadinessScore: meanOf(inWeek, (d) => d.readinessScore),
    workouts: sessions.length,
    workoutMinutes: sessions.reduce((sum, w) => sum + w.minutes, 0),
  };
}

const sleepRating = (score: number) => (score >= 85 ? "Excellent" : score >= 75 ? "Good" : score >= 60 ? "Fair" : "Poor");

const handlers: Record<string, ToolHandler> = {
  async get_body_status(args, ctx) {
    const payload = await metricsFor(ctx);
    const { today: t, history7Days, baseline } = payload;
    const plan = buildDayPlan({ today: t, history: history7Days, baseline, signals: payload.signals, todayWorkouts: payload.todayWorkouts, hour: civilInZone(new Date(), ctx.clientTz).hour });
    const vitals = vitalReadings(t, history7Days, baseline).map((r) => ({
      vital: r.info.label,
      lastNight: r.value === null ? null : `${formatVital(r.value, r.info)} ${r.info.unit}`,
      normalRange: r.range ? `${formatVital(r.range.low, r.info)}–${formatVital(r.range.high, r.info)} ${r.info.unit}` : null,
      status: r.status,
      outsideNormalInConcerningDirection: r.flagged,
      nightsInRange: r.nights,
    }));
    const sleep = sleepHabits(history7Days);
    const flagged = vitals.filter((v) => v.outsideNormalInConcerningDirection).map((v) => v.vital);
    return {
      data: {
        dataContext: dataContext(payload, ctx),
        vitals,
        effort: { ...plan.effort, dayType: plan.mode, scale: "0-100; rises quickly then flattens. Load = active zone minutes plus a little for steps over 3,000." },
        trainingBalance: plan.balance ?? "unavailable: needs 14+ days of stored history",
        sleepRhythm: {
          consistencyScore: sleep.consistency,
          typicalBedtime: sleep.typicalBedtime,
          bedtimeVariationMinutes: sleep.bedtimeSpreadMin,
          typicalWake: sleep.typicalWake,
          wakeVariationMinutes: sleep.wakeSpreadMin,
          sleepDebt7Nights: formatDuration(sleep.debtMinutes),
        },
      },
      summary: {
        name: "get_body_status",
        label: "Checked Vitals & Load",
        args,
        resultSummary: `${flagged.length ? `Outside normal: ${flagged.join(", ")}` : "Vitals within normal"}; effort ${plan.effort.score} (target ${plan.effort.target.join("-")})${plan.balance ? `; load ${plan.balance.label.toLowerCase()}` : ""}`,
      },
    };
  },
  async get_today_plan(args, ctx) {
    const yesterday = shiftIso(ctx.clientDate ?? todayIso(ctx.clientTz), -1);
    const store = coachStore(ctx.state, ctx.clientTz, ctx.guestId);
    const [payload, goals, journal, memories] = await Promise.all([
      metricsFor(ctx),
      loadGoals(ctx).catch(() => null),
      store.journal(yesterday).catch(() => []),
      store.memories().catch(() => []),
    ]);
    const routine = await loadRoutine(ctx.state.isDemo ? null : ctx.state.session?.user?.id, memories.map((m) => m.text)).catch(() => null);
    const { hour } = civilInZone(new Date(), ctx.clientTz);
    const plan = buildDayPlan({
      today: payload.today,
      history: payload.history7Days,
      baseline: payload.baseline,
      signals: payload.signals,
      goals: goals?.goals,
      todayWorkouts: payload.todayWorkouts,
      hour,
      loggedYesterday: journal.filter((e) => e.date === yesterday).map((e) => e.habit),
      wakeTomorrow: wakeOn(routine, shiftIso(payload.today.date, 1)),
    });
    const program = goals?.goals.find((g) => g.kind === "program");
    return {
      data: {
        dataContext: dataContext(payload, ctx),
        ...plan,
        upcomingSession: program?.kind === "program" && program.nextSession ? { date: program.nextSession.date, title: program.nextSession.title, details: program.nextSession.details } : null,
        rules: "Day type: push at readiness 85+, steady 65-84, recover below 65, rest when the illness pattern is present. Hard sessions (intervals, tempo, hills, race pace, long runs) become easy runs on recover days. Bedtime = tomorrow's wake time (the one the user told you for that weekday, else their usual) minus 8h, plus up to 45 min to repay a third of 3-night sleep debt, plus 15 min after a hard day, minus 15 min to fall asleep.",
      },
      summary: {
        name: "get_today_plan",
        label: "Built Today's Plan",
        args,
        resultSummary: `${plan.mode} day (readiness ${plan.readinessScore}): ${plan.workout.title}${plan.workout.original ? ` (changed from ${plan.workout.original.title})` : ""}${plan.sleep ? `, bed by ${plan.sleep.bedtime}` : ""}`,
      },
    };
  },
  async get_today_health_summary(args, ctx) {
    const payload = await metricsFor(ctx);
    const { today: t, history7Days, baseline, todayWorkouts = [] } = payload;
    const readiness = calculateReadiness(t, history7Days, baseline);
    const factor = (f: { score: number; max: number; valueFormatted: string; status: string; measured: boolean }) =>
      f.measured ? `${f.score}/${f.max} (${f.valueFormatted} - ${f.status})` : `not measured (${f.status})`;
    return {
      data: {
        date: t.date,
        dataContext: dataContext(payload, ctx),
        steps: t.steps,
        stepsGoal: t.stepsGoal,
        stepsGoalAchievedPercent: Math.round((t.steps / t.stepsGoal) * 100),
        activeZoneMinutes: t.activeZoneMinutes,
        activeZoneMinutesGoal: t.activeZoneMinutesGoal,
        caloriesBurned: t.caloriesBurned,
        caloriesGoal: t.caloriesGoal,
        distanceKm: t.distanceKm,
        floorsClimbed: t.floors,
        restingHeartRateBpm: t.restingHeartRate,
        averageHeartRateBpm: t.avgHeartRate,
        maxHeartRateBpm: t.maxHeartRate,
        heartRateVariabilityMs: t.heartRateVariability,
        oxygenSaturationPercent: t.oxygenSaturation,
        respiratoryRateBreathsPerMin: t.respiratoryRate,
        skinTemperatureVsBaselineCelsius: t.skinTemperatureDeviationCelsius ?? null,
        wellnessSignals: payload.signals ?? "unavailable: needs stored history (connected account with a database)",
        weightKg: t.weightKg,
        bmi: t.bmi,
        sleep: { duration: formatDuration(t.sleepDurationMinutes), durationMinutes: t.sleepDurationMinutes, score: t.sleepScore },
        baseline: {
          window: baselineLabel(baseline),
          daysOfHistory: baseline.days,
          restingHeartRateBpm: baseline.restingHeartRate,
          heartRateVariabilityMs: baseline.heartRateVariability,
          sleepMinutes: baseline.sleepMinutes,
          steps: baseline.steps,
        },
        readiness: {
          // Null when last night's sleep or heart readings are missing: say so instead of quoting a number.
          score: readiness.sufficient ? readiness.score : null,
          enoughData: readiness.sufficient,
          tier: readiness.tier.label,
          subtitle: readiness.tier.subtitle,
          clinicalGuidance: readiness.tier.guidance,
          ...(readiness.sleepCap && { cappedForShortNight: `${readiness.sleepCap.reason}, so readiness is capped at ${readiness.sleepCap.cap} (the contributors add up to ${readiness.sleepCap.uncapped}).` }),
          factors: {
            hrv: factor(readiness.factors.autonomic),
            sleep: factor(readiness.factors.sleep),
            restingHeartRate: factor(readiness.factors.cardiac),
            bodySignals: factor(readiness.factors.body),
          },
        },
        workouts: todayWorkouts.map((w) => ({
          activity: w.activityType,
          duration: formatDuration(w.durationMinutes),
          peakHeartRateBpm: w.peakHeartRate,
          averageHeartRateBpm: w.averageHeartRate,
          caloriesBurned: w.caloriesBurned,
          activeZoneMinutes: w.activeZoneMinutes,
          distanceKm: w.distanceKm,
          pace: w.paceFormatted,
          time: `${w.startTime} – ${w.endTime}`,
          device: w.sourceDevice,
        })),
      },
      summary: {
        name: "get_today_health_summary",
        label: "Queried Today's Health Summary",
        args,
        resultSummary: `${readiness.sufficient ? `${readiness.score}/100 Readiness` : "Readiness: not enough data"} (${readiness.tier.label}), ${t.steps.toLocaleString()} steps, ${withUnit(t.restingHeartRate, "bpm")} resting HR, ${formatDuration(t.sleepDurationMinutes)} sleep${todayWorkouts.length ? `, workout: ${todayWorkouts[0].activityType} (${formatDuration(todayWorkouts[0].durationMinutes)}, peak ${todayWorkouts[0].peakHeartRate} bpm)` : ""}`,
      },
    };
  },

  async get_sleep_analysis(args, ctx) {
    const payload = await metricsFor(ctx);
    const { today } = payload;
    // Sleep never carries over: with no night recorded today, analyse the most recent night and say whose it is.
    const lastNightRecorded = today.sleepDurationMinutes > 0;
    const t = lastNightRecorded ? today : (latestNightBefore(today.date, payload.history ?? payload.history7Days) ?? today);
    const highlight = (stage: string) => {
      const s = t.sleepStages.find((x) => x.stage === stage);
      return s ? `${s.percentage}% (${s.durationMinutes}m)` : "N/A";
    };
    const stageHighlights = { deep: highlight("Deep"), rem: highlight("REM"), light: highlight("Light"), awake: highlight("Awake") };
    const rating = sleepRating(t.sleepScore);
    return {
      data: {
        date: today.date,
        lastNightRecorded,
        nightFrom: t.sleepDurationMinutes > 0 ? t.date : null,
        ...(!lastNightRecorded && {
          note: t.sleepDurationMinutes > 0
            ? `No sleep was recorded last night (watch not worn or not synced yet). The details below are from the most recent recorded night, ${t.date}; say that, and never present them as last night.`
            : "No sleep has been recorded recently. Say so; do not invent numbers.",
        }),
        bedtime: t.sleepStartTime,
        wakeTime: t.sleepEndTime,
        durationFormatted: formatDuration(t.sleepDurationMinutes),
        totalDurationMinutes: t.sleepDurationMinutes,
        sleepScore: t.sleepScore,
        sleepScoreNote: "Computed by this app from duration, Deep/REM share and efficiency; not the device's own sleep score.",
        sleepEfficiency: t.sleepEfficiency ? `${t.sleepEfficiency}%` : undefined,
        rating,
        stages: t.sleepStages.map((s) => ({ ...s, durationFormatted: formatDuration(s.durationMinutes) })),
        stageHighlights,
        clinicalReference: {
          recommendedDurationAdult: "7 to 9 hours",
          optimalDeepSleepRange: "15% to 25% (physical restoration and immune repair)",
          optimalRemSleepRange: "20% to 25% (cognitive restoration, emotional regulation, memory consolidation)",
        },
      },
      summary: {
        name: "get_sleep_analysis",
        label: "Analyzed Sleep Quality & Stages",
        args,
        resultSummary: `${lastNightRecorded ? "" : `No sleep last night; most recent night ${t.sleepDurationMinutes > 0 ? t.date : "none"}: `}${formatDuration(t.sleepDurationMinutes)} sleep, ${t.sleepScore} Sleep Score (${rating}), Deep: ${stageHighlights.deep}, REM: ${stageHighlights.rem}`,
      },
    };
  },

  async get_heart_rate_insights(args, ctx) {
    const payload = await metricsFor(ctx);
    const { today: t, intradayHeartRate, baseline } = payload;
    return {
      data: {
        dataContext: dataContext(payload, ctx),
        restingHeartRateBpm: t.restingHeartRate,
        baselineRestingHeartRateBpm: baseline.restingHeartRate,
        baselineHeartRateVariabilityMs: baseline.heartRateVariability,
        baselineWindow: baselineLabel(baseline),
        averageHeartRateBpm: t.avgHeartRate,
        maxHeartRateBpm: t.maxHeartRate,
        heartRateVariabilityMs: t.heartRateVariability,
        // Active Zone Minutes count cardio/peak minutes double, so they exceed the zone minutes' sum.
        zones: { fatBurnMinutes: t.fatBurnMinutes, cardioPeakMinutes: t.cardioPeakMinutes, activeZoneMinutesCredited: t.activeZoneMinutes },
        // Every other hour keeps the context compact for the model.
        recentReadings: intradayHeartRate.filter((_, i) => i % 2 === 0).slice(-10),
      },
      summary: {
        name: "get_heart_rate_insights",
        label: "Queried Heart Rate & Intraday Readings",
        args,
        resultSummary: `Resting: ${withUnit(t.restingHeartRate, "bpm")}, Avg: ${withUnit(t.avgHeartRate, "bpm")}, Max: ${withUnit(t.maxHeartRate, "bpm")}, HRV: ${withUnit(t.heartRateVariability, "ms")}`,
      },
    };
  },

  async get_weekly_trends(args, ctx) {
    const { history7Days: history, today, baseline } = await metricsFor(ctx);
    // Today is still in progress, so averages cover completed days only.
    const completed = history.filter((d) => d.date < today.date);
    const avgSteps = meanOf(completed, (d) => d.steps) ?? 0;
    const avgSleep = meanOf(completed, (d) => d.sleepDurationMinutes) ?? 0;
    const avgRestingHr = meanOf(completed, (d) => d.restingHeartRate);
    const avgHrv = meanOf(completed, (d) => d.heartRateVariability);
    return {
      data: {
        days: history.map((d) => ({
          date: d.date,
          label: d.label,
          steps: d.steps,
          sleepHours: (d.sleepDurationMinutes / 60).toFixed(1),
          sleepScore: d.sleepScore,
          restingHeartRate: d.restingHeartRate,
          heartRateVariabilityMs: d.heartRateVariability,
          inProgress: d.date === today.date,
          calories: d.caloriesBurned,
          activeZoneMinutes: d.activeZoneMinutes,
        })),
        weeklyAverages: {
          completedDays: completed.length,
          averageDailySteps: avgSteps,
          averageDailySleep: formatDuration(avgSleep),
          averageRestingHeartRate: avgRestingHr,
          averageHeartRateVariabilityMs: avgHrv,
        },
        personalBaseline: {
          window: baselineLabel(baseline),
          restingHeartRateBpm: baseline.restingHeartRate,
          heartRateVariabilityMs: baseline.heartRateVariability,
          sleepMinutes: baseline.sleepMinutes,
          steps: baseline.steps,
        },
      },
      summary: {
        name: "get_weekly_trends",
        label: "Evaluated 7-Day Health Trends",
        args,
        resultSummary: `7-day averages: ${avgSteps.toLocaleString()} steps/day, ${(avgSleep / 60).toFixed(1)}h sleep/day, ${withUnit(avgRestingHr, "bpm")} resting HR`,
      },
    };
  },

  async get_long_term_trends(args, ctx) {
    const db = getDb();
    const userId = ctx.state.session?.user?.id;
    const summary = (resultSummary: string) => ({ name: "get_long_term_trends", label: "Reviewed 4-Week Trends", args, resultSummary });
    if (!db || !userId || ctx.state.isDemo) {
      return {
        data: { available: false, note: "Long-term history is only stored for connected accounts. Use get_weekly_trends for the last 7 days." },
        summary: summary("Long-term history unavailable"),
      };
    }

    // Completed days only: today is still in progress.
    const today = ctx.clientDate ?? todayIso(ctx.clientTz);
    // 90 days so the 3-month comparison can run; the weekly view uses only the last 4 weeks.
    const { days, workouts } = await loadTrendData(db, userId, shiftIso(today, -DRIFT_WINDOW_DAYS), today);
    const weeks = Array.from({ length: TREND_WEEKS }, (_, i) => {
      const weeksAgo = TREND_WEEKS - i;
      return weekSummary(days, workouts, shiftIso(today, -7 * weeksAgo), shiftIso(today, -7 * (weeksAgo - 1)));
    });
    const [first, last] = [weeks[0], weeks[weeks.length - 1]];
    const change = (pick: (w: (typeof weeks)[number]) => number | null) => {
      const [a, b] = [pick(first), pick(last)];
      return a === null || b === null ? null : b - a;
    };
    const covered = weeks.reduce((sum, w) => sum + w.daysWithData, 0);
    return {
      data: {
        period: `${weeks[0].week.split(" – ")[0]} – ${last.week.split(" – ")[1]} (${TREND_WEEKS} completed weeks, oldest first)`,
        daysWithData: `${covered} of ${7 * TREND_WEEKS}`,
        weeks,
        changeFirstToLastWeek: {
          avgDailySteps: change((w) => w.avgDailySteps),
          sleepMinutes: change((w) => w.avgSleepMinutes),
          restingHeartRateBpm: change((w) => w.avgRestingHeartRateBpm),
          heartRateVariabilityMs: change((w) => w.avgHeartRateVariabilityMs),
          readinessScore: change((w) => w.avgReadinessScore),
          workoutsPerWeek: last.workouts - first.workouts,
        },
        wellnessSignals: wellnessSignals(days.map((d) => d.day), today),
      },
      summary: summary(`${covered}/${7 * TREND_WEEKS} days; readiness ${first.avgReadinessScore ?? "n/a"} → ${last.avgReadinessScore ?? "n/a"}, resting HR ${withUnit(first.avgRestingHeartRateBpm, "bpm")} → ${withUnit(last.avgRestingHeartRateBpm, "bpm")}`),
    };
  },

  async get_connected_devices(args, ctx) {
    const devices = await getPairedDevices(false, ctx.state);
    const first = devices[0];
    return {
      data: {
        devices: devices.map((d) => ({
          id: d.id,
          displayName: d.displayName,
          model: d.model,
          manufacturer: d.manufacturer,
          batteryLevel: d.batteryLevel !== undefined ? `${d.batteryLevel}%` : "N/A",
          batteryStatus: d.batteryStatus,
          lastSyncTime: d.lastSyncTime,
          via: d.via,
          sends: d.sends,
          silentDays: d.silentDays,
        })),
      },
      summary: {
        name: "get_connected_devices",
        label: "Checked Connected Wearable Devices",
        args,
        resultSummary: first
          ? `${first.displayName}: ${first.batteryLevel !== undefined ? `${first.batteryLevel}%` : "battery n/a"} (${first.batteryStatus})`
          : "No devices connected",
      },
    };
  },
};

export async function executeHealthTool(name: string, args: ToolArgs, ctx: ToolContext): Promise<ToolResult> {
  const handler = handlers[name] ?? goalHandlers[name] ?? coachHandlers[name];
  if (!handler) throw new Error(`Unknown health tool: ${name}`);
  return handler(args, ctx);
}
