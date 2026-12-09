import { asc, eq } from "drizzle-orm";
import type { AuthState } from "./auth";
import { invalidateCache } from "./cache";
import { coachMemories, dailyMetrics, dataSources, goals, journalEntries, liveSnapshots, manualEntries, userSettings, users, workouts, type Db } from "./db";
import { decryptString } from "./session";

const REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";

/** Everything stored about one user, in one JSON document. Tokens are never included. */
export async function exportUserData(db: Db, userId: string) {
  const [user] = await db
    .select({ id: users.id, email: users.email, displayName: users.displayName, timeZone: users.timeZone, createdAt: users.createdAt, lastSyncedAt: users.lastSyncedAt })
    .from(users)
    .where(eq(users.id, userId));
  const [days, sessions, goalRows, memories, journal, sources, manual, settings] = await Promise.all([
    db.select({ date: dailyMetrics.date, data: dailyMetrics.data, readinessScore: dailyMetrics.readinessScore }).from(dailyMetrics).where(eq(dailyMetrics.userId, userId)).orderBy(asc(dailyMetrics.date)),
    db.select({ id: workouts.id, date: workouts.date, data: workouts.data }).from(workouts).where(eq(workouts.userId, userId)).orderBy(asc(workouts.date)),
    db.select({ id: goals.id, status: goals.status, data: goals.data, createdAt: goals.createdAt }).from(goals).where(eq(goals.userId, userId)).orderBy(asc(goals.createdAt)),
    db.select({ category: coachMemories.category, text: coachMemories.text, createdAt: coachMemories.createdAt }).from(coachMemories).where(eq(coachMemories.userId, userId)),
    db.select({ date: journalEntries.date, habit: journalEntries.habit, amount: journalEntries.amount, note: journalEntries.note }).from(journalEntries).where(eq(journalEntries.userId, userId)).orderBy(asc(journalEntries.date)),
    db
      .select({ name: dataSources.name, via: dataSources.via, kind: dataSources.kind, metrics: dataSources.metrics, firstSeenAt: dataSources.firstSeenAt, lastDataAt: dataSources.lastDataAt })
      .from(dataSources)
      .where(eq(dataSources.userId, userId)),
    db
      .select({ date: manualEntries.date, kind: manualEntries.kind, value: manualEntries.value, data: manualEntries.data, createdAt: manualEntries.createdAt })
      .from(manualEntries)
      .where(eq(manualEntries.userId, userId))
      .orderBy(asc(manualEntries.date))
      .catch(() => []),
    db.select({ data: userSettings.data }).from(userSettings).where(eq(userSettings.userId, userId)).catch(() => []),
  ]);
  return {
    exportedAt: new Date().toISOString(),
    user: user ?? null,
    dailyMetrics: days.map((d) => ({ ...d.data, readinessScore: d.readinessScore })),
    workouts: sessions.map((w) => ({ ...w.data, id: w.id, date: w.date })),
    goals: goalRows.map((g) => ({ ...g.data, status: g.status, createdAt: g.createdAt })),
    coachMemories: memories,
    journal,
    dataSources: sources,
    /** Entries the user typed in; weight in kg, workout minutes, water in ml, mood 1-5. */
    manualEntries: manual.map((m) => ({ date: m.date, kind: m.kind, value: m.value, ...m.data, createdAt: m.createdAt })),
    settings: settings[0]?.data ?? null,
  };
}

/** Daily metrics as CSV: one row per stored day, the columns most people chart. */
export function dailyMetricsCsv(days: { date: string; steps?: number; activeZoneMinutes?: number; caloriesBurned?: number; distanceKm?: number; restingHeartRate?: number | null; heartRateVariability?: number | null; sleepDurationMinutes?: number; sleepScore?: number; weightKg?: number | null; readinessScore: number | null }[]): string {
  const cols = ["date", "steps", "activeZoneMinutes", "caloriesBurned", "distanceKm", "restingHeartRate", "heartRateVariability", "sleepDurationMinutes", "sleepScore", "weightKg", "readinessScore"] as const;
  const cell = (v: unknown) => (v === null || v === undefined ? "" : String(v).replace(/[",\n]/g, " "));
  return [cols.join(","), ...days.map((d) => cols.map((c) => cell(d[c])).join(","))].join("\n") + "\n";
}

/** Asks Google to revoke the app's access. Best effort: deletion goes ahead even if Google is unreachable. */
async function revokeGoogleToken(token: string | null | undefined): Promise<boolean> {
  if (!token) return false;
  try {
    const res = await fetch(REVOKE_ENDPOINT, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }) });
    return res.ok;
  } catch (err) {
    console.error("Revoking the Google token failed:", err);
    return false;
  }
}

/**
 * Deletes every stored row for the user (all tables cascade from `users`) and revokes Google access,
 * using the stored refresh token when there is one, else the session's tokens.
 */
export async function deleteUserData(db: Db | null, state: AuthState): Promise<{ deletedRows: boolean; revoked: boolean }> {
  const userId = state.session?.user?.id;
  let storedToken: string | null = null;
  let deletedRows = false;
  if (db && userId) {
    const [row] = await db.select({ token: users.refreshTokenEnc }).from(users).where(eq(users.id, userId));
    storedToken = row?.token ? decryptString(row.token) : null;
    // Snapshots first in case an older schema lacks the cascade; the rest cascade from users.
    await db.delete(liveSnapshots).where(eq(liveSnapshots.userId, userId));
    const removed = await db.delete(users).where(eq(users.id, userId)).returning({ id: users.id });
    deletedRows = removed.length > 0;
  }
  const revoked = await revokeGoogleToken(storedToken ?? state.session?.refresh_token ?? state.session?.access_token);
  invalidateCache(`${state.scope}:`);
  return { deletedRows, revoked };
}
