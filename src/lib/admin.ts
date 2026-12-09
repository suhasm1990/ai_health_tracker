import { and, eq, gte, sql } from "drizzle-orm";
import type { StoredSource } from "./dataSources";
import { BASELINE_WINDOW_DAYS, MIN_STORED_BASELINE_DAYS } from "./baseline";
import { dailyMetrics, users, type Db } from "./db";
import type { UserSession } from "./session";
import { DRIFT_WINDOW_DAYS, wellnessSignals } from "./signals";
import { loadAllSources, loadSources } from "./dataSources";
import { SOURCE_RETIRED_DAYS, daysSince, metricsOf as sourceMetrics, silentDaysOf, type SourceKind } from "./health/dataSources";
import { NEEDS_SIGN_IN, isSyncErrorKind, type SyncErrorKind } from "./syncErrors";
import { isPositive, meanOf, shiftIso, todayIso } from "./utils";

export type HealthStatus = "attention" | "watch" | "ok" | "limited" | "unknown";
export type SyncStatus = "ok" | "stale" | "reconnect" | "pending";

/** Daily cron, so a gap past a day plus slack for a late run means at least one run was missed. */
const STALE_SYNC_MS = 36 * 60 * 60 * 1000;
/** Only completed days are stored, so yesterday is the newest date a healthy account has. */
const NO_DATA_AFTER_DAYS = 3;
/** Days compared against the baseline; a short window so one bad night never raises a flag. */
const RECENT_DAYS = 3;
/** Recent days must be this close to today, otherwise they describe the past. */
const RECENT_MAX_AGE_DAYS = 5;
const MIN_RECENT_READINGS = 2;

const RHR_RISE_BPM = { watch: 5, attention: 10 };
const HRV_RATIO = { watch: 0.8, attention: 0.7 };
const SLEEP_MINUTES = { watch: 360, attention: 240 };
/** Recent sleep within this of a user's own short usual is their normal, not a new change. */
const SLEEP_HABIT_MARGIN_MINUTES = 45;
const LOW_READINESS = 50;
/** Share of a usual day's steps below which movement counts as a marked drop. */
const STEPS_RATIO = 0.5;
/** Days looked at to tell which readings a user's device actually sends. */
const COVERAGE_DAYS = 14;
/** Days averaged for the per-user metric summary. */
const SUMMARY_DAYS = 7;
/** Data this recent counts a user as active. */
const ACTIVE_WITHIN_DAYS = 2;
/** Days of a reading before the per-user summary shows an early usual, marked as provisional until the full baseline. */
export const PROVISIONAL_BASELINE_DAYS = 3;
/** Weekly active minutes most guidelines recommend (150 minutes of moderate activity). */
export const WEEKLY_ACTIVE_GOAL = 150;
/** A source first seen this recently is new. */
const SOURCE_NEW_DAYS = 7;

export interface AdminDay {
  date: string;
  steps: number;
  activeZoneMinutes: number;
  restingHeartRate: number | null;
  heartRateVariability: number | null;
  sleepMinutes: number;
  readinessScore: number | null;
  respiratoryRate: number | null;
  skinTemperatureCelsius: number | null;
  skinTemperatureDeviationCelsius: number | null;
  /** The night had Deep or REM stages, not just "asleep". */
  sleepStaged: boolean;
}

export interface AdminUserInput {
  id: string;
  email: string;
  displayName: string | null;
  timeZone: string | null;
  createdAt: Date;
  /** Last time the user's row was written, which happens whenever they use the app signed in. */
  updatedAt: Date;
  lastSyncedAt: Date | null;
  hasRefreshToken: boolean;
  lastSyncAttemptAt: Date | null;
  lastSyncError: SyncErrorKind | null;
  lastSyncErrorAt: Date | null;
  lastSyncErrorDetail: string | null;
}

/** Why sync is not healthy for a user, in words an admin can act on. */
export interface SyncProblem {
  label: string;
  action: string;
  /** The recorded error message, when there is one. */
  detail: string | null;
  /** When the failure was recorded, or the last attempt when nothing was recorded. */
  at: Date | null;
  /** "job" when the cause is the nightly job or the app's own setup rather than this user. */
  scope: "user" | "job";
}

/**
 * Body system a flag reads. Flags in one domain are one piece of evidence, so only flags
 * from different domains escalate together. "recovery" is the readiness score, which is
 * itself built from sleep, HRV and heart rate, so it never counts as separate evidence.
 */
export type FlagDomain = "sleep" | "heart" | "activity" | "recovery";

export interface AdminFlag {
  severity: "attention" | "watch";
  message: string;
  domain: FlagDomain;
  /** A slow or habitual pattern (3-month change, usual short sleep): worth a conversation, never urgent on its own. */
  longTerm?: boolean;
}

/** Last 7 days with data against the user's own 30 days before them. */
export interface AdminMetric {
  recent: number | null;
  usual: number | null;
  /** The usual rests on fewer days than the full baseline needs, so it is an early read. */
  provisional: boolean;
  /** With no usual yet: days of this reading still needed before an early usual shows. */
  usualInDays: number | null;
}

export interface AdminActiveMinutes {
  /** Active zone minutes on the newest day with data. */
  latest: number;
  /** Total over the 7 days ending at the newest data. */
  week: number;
  goal: number;
}

export interface AdminMetrics {
  sleepMinutes: AdminMetric;
  restingHeartRate: AdminMetric;
  heartRateVariability: AdminMetric;
  steps: AdminMetric;
  /** Null when the device has not sent active minutes in the window. */
  activeMinutes: AdminActiveMinutes | null;
  /** Latest readiness score. */
  readiness: number | null;
  /** Readiness on each of the 7 days ending at the newest data, oldest first; null on days without a score. */
  readinessTrend: { date: string; score: number | null }[];
}

/** A device or app that sent this user's data. */
export interface AdminSource {
  name: string;
  /** The app or platform it came through, e.g. "Apple Health". */
  via: string | null;
  kind: SourceKind;
  /** Readings it has sent, most telling first. */
  metrics: string[];
  lastDataAt: Date;
  firstSeenAt: Date;
  /** Days since its last data, when it has gone quiet while another source still sends. */
  silentDays: number | null;
  /** No data for over a month: an old device, shown dimmed and never alerted on. */
  retired: boolean;
  /** First seen in the last week, after tracking had already seen another source. */
  isNew: boolean;
  /** The new source of the same kind that took over once this one went quiet. */
  replacedBy: string | null;
}

/** A change in where data comes from: a device gone quiet, a new one, or one replacing another. */
export interface SourceAlert {
  kind: "silent" | "new" | "switched";
  message: string;
}

export interface AdminUserRow extends AdminUserInput {
  syncStatus: SyncStatus;
  /** Set whenever syncStatus is not "ok". */
  syncProblem: SyncProblem | null;
  lastDataDate: string | null;
  healthStatus: HealthStatus;
  flags: AdminFlag[];
  /** What was actually compared, so a clear status is never read as more than it covers. */
  checked: string[];
  /** Had data before, but the device has gone quiet. */
  dataStopped: boolean;
  /** Why there is no assessment, or why it is partial. */
  note: string | null;
  /** Readings that arrived in the last two weeks, and the ones that never did. */
  receives: string[];
  notReceived: string[];
  metrics: AdminMetrics;
  /** The last 14 completed days, oldest first, and whether each one has device data. */
  recentDays: { date: string; hasData: boolean }[];
  /** Devices and apps that sent data, newest data first. Empty until the nightly sync has recorded them. */
  sources: AdminSource[];
  /** For each reading in `receives`, the sources that sent it in the last two weeks. */
  receivesFrom: Record<string, string[]>;
  sourceAlerts: SourceAlert[];
}

export interface AdminOverview {
  users: AdminUserRow[];
  attention: number;
  watch: number;
  ok: number;
  /** Limited or no assessment: missing data, or baselines still building. */
  notAssessed: number;
  syncIssues: number;
  /** Users with device data in the last two days. */
  active: number;
  /** Newest successful sync across all users. */
  lastSyncAt: Date | null;
  /** Newest sync attempt across all users: when the nightly job last ran. */
  jobLastRanAt: Date | null;
  /** Users with stored access exist, yet the job has not run (or, before attempts were recorded, succeeded) within a day and a half. */
  jobStale: boolean;
  /** Google rejected the app's own OAuth client on the last run, which fails every user. */
  appCredentialsRejected: boolean;
}

const adminEmails = () =>
  (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);

/** Allowlist check against the encrypted session; an unset ADMIN_EMAILS means nobody is an admin. */
export function isAdmin(session: UserSession | null): boolean {
  const email = session?.user?.email?.toLowerCase();
  return Boolean(email && !session?.is_demo_mode && adminEmails().includes(email));
}

const daysBetween = (fromIso: string, toIso: string) => Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000);

const hasData = (d: AdminDay) => d.steps > 0 || d.sleepMinutes > 0 || d.restingHeartRate !== null;

function syncStatusOf(user: AdminUserInput, now: number): SyncStatus {
  if (!user.hasRefreshToken) return "reconnect";
  // Google already said the saved access is dead, so there is no point waiting for the sync to go overdue.
  if (user.lastSyncError && NEEDS_SIGN_IN.has(user.lastSyncError)) return "reconnect";
  // A first sync that never finishes is overdue too, so it cannot stay "pending" forever.
  const overdue = now - (user.lastSyncedAt ?? user.createdAt).getTime() > STALE_SYNC_MS;
  if (overdue) return "stale";
  return user.lastSyncedAt ? "ok" : "pending";
}

const CRON_HINT = "Check the cron job in Vercel and that CRON_SECRET is set.";

const ERROR_PROBLEMS: Record<SyncErrorKind, Pick<SyncProblem, "label" | "action" | "scope">> = {
  token_revoked: {
    label: "Google access revoked",
    action: "Google rejected their saved access: they removed the app, changed their password, or the grant expired. They need to sign in again.",
    scope: "user",
  },
  token_unreadable: {
    label: "Saved access unreadable",
    action: "Their stored Google token could not be decrypted, usually because SESSION_SECRET changed. They need to sign in again.",
    scope: "user",
  },
  app_credentials: {
    label: "App credentials rejected",
    action: "Google rejected the app's own OAuth client, so every user's sync fails. Check GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.",
    scope: "job",
  },
  google_auth_error: {
    label: "Google sign-in error",
    action: "Google's token service failed or could not be reached. Usually temporary; the next nightly run retries.",
    scope: "user",
  },
  no_data: {
    label: "Google returned no data",
    action: "Google Health sent nothing for days that already have data, so nothing was overwritten. Likely a Google outage or a permission they turned off.",
    scope: "user",
  },
  error: {
    label: "Sync error",
    action: "The sync failed for this user. The detail below and the cron logs say where.",
    scope: "user",
  },
};

/** Explains a sync status that is not "ok", from the recorded error or, failing that, from when the job last tried. */
function syncProblemOf(user: AdminUserInput, status: SyncStatus, now: number): SyncProblem | null {
  if (status === "ok") return null;
  if (!user.hasRefreshToken) {
    return { label: "Signed out", action: "No stored Google access, so nightly sync is off until they sign in again.", detail: null, at: null, scope: "user" };
  }
  if (user.lastSyncError) {
    const problem = ERROR_PROBLEMS[user.lastSyncError];
    // Using the app signed in after the failure usually means they reconnected; only the next run can confirm it.
    const seenSince = NEEDS_SIGN_IN.has(user.lastSyncError) && user.lastSyncErrorAt && user.updatedAt > user.lastSyncErrorAt;
    return {
      ...problem,
      action: seenSince ? `${problem.action} They have used the app since, so they may already have; the next nightly sync will confirm.` : problem.action,
      detail: user.lastSyncErrorDetail,
      at: user.lastSyncErrorAt,
    };
  }
  if (status === "pending") {
    return { label: "First sync pending", action: "Joined recently and the first import has not finished yet.", detail: null, at: user.lastSyncAttemptAt, scope: "user" };
  }
  const attempt = user.lastSyncAttemptAt;
  if (!attempt) {
    return { label: "Sync overdue", action: `No sync attempt has been recorded for them, so the nightly job may not be running. ${CRON_HINT}`, detail: null, at: null, scope: "job" };
  }
  if (now - attempt.getTime() > STALE_SYNC_MS) {
    return { label: "Nightly job not running", action: `The job has not tried to sync them in over a day. ${CRON_HINT}`, detail: null, at: attempt, scope: "job" };
  }
  return {
    label: "Sync did not finish",
    action: "The last run started on them but neither finished nor recorded an error, most likely because the job hit its time limit.",
    detail: null,
    at: attempt,
    scope: "job",
  };
}

/** The level reached on at least two days, so a single outlier never decides a flag. `worst` sorts the worst value first. */
function sustained(recent: AdminDay[], pick: (d: AdminDay) => number | null, worst: (a: number, b: number) => number): number | null {
  const values = recent.map(pick).filter(isPositive).sort(worst);
  return values[MIN_RECENT_READINGS - 1] ?? null;
}

const hours = (minutes: number) => `${(minutes / 60).toFixed(1)}h`;

const lowestFirst = (a: number, b: number) => a - b;
const highestFirst = (a: number, b: number) => b - a;

/** Personal average of a metric, or null until enough days carry that metric itself. */
function metricBaseline(days: AdminDay[], pick: (d: AdminDay) => number | null): number | null {
  return days.filter((d) => isPositive(pick(d))).length >= MIN_STORED_BASELINE_DAYS ? meanOf(days, pick) : null;
}

interface Assessment {
  flags: AdminFlag[];
  checked: string[];
  /** Metrics with recent readings but no usable baseline yet. */
  building: string[];
}

const COVERAGE: [label: string, has: (d: AdminDay) => boolean][] = [
  ["steps", (d) => d.steps > 0],
  ["active minutes", (d) => d.activeZoneMinutes > 0],
  ["sleep", (d) => d.sleepMinutes > 0],
  ["sleep stages", (d) => d.sleepStaged],
  ["resting heart rate", (d) => d.restingHeartRate !== null],
  ["HRV", (d) => d.heartRateVariability !== null],
  ["breathing rate", (d) => isPositive(d.respiratoryRate)],
  ["skin temperature", (d) => isPositive(d.skinTemperatureCelsius)],
];

/** Which kinds of reading the device sent recently, so "limited data" says what is missing. */
function coverageOf(days: AdminDay[], today: string) {
  const recent = days.filter((d) => d.date >= shiftIso(today, -COVERAGE_DAYS));
  if (!recent.length) return { receives: [], notReceived: [] };
  const receives = COVERAGE.filter(([, has]) => recent.some(has)).map(([label]) => label);
  return { receives, notReceived: COVERAGE.map(([label]) => label).filter((label) => !receives.includes(label)) };
}

const ILLNESS_PREFIX = "Possible illness pattern: ";

/** Checks that say nothing about heart or sleep, so they cannot make a status clear. */
const ACTIVITY_ONLY = new Set(["activity", "3-month trend"]);

/** Illness pattern and 3-month changes from the shared signal rules. */
function signalFlags(days: AdminDay[], today: string): { flags: AdminFlag[]; checked: string[] } {
  const signals = wellnessSignals(days, today);
  const flags: AdminFlag[] = [];
  const checked: string[] = [];
  if (signals.illnessChecked.length >= 2) checked.push("illness pattern");
  if (signals.driftReady) checked.push("3-month trend");
  if (signals.illness) {
    flags.push({
      severity: signals.illness.level,
      domain: "heart",
      message: `${ILLNESS_PREFIX}${signals.illness.markers.map((m) => `${m.metric} ${m.detail}`).join("; ")}`,
    });
  }
  for (const m of signals.drift) {
    flags.push({ severity: "watch", domain: m.metric === "steps" ? "activity" : "heart", longTerm: true, message: `3-month change: ${m.metric} ${m.detail}` });
  }
  return { flags, checked };
}

/** Compares a user's last few days with their own earlier baseline. */
function assessHealth(recent: AdminDay[], baseline: AdminDay[]): Assessment {
  const result: Assessment = { flags: [], checked: [], building: [] };
  const { flags, checked, building } = result;

  const sleep = sustained(recent, (d) => d.sleepMinutes, lowestFirst);
  const baseSleep = metricBaseline(baseline, (d) => d.sleepMinutes);
  if (sleep !== null) {
    checked.push("sleep");
    if (sleep < SLEEP_MINUTES.watch) {
      // Someone who always sleeps this little has a habit worth raising, not a new change.
      const habitual = baseSleep !== null && baseSleep < SLEEP_MINUTES.watch && sleep >= baseSleep - SLEEP_HABIT_MARGIN_MINUTES;
      flags.push(
        habitual
          ? { severity: "watch", domain: "sleep", longTerm: true, message: `Usually sleeps under 6h: ${hours(baseSleep)} a night over the last month` }
          : {
              severity: sleep < SLEEP_MINUTES.attention ? "attention" : "watch",
              domain: "sleep",
              message: `Short sleep: ${hours(sleep)} or less on ${MIN_RECENT_READINGS} of the last ${RECENT_DAYS} nights${baseSleep ? ` (usual ${hours(baseSleep)})` : ""}`,
            }
      );
    }
  }

  if (recent.length === RECENT_DAYS && recent.every((d) => d.readinessScore !== null && d.readinessScore < LOW_READINESS)) {
    flags.push({ severity: "watch", domain: "recovery", message: `Readiness below ${LOW_READINESS} for ${RECENT_DAYS} days in a row` });
  }

  const rhr = sustained(recent, (d) => d.restingHeartRate, highestFirst);
  const baseRhr = metricBaseline(baseline, (d) => d.restingHeartRate);
  if (rhr !== null && baseRhr === null) building.push("heart rate");
  if (rhr !== null && baseRhr !== null) {
    checked.push("heart rate");
    const rise = rhr - baseRhr;
    if (rise >= RHR_RISE_BPM.watch) {
      flags.push({
        severity: rise >= RHR_RISE_BPM.attention ? "attention" : "watch",
        domain: "heart",
        message: `Resting heart rate +${rise} bpm above usual ${baseRhr} bpm on ${MIN_RECENT_READINGS} of the last ${RECENT_DAYS} days`,
      });
    }
  }

  const hrv = sustained(recent, (d) => d.heartRateVariability, lowestFirst);
  const baseHrv = metricBaseline(baseline, (d) => d.heartRateVariability);
  if (hrv !== null && baseHrv === null) building.push("HRV");
  if (hrv !== null && baseHrv !== null) {
    checked.push("HRV");
    const ratio = hrv / baseHrv;
    if (ratio <= HRV_RATIO.watch) {
      flags.push({
        severity: ratio <= HRV_RATIO.attention ? "attention" : "watch",
        domain: "heart",
        message: `HRV ${Math.round((1 - ratio) * 100)}% below usual ${baseHrv} ms on ${MIN_RECENT_READINGS} of the last ${RECENT_DAYS} days`,
      });
    }
  }

  const steps = sustained(recent, (d) => d.steps, lowestFirst);
  const baseSteps = metricBaseline(baseline, (d) => d.steps);
  if (steps !== null && baseSteps !== null) {
    checked.push("activity");
    if (steps / baseSteps <= STEPS_RATIO) {
      flags.push({
        severity: "watch",
        domain: "activity",
        message: `Steps ${Math.round((1 - steps / baseSteps) * 100)}% below usual ${baseSteps.toLocaleString("en-US")} on ${MIN_RECENT_READINGS} of the last ${RECENT_DAYS} days`,
      });
    }
  }

  return result;
}

/** Last 7 days ending at the newest data against the 30 days before them, for the per-user summary. */
function metricsOf(withData: AdminDay[], lastDataDate: string | null): AdminMetrics {
  const recentFrom = lastDataDate ? shiftIso(lastDataDate, -(SUMMARY_DAYS - 1)) : "";
  const recent = lastDataDate ? withData.filter((d) => d.date >= recentFrom) : [];
  const usual = lastDataDate ? withData.filter((d) => d.date < recentFrom && d.date >= shiftIso(recentFrom, -BASELINE_WINDOW_DAYS)) : [];
  const metric = (pick: (d: AdminDay) => number | null): AdminMetric => {
    const usualDays = usual.filter((d) => isPositive(pick(d))).length;
    // A display-only early read: status rules still wait for the full baseline in assessHealth.
    const early = usualDays >= PROVISIONAL_BASELINE_DAYS;
    return {
      recent: meanOf(recent, pick),
      usual: early ? meanOf(usual, pick) : null,
      provisional: early && usualDays < MIN_STORED_BASELINE_DAYS,
      usualInDays: early ? null : PROVISIONAL_BASELINE_DAYS - usualDays,
    };
  };
  const byDate = new Map(recent.map((d) => [d.date, d]));
  const sendsActiveMinutes = [...recent, ...usual].some((d) => d.activeZoneMinutes > 0);
  return {
    sleepMinutes: metric((d) => d.sleepMinutes),
    restingHeartRate: metric((d) => d.restingHeartRate),
    heartRateVariability: metric((d) => d.heartRateVariability),
    steps: metric((d) => d.steps),
    activeMinutes:
      lastDataDate && sendsActiveMinutes
        ? { latest: byDate.get(lastDataDate)?.activeZoneMinutes ?? 0, week: recent.reduce((sum, d) => sum + d.activeZoneMinutes, 0), goal: WEEKLY_ACTIVE_GOAL }
        : null,
    readiness: [...recent].reverse().find((d) => d.readinessScore !== null)?.readinessScore ?? null,
    readinessTrend: lastDataDate
      ? Array.from({ length: SUMMARY_DAYS }, (_, i) => {
          const date = shiftIso(lastDataDate, i - (SUMMARY_DAYS - 1));
          return { date, score: byDate.get(date)?.readinessScore ?? null };
        })
      : [],
  };
}

/** Every completed day in the coverage window, so gaps show at a glance. */
function recentDaysOf(withData: AdminDay[], today: string) {
  const dates = new Set(withData.map((d) => d.date));
  return Array.from({ length: COVERAGE_DAYS }, (_, i) => {
    const date = shiftIso(today, i - COVERAGE_DAYS);
    return { date, hasData: dates.has(date) };
  });
}

const DAY_MS = 86_400_000;
const shortDate = (at: Date) => at.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const withVia = (s: Pick<AdminSource, "name" | "via">) => (s.via ? `${s.name} via ${s.via}` : s.name);

/** Stored sources with how quiet or new each is. */
export function adminSources(stored: StoredSource[], now = Date.now()): AdminSource[] {
  // "New" only means something once tracking had already seen another source a day earlier.
  const trackingSince = Math.min(...stored.map((s) => Date.parse(s.firstSeenAt)));
  const isNew = (s: StoredSource) => {
    const firstSeen = Date.parse(s.firstSeenAt);
    return now - firstSeen < SOURCE_NEW_DAYS * DAY_MS && firstSeen - trackingSince > DAY_MS;
  };
  return stored.map((s) => {
    const silentDays = silentDaysOf(s, stored, now);
    // A new device of the same kind that started as this one stopped is a switch, not a broken sync.
    const replacement =
      silentDays === null ? undefined : stored.find((n) => n.kind === s.kind && n.key !== s.key && isNew(n) && Date.parse(n.firstSeenAt) >= Date.parse(s.lastDataAt) - DAY_MS);
    return {
      name: s.name,
      via: s.via,
      kind: s.kind,
      metrics: sourceMetrics(s.metrics),
      lastDataAt: new Date(s.lastDataAt),
      firstSeenAt: new Date(s.firstSeenAt),
      silentDays: replacement ? null : silentDays,
      retired: daysSince(s.lastDataAt, now) > SOURCE_RETIRED_DAYS,
      isNew: isNew(s),
      replacedBy: replacement?.name ?? null,
    };
  });
}

/**
 * A source that went quiet while a new one appeared reads as a switch; otherwise each
 * is its own alert. These explain gaps and baseline jumps but never change health status.
 */
export function sourceAlertsOf(sources: AdminSource[]): SourceAlert[] {
  const alerts: SourceAlert[] = [];
  const switchedTo = new Set<string>();
  for (const old of sources.filter((s) => s.replacedBy)) {
    const replacement = sources.find((n) => n.name === old.replacedBy)!;
    switchedTo.add(replacement.name);
    alerts.push({
      kind: "switched",
      message: `Switched from ${old.name} to ${withVia(replacement)} around ${shortDate(replacement.firstSeenAt)}. Their usual numbers may shift while the new device settles in.`,
    });
  }
  for (const old of sources.filter((s) => s.silentDays !== null)) {
    const still = sources.filter((o) => o !== old && o.silentDays === null && !o.retired).map((o) => o.name);
    alerts.push({
      kind: "silent",
      message: `${old.name} has sent nothing for ${old.silentDays} days, while ${still.join(" and ") || "another source"} still sends. They may have stopped wearing it, or its sync is broken.`,
    });
  }
  for (const n of sources.filter((n) => n.isNew && !switchedTo.has(n.name))) {
    alerts.push({ kind: "new", message: `New source: ${withVia(n)}, first seen ${shortDate(n.firstSeenAt)}. Their usual numbers may shift.` });
  }
  return alerts;
}

/** For each reading received, the sources that sent it within the coverage window. */
function receivesFromOf(receives: string[], stored: StoredSource[], now: number): Record<string, string[]> {
  const since = now - COVERAGE_DAYS * DAY_MS;
  const result: Record<string, string[]> = {};
  for (const label of receives) {
    const reading = label === "sleep stages" ? "sleep" : label;
    const names = stored.filter((s) => s.metrics[reading] && Date.parse(s.metrics[reading]) >= since).map((s) => s.name);
    if (names.length) result[label] = names;
  }
  return result;
}

/**
 * Attention when any single flag is severe, or when short-term changes show up in two
 * independent body systems (say sleep and heart). Several flags from one system, such as
 * resting heart rate, HRV and the illness pattern that combines them, are one piece of
 * evidence; readiness is built from those same readings and never counts on its own.
 */
function statusOf(flags: AdminFlag[]): "attention" | "watch" {
  if (flags.some((f) => f.severity === "attention")) return "attention";
  const domains = new Set(flags.filter((f) => !f.longTerm && f.domain !== "recovery").map((f) => f.domain));
  return domains.size >= 2 ? "attention" : "watch";
}

const SEVERITY_ORDER = { attention: 0, watch: 1 } as const;

/** The illness pattern already names the heart rate and HRV changes, so separate flags for them only add noise unless they are more severe. */
function withoutRepeats(flags: AdminFlag[]): AdminFlag[] {
  const illness = flags.find((f) => f.message.startsWith(ILLNESS_PREFIX));
  if (!illness) return flags;
  return flags.filter((f) => f === illness || f.longTerm || f.domain !== "heart" || SEVERITY_ORDER[f.severity] < SEVERITY_ORDER[illness.severity]);
}

export function assessUser(user: AdminUserInput, days: AdminDay[], now = Date.now(), stored: StoredSource[] = []): AdminUserRow {
  const today = todayIso(user.timeZone ?? undefined);
  const withData = days.filter(hasData);
  const lastDataDate = withData.at(-1)?.date ?? null;
  const syncStatus = syncStatusOf(user, now);
  const coverage = coverageOf(withData, today);
  const sources = adminSources(stored, now);
  const base = {
    ...user,
    syncStatus,
    syncProblem: syncProblemOf(user, syncStatus, now),
    lastDataDate,
    flags: [],
    checked: [],
    dataStopped: false,
    ...coverage,
    metrics: metricsOf(withData, lastDataDate),
    recentDays: recentDaysOf(withData, today),
    sources,
    receivesFrom: receivesFromOf(coverage.receives, stored, now),
    sourceAlerts: sourceAlertsOf(sources),
  };

  if (!lastDataDate) return { ...base, healthStatus: "unknown", note: "No device data yet" };

  const age = daysBetween(lastDataDate, today);
  const dataStopped = age >= NO_DATA_AFTER_DAYS;
  const noDataNote = dataStopped ? `No device data for ${age} days` : null;
  if (age > RECENT_MAX_AGE_DAYS) return { ...base, dataStopped, healthStatus: "unknown", note: noDataNote };

  // By calendar date, so sparse data cannot stretch "recent" across weeks.
  const recentFrom = shiftIso(lastDataDate, -(RECENT_DAYS - 1));
  const recent = withData.filter((d) => d.date >= recentFrom);
  const baseline = withData.filter((d) => d.date < recentFrom && d.date >= shiftIso(today, -BASELINE_WINDOW_DAYS));
  const health = assessHealth(recent, baseline);
  const signals = signalFlags(withData, today);
  const { building } = health;
  // Most severe and most recent first, so the first line is the reason for the status.
  const flags = withoutRepeats([...health.flags, ...signals.flags]).sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || Number(Boolean(a.longTerm)) - Number(Boolean(b.longTerm))
  );
  const checked = [...health.checked, ...signals.checked];
  const row = { ...base, dataStopped, flags, checked };
  const buildingNote = building.length ? `Baseline still building: ${building.join(", ")}` : null;

  if (flags.length) return { ...row, healthStatus: statusOf(flags), note: noDataNote ?? buildingNote };
  // Clear only counts when current heart or sleep data was actually compared.
  if (dataStopped) return { ...row, healthStatus: "unknown", note: noDataNote };
  if (!checked.some((metric) => !ACTIVITY_ONLY.has(metric))) {
    return { ...row, healthStatus: "limited", note: buildingNote ?? "No recent heart rate or sleep readings" };
  }
  return { ...row, healthStatus: "ok", note: buildingNote };
}

/** Sync overdue, signed out, or a device stopped sending data (all of them, or one while others continue). */
export const hasSyncIssue = (u: Pick<AdminUserRow, "syncStatus" | "dataStopped" | "sourceAlerts">) =>
  u.syncStatus === "stale" || u.syncStatus === "reconnect" || u.dataStopped || u.sourceAlerts.some((a) => a.kind === "silent");

const STATUS_ORDER: Record<HealthStatus, number> = { attention: 0, watch: 1, unknown: 2, limited: 3, ok: 4 };

const USER_COLUMNS = {
  id: users.id,
  email: users.email,
  displayName: users.displayName,
  timeZone: users.timeZone,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
  lastSyncedAt: users.lastSyncedAt,
  hasRefreshToken: sql<boolean>`${users.refreshTokenEnc} is not null`,
  lastSyncAttemptAt: users.lastSyncAttemptAt,
  lastSyncError: users.lastSyncError,
  lastSyncErrorAt: users.lastSyncErrorAt,
  lastSyncErrorDetail: users.lastSyncErrorDetail,
};

const DAY_COLUMNS = {
  userId: dailyMetrics.userId,
  date: dailyMetrics.date,
  steps: dailyMetrics.steps,
  activeZoneMinutes: dailyMetrics.activeZoneMinutes,
  restingHeartRate: dailyMetrics.restingHeartRate,
  heartRateVariability: dailyMetrics.heartRateVariability,
  sleepMinutes: dailyMetrics.sleepMinutes,
  readinessScore: dailyMetrics.readinessScore,
  // Stored inside the day's JSON only, so older rows simply read as null.
  respiratoryRate: sql<number | null>`(${dailyMetrics.data}->>'respiratoryRate')::real`,
  skinTemperatureCelsius: sql<number | null>`(${dailyMetrics.data}->>'skinTemperatureCelsius')::real`,
  skinTemperatureDeviationCelsius: sql<number | null>`(${dailyMetrics.data}->>'skinTemperatureDeviationCelsius')::real`,
  sleepStaged: sql<boolean>`coalesce(${dailyMetrics.data}->'sleepStages' @> '[{"stage":"Deep"}]' or ${dailyMetrics.data}->'sleepStages' @> '[{"stage":"REM"}]', false)`,
};

/** One spare day so every time zone's window is fully covered. */
const assessmentFrom = () => shiftIso(todayIso(), -(DRIFT_WINDOW_DAYS + 1));

/** An unknown kind (say, written by a newer deploy) reads as a generic error rather than breaking the page. */
const knownSyncError = <T extends { lastSyncError: string | null }>(user: T) => ({
  ...user,
  lastSyncError: user.lastSyncError === null || isSyncErrorKind(user.lastSyncError) ? user.lastSyncError : ("error" as const),
});

/**
 * Exactly what the owner's admin page shows about one user, for that user's own Settings page,
 * so nothing about them is visible to the owner that they can't see themselves.
 */
export async function loadUserAssessment(db: Db, userId: string): Promise<AdminUserRow | null> {
  const [user] = await db.select(USER_COLUMNS).from(users).where(eq(users.id, userId));
  if (!user) return null;
  const [days, sources] = await Promise.all([
    db.select(DAY_COLUMNS).from(dailyMetrics).where(and(eq(dailyMetrics.userId, userId), gte(dailyMetrics.date, assessmentFrom()))).orderBy(dailyMetrics.date),
    loadSources(db, userId).catch(() => [] as StoredSource[]),
  ]);
  return assessUser(knownSyncError(user) as AdminUserInput, days, Date.now(), sources);
}

/** Every registered user with sync state and a status, most concerning first. */
export async function loadAdminOverview(db: Db): Promise<AdminOverview> {
  const [userRows, dayRows, sourcesByUser] = await Promise.all([
    db.select(USER_COLUMNS).from(users),
    db.select(DAY_COLUMNS).from(dailyMetrics).where(gte(dailyMetrics.date, assessmentFrom())).orderBy(dailyMetrics.date),
    // Sources are extra detail; a missing table (migration not yet applied) must not break the page.
    loadAllSources(db).catch((err) => {
      console.error("Loading data sources failed:", err);
      return new Map<string, StoredSource[]>();
    }),
  ]);

  const byUser = new Map<string, AdminDay[]>();
  for (const day of dayRows) byUser.set(day.userId, [...(byUser.get(day.userId) ?? []), day]);
  const rows = userRows
    .map(knownSyncError)
    .map((user) => assessUser(user, byUser.get(user.id) ?? [], Date.now(), sourcesByUser.get(user.id) ?? []))
    .sort((a, b) => STATUS_ORDER[a.healthStatus] - STATUS_ORDER[b.healthStatus] || a.email.localeCompare(b.email));

  const count = (match: (u: AdminUserRow) => boolean) => rows.filter(match).length;
  const newest = (pick: (u: AdminUserRow) => Date | null) => {
    const times = rows.map((u) => pick(u)?.getTime() ?? 0).filter(Boolean);
    return times.length ? new Date(Math.max(...times)) : null;
  };
  const lastSyncAt = newest((u) => u.lastSyncedAt);
  const jobLastRanAt = newest((u) => u.lastSyncAttemptAt);
  // Before attempts were recorded, the newest success stands in for the last run.
  const lastRun = jobLastRanAt ?? lastSyncAt;
  const now = Date.now();
  const syncable = rows.filter((u) => u.hasRefreshToken);
  const jobStale = syncable.length > 0 && (lastRun ? now - lastRun.getTime() > STALE_SYNC_MS : syncable.every((u) => now - u.createdAt.getTime() > STALE_SYNC_MS));
  const nowIso = todayIso();
  return {
    users: rows,
    attention: count((u) => u.healthStatus === "attention"),
    watch: count((u) => u.healthStatus === "watch"),
    ok: count((u) => u.healthStatus === "ok"),
    notAssessed: count((u) => u.healthStatus === "limited" || u.healthStatus === "unknown"),
    syncIssues: count(hasSyncIssue),
    active: count((u) => u.lastDataDate !== null && daysBetween(u.lastDataDate, nowIso) <= ACTIVE_WITHIN_DAYS),
    lastSyncAt,
    jobLastRanAt,
    jobStale,
    appCredentialsRejected: rows.some((u) => u.lastSyncError === "app_credentials"),
  };
}
