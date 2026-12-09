import { and, eq, gte, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { after } from "next/server";
import { getValidAccessToken, refreshAccessTokenOrThrow, type AuthState } from "./auth";
import { BASELINE_WINDOW_DAYS, MIN_STORED_BASELINE_DAYS, baselineFromDays, hasData } from "./baseline";
import { recordSources } from "./dataSources";
import { dailyMetrics, getDb, liveSnapshots, users, workouts, type Db } from "./db";
import { fetchDailyRange, type StoredWorkout } from "./health/metrics";
import { calculateReadiness } from "./readiness";
import { DRIFT_WINDOW_DAYS, wellnessSignals } from "./signals";
import { decryptString, encryptString } from "./session";
import { SyncError, classifySyncError, syncErrorDetail, type SyncErrorKind } from "./syncErrors";
import type { DailyMetricSummary, HealthMetricsPayload } from "./types";
import { shiftIso, todayIso } from "./utils";

/** Days fetched for a newly connected user: enough for the 3-month comparison. */
export const BACKFILL_DAYS = DRIFT_WINDOW_DAYS;
/** The nightly sync re-reads a few days so late device syncs still land. */
const SYNC_LOOKBACK_DAYS = 3;
const SYNC_CONCURRENCY = 4;
const DAY_MS = 86_400_000;
/** A live payload this recent is served to every instance and the AI coach without calling Google. */
const SNAPSHOT_TTL_MS = 5 * 60 * 1000;

// One backfill per user per process, however many dashboard loads arrive meanwhile.
const backfilling = new Set<string>();

/** Stored days in [fromIso, toIso), oldest first. */
export async function loadDays(db: Db, userId: string, fromIso: string, toIso: string): Promise<DailyMetricSummary[]> {
  const rows = await db
    .select({ data: dailyMetrics.data })
    .from(dailyMetrics)
    .where(and(eq(dailyMetrics.userId, userId), gte(dailyMetrics.date, fromIso), lt(dailyMetrics.date, toIso)))
    .orderBy(dailyMetrics.date);
  return rows.map((r) => r.data);
}

export interface TrendDay {
  day: DailyMetricSummary;
  readinessScore: number | null;
}

/** Stored days with their readiness, and workout durations, in [fromIso, toIso). */
export async function loadTrendData(db: Db, userId: string, fromIso: string, toIso: string) {
  const inRange = <T extends typeof dailyMetrics | typeof workouts>(t: T) => and(eq(t.userId, userId), gte(t.date, fromIso), lt(t.date, toIso));
  const [days, sessions] = await Promise.all([
    db.select({ day: dailyMetrics.data, readinessScore: dailyMetrics.readinessScore }).from(dailyMetrics).where(inRange(dailyMetrics)).orderBy(dailyMetrics.date),
    db.select({ date: workouts.date, minutes: workouts.durationMinutes }).from(workouts).where(inRange(workouts)),
  ]);
  return { days: days as TrendDay[], workouts: sessions };
}

/**
 * Upserts days and their workouts. Each day's readiness is scored against the
 * 30 days before it, drawn from `context` (already stored days) and the batch itself.
 */
export async function saveDays(db: Db, userId: string, days: DailyMetricSummary[], dayWorkouts: StoredWorkout[] = [], context: DailyMetricSummary[] = []) {
  if (!days.length) return;
  const byDate = new Map(context.map((d) => [d.date, d]));
  for (const d of days) byDate.set(d.date, d);
  const timeline = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));

  const rows = days.map((d) => {
    const prior = timeline.filter((p) => p.date < d.date && p.date >= shiftIso(d.date, -BASELINE_WINDOW_DAYS));
    const hasData = d.steps > 0 || d.sleepDurationMinutes > 0 || d.restingHeartRate !== null;
    const readiness = hasData ? calculateReadiness(d, prior.slice(-7), baselineFromDays(prior, d.date, BASELINE_WINDOW_DAYS, "stored")) : null;
    return {
      userId,
      date: d.date,
      steps: d.steps,
      activeZoneMinutes: d.activeZoneMinutes,
      caloriesBurned: d.caloriesBurned,
      distanceKm: d.distanceKm,
      restingHeartRate: d.restingHeartRate,
      heartRateVariability: d.heartRateVariability,
      sleepMinutes: d.sleepDurationMinutes,
      sleepScore: d.sleepScore,
      readinessScore: readiness?.sufficient ? readiness.score : null,
      data: d,
      updatedAt: new Date(),
    };
  });
  const excluded = (column: string) => sql.raw(`excluded.${column}`);
  await db
    .insert(dailyMetrics)
    .values(rows)
    .onConflictDoUpdate({
      target: [dailyMetrics.userId, dailyMetrics.date],
      set: {
        steps: excluded("steps"),
        activeZoneMinutes: excluded("active_zone_minutes"),
        caloriesBurned: excluded("calories_burned"),
        distanceKm: excluded("distance_km"),
        restingHeartRate: excluded("resting_heart_rate"),
        heartRateVariability: excluded("heart_rate_variability"),
        sleepMinutes: excluded("sleep_minutes"),
        sleepScore: excluded("sleep_score"),
        readinessScore: excluded("readiness_score"),
        data: excluded("data"),
        updatedAt: excluded("updated_at"),
      },
    });

  if (!dayWorkouts.length) return;
  // Each fetched day's workouts replace what is stored for it, so copies saved under older ids
  // or from another source never pile up. Days with nothing fetched are left as they are,
  // since a failed Google read also comes back empty.
  const dates = [...new Set(dayWorkouts.map((w) => w.date))];
  // A workout crossing midnight is listed on both days under one id; the later day's copy is kept.
  const byId = new Map([...dayWorkouts].sort((a, b) => a.date.localeCompare(b.date)).map((w) => [w.session.id, w]));
  await db.transaction(async (tx) => {
    await tx.delete(workouts).where(and(eq(workouts.userId, userId), inArray(workouts.date, dates)));
    await tx
      .insert(workouts)
      .values(
        [...byId.values()].map(({ date, session }) => ({
          userId,
          id: session.id,
          date,
          activityType: session.activityType,
          durationMinutes: session.durationMinutes,
          data: session,
          updatedAt: new Date(),
        }))
      )
      // The same workout may still be stored under a date outside this batch.
      .onConflictDoUpdate({
        target: [workouts.userId, workouts.id],
        set: {
          date: excluded("date"),
          activityType: excluded("activity_type"),
          durationMinutes: excluded("duration_minutes"),
          data: excluded("data"),
          updatedAt: excluded("updated_at"),
        },
      });
  });
}

/** Creates or refreshes the user row; stores the refresh token encrypted so the nightly sync can run without a session. */
export async function ensureUser(db: Db, state: AuthState, timeZone?: string) {
  const { session } = state;
  const id = session!.user!.id!;
  const refreshTokenEnc = session?.refresh_token ? encryptString(session.refresh_token) : undefined;
  const profile = {
    email: session?.user?.email ?? "",
    displayName: session?.user?.displayName ?? null,
    ...(timeZone ? { timeZone } : {}),
    ...(refreshTokenEnc ? { refreshTokenEnc } : {}),
  };
  const [row] = await db
    .insert(users)
    .values({ id, ...profile })
    .onConflictDoUpdate({ target: users.id, set: { ...profile, updatedAt: new Date() } })
    .returning({ backfilledAt: users.backfilledAt });
  return row;
}

async function backfill(db: Db, userId: string, token: string, timeZone?: string, days = BACKFILL_DAYS) {
  if (backfilling.has(userId)) return;
  backfilling.add(userId);
  try {
    const today = todayIso(timeZone);
    const start = shiftIso(today, -days);
    const [range, stored] = await Promise.all([fetchDailyRange(token, start, shiftIso(today, -1), timeZone), loadDays(db, userId, start, today)]);
    // A re-run backfill covers days already stored, so a failed fetch must not blank them; it is retried later.
    const { days: usable, failed } = usableDays(range.days, stored);
    if (failed) throw new SyncError("no_data", "Google Health returned no data for days that are already stored");
    await saveDays(db, userId, usable, range.workouts, stored);
    await recordSources(db, userId, token);
    await db.update(users).set({ backfilledAt: new Date(), ...syncSucceeded() }).where(eq(users.id, userId));
  } finally {
    backfilling.delete(userId);
  }
}

export interface StoredHistory {
  db: Db;
  userId: string;
  /** Stored days in the 90 days before today, oldest first. */
  days: DailyMetricSummary[];
  /** A live payload for today fetched within SNAPSHOT_TTL_MS, if any. */
  snapshot: HealthMetricsPayload | null;
}

/** Stored history for a live user, or null without a database. Errors degrade to null so the dashboard never fails on storage. */
export async function readStoredHistory(state: AuthState, today: string): Promise<StoredHistory | null> {
  const db = getDb();
  const userId = state.session?.user?.id;
  if (!db || !userId || state.isDemo) return null;
  try {
    const [days, snapshots] = await Promise.all([
      loadDays(db, userId, shiftIso(today, -DRIFT_WINDOW_DAYS), today),
      db
        .select({ payload: liveSnapshots.payload })
        .from(liveSnapshots)
        .where(
          and(
            eq(liveSnapshots.userId, userId),
            eq(liveSnapshots.date, today),
            gte(liveSnapshots.fetchedAt, new Date(Date.now() - SNAPSHOT_TTL_MS))
          )
        ),
    ]);
    return { db, userId, days, snapshot: snapshots[0]?.payload ?? null };
  } catch (err) {
    console.error("Loading stored history failed:", err);
    return null;
  }
}

/** Stored days with the live window laid over them (live wins for the same date), oldest first. */
export function longHistory(stored: DailyMetricSummary[], live: DailyMetricSummary[]): DailyMetricSummary[] {
  const byDate = new Map(stored.map((d) => [d.date, d]));
  for (const d of live) byDate.set(d.date, d);
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Completes a freshly fetched payload: swaps in the 30-day baseline once enough days
 * are stored, and after the response saves the days that came from Google, the
 * shared snapshot, and (on first sight) a 30-day backfill.
 */
export function finishLiveLoad(
  state: AuthState,
  stored: StoredHistory | null,
  payload: HealthMetricsPayload,
  fetchedDays: DailyMetricSummary[],
  timeZone?: string
): HealthMetricsPayload {
  if (!stored) return payload;
  const { db, userId, days } = stored;
  const today = payload.today.date;
  const baselineFrom = shiftIso(today, -BASELINE_WINDOW_DAYS);
  const baseline = baselineFromDays(days.filter((d) => d.date >= baselineFrom), today, BASELINE_WINDOW_DAYS, "stored");
  // Today joins the illness check only when its readings are its own, not carried over from an earlier night.
  const signalDays = payload.freshness.fallbackDate ? days : [...days, payload.today];
  const result: HealthMetricsPayload = {
    ...payload,
    ...(baseline.days >= MIN_STORED_BASELINE_DAYS && { baseline }),
    signals: wellnessSignals(signalDays, today),
    history: longHistory(days, payload.history7Days),
  };

  try {
    after(async () => {
      try {
        const user = await ensureUser(db, state, timeZone);
        await Promise.all([
          // Today is still in progress and may hold fallback readings, so only completed days are stored.
          saveDays(db, userId, fetchedDays.filter((d) => d.date < today), [], days),
          db
            .insert(liveSnapshots)
            .values({ userId, date: today, payload: result, fetchedAt: new Date() })
            .onConflictDoUpdate({
              target: [liveSnapshots.userId, liveSnapshots.date],
              set: { payload: sql.raw("excluded.payload"), fetchedAt: sql.raw("excluded.fetched_at") },
            }),
        ]);
        if (!user?.backfilledAt) {
          const token = await getValidAccessToken(state.session);
          if (token) await backfill(db, userId, token, timeZone);
        }
      } catch (err) {
        console.error("Saving health history failed:", err);
      }
    });
  } catch (err) {
    // after() is only available inside a request; nothing to persist otherwise.
    console.warn("Skipping history persistence outside a request:", err);
  }
  return result;
}

/** Columns set on a successful sync: a fresh timestamp and no leftover error. */
const syncSucceeded = () => ({ lastSyncedAt: new Date(), lastSyncError: null, lastSyncErrorAt: null, lastSyncErrorDetail: null });

/**
 * Google read failures come back as empty results, so an empty day never replaces a stored one.
 * `failed` means nothing came back for days that do have data, which is an outage rather than an idle device.
 */
export function usableDays(fetched: DailyMetricSummary[], stored: DailyMetricSummary[]) {
  const storedWithData = new Set(stored.filter(hasData).map((d) => d.date));
  const days = fetched.filter((d) => hasData(d) || !storedWithData.has(d.date));
  const failed = !fetched.some(hasData) && fetched.some((d) => storedWithData.has(d.date));
  return { days, failed };
}

/** Syncs one user; throws on failure, with a SyncError or TokenRequestError saying why. */
async function syncUser(db: Db, user: typeof users.$inferSelect): Promise<void> {
  const refreshToken = decryptString(user.refreshTokenEnc ?? undefined);
  if (!refreshToken) throw new SyncError("token_unreadable", "The stored refresh token could not be decrypted");
  const token = await refreshAccessTokenOrThrow(refreshToken);

  const timeZone = user.timeZone ?? undefined;
  if (!user.backfilledAt) {
    await backfill(db, user.id, token, timeZone);
    return;
  }
  // Cover any nights the cron missed, plus a few days for late device syncs.
  const missedDays = user.lastSyncedAt ? Math.ceil((Date.now() - user.lastSyncedAt.getTime()) / DAY_MS) : BACKFILL_DAYS;
  const lookback = Math.min(BACKFILL_DAYS, Math.max(SYNC_LOOKBACK_DAYS, missedDays + 1));
  const today = todayIso(timeZone);
  const start = shiftIso(today, -lookback);
  const [range, context] = await Promise.all([
    fetchDailyRange(token, start, shiftIso(today, -1), timeZone),
    loadDays(db, user.id, shiftIso(start, -BASELINE_WINDOW_DAYS), today),
  ]);
  const { days, failed } = usableDays(range.days, context);
  if (failed) throw new SyncError("no_data", `Google Health returned no data for the last ${lookback} days, though some are already stored`);
  await saveDays(db, user.id, days, range.workouts, context);
  await recordSources(db, user.id, token);
  await Promise.all([
    db.update(users).set(syncSucceeded()).where(eq(users.id, user.id)),
    // Snapshots only matter for the current day.
    db.delete(liveSnapshots).where(and(eq(liveSnapshots.userId, user.id), lt(liveSnapshots.date, shiftIso(today, -1)))),
  ]);
}

/** Bookkeeping writes must never stop the sync itself, so their failures are only logged. */
async function recordSync(db: Db, userId: string, set: Partial<typeof users.$inferInsert>) {
  try {
    await db.update(users).set(set).where(eq(users.id, userId));
  } catch (err) {
    console.error(`Recording sync state for user ${userId} failed:`, err);
  }
}

export interface SyncSummary {
  users: number;
  synced: number;
  failed: number;
  /** Failures by reason, e.g. { token_revoked: 2 }. */
  errors: Partial<Record<SyncErrorKind, number>>;
  skipped: boolean;
}

/** Nightly job: refreshes every user with a stored refresh token and saves their recent days. */
export async function syncAllUsers(): Promise<SyncSummary> {
  const db = getDb();
  if (!db) return { users: 0, synced: 0, failed: 0, errors: {}, skipped: true };

  const queue = await db.select().from(users).where(isNotNull(users.refreshTokenEnc));
  const total = queue.length;
  let synced = 0;
  let failed = 0;
  const errors: SyncSummary["errors"] = {};
  const worker = async () => {
    for (let user = queue.shift(); user; user = queue.shift()) {
      await recordSync(db, user.id, { lastSyncAttemptAt: new Date() });
      try {
        await syncUser(db, user);
        synced++;
      } catch (err) {
        const kind = classifySyncError(err);
        console.error(`Sync failed for user ${user.id} (${kind}):`, err);
        failed++;
        errors[kind] = (errors[kind] ?? 0) + 1;
        await recordSync(db, user.id, { lastSyncError: kind, lastSyncErrorAt: new Date(), lastSyncErrorDetail: syncErrorDetail(err) });
      }
    }
  };
  await Promise.all(Array.from({ length: SYNC_CONCURRENCY }, worker));
  return { users: total, synced, failed, errors, skipped: false };
}
