import { and, eq, sql } from "drizzle-orm";
import { refreshAccessTokenOrThrow, type AuthState } from "../auth";
import { buildDayPlan, parseClock } from "../coach/dayPlan";
import { wakeOn, type CachedRoutine } from "../coach/routine";
import { routineFromMemories } from "../coach/routineLoader";
import { coachStore } from "../coach/store";
import { dailyMetrics, pushSubscriptions, users, userSettings, type Db } from "../db";
import { loadGoals } from "../goals/service";
import { getAllHealthMetrics } from "../health";
import * as api from "../health/client";
import { wakeUpOn } from "../health/sleep";
import { decryptString } from "../session";
import { minutesClock, sanitizeSettings, type ReminderState } from "../settings/types";
import { shiftIso } from "../utils";
import { basicMorningMessage, bedtimeMessage, eveningFacts, morningFacts, writeEveningReminder, writeMorningBriefing } from "./briefing";
import { vapidConfig } from "./config";
import type { PushMessage } from "./messages";
import { awakeAfter, bedtimeNudgeDue, eveningWindow, localClock, morningWindow, settingsBedtime } from "./schedule";
import { deliverToUser } from "./send";

export interface ReminderRunResult {
  enabled: boolean;
  checked: number;
  sent: { morning: number; bedtime: number };
  /** Morning briefings sent because a wake-up synced, versus at the fallback time. */
  wakeDetected: number;
  /** Reminders the model wrote, morning and bedtime (the rest used the plan's own words). */
  written: number;
}

/** A planned bedtime is worked out again once the nudge is this close, to catch the day's training. */
const REPLAN_WITHIN_MINUTES = 120;
/** Sleep sessions read to spot this morning's wake-up. */
const SLEEP_POINTS = 5;

type Row = {
  userId: string;
  data: unknown;
  state: ReminderState | null;
  timeZone: string | null;
  email: string;
  displayName: string | null;
  refreshTokenEnc: string | null;
};

/**
 * Signs in as the user from their stored refresh token, the way the nightly sync does, so the
 * reminder sees the same live data and plan as the dashboard. Null when there is no usable token.
 */
async function signIn(row: Row): Promise<AuthState | null> {
  const refreshToken = decryptString(row.refreshTokenEnc ?? undefined);
  if (!refreshToken) return null;
  try {
    const accessToken = await refreshAccessTokenOrThrow(refreshToken);
    return {
      // The user's own name and email go along so storing the fetched days leaves their profile as it is.
      session: { access_token: accessToken, refresh_token: refreshToken, expires_at: Date.now() + 50 * 60_000, user: { id: row.userId, email: row.email, displayName: row.displayName ?? undefined } },
      isAuthenticated: true,
      isDemo: false,
      scope: row.userId,
    };
  } catch (err) {
    console.warn("Reminders: could not refresh a user's Google sign-in:", (err as Error)?.message);
    return null;
  }
}

/**
 * Today's plan exactly as the dashboard builds it, for the user's local `date`, with tonight's
 * bedtime worked back from tomorrow's wake-up when the user told the coach one for that weekday.
 * `cachedRoutine` is the routine last read from their memories; the one used comes back as `routine`.
 */
async function planFor(state: AuthState, date: string, timeZone: string | undefined, hour: number, fresh: boolean, cachedRoutine?: CachedRoutine) {
  const yesterday = shiftIso(date, -1);
  const store = coachStore(state, timeZone);
  const [payload, goals, journal, memories] = await Promise.all([
    getAllHealthMetrics({ clientDate: date, clientTz: timeZone, forceRefresh: fresh }, state),
    loadGoals({ state, clientDate: date, clientTz: timeZone }).catch(() => null),
    store.journal(yesterday).catch(() => []),
    store.memories().catch(() => []),
  ]);
  const habitsYesterday = journal.filter((e) => e.date === yesterday).map((e) => e.habit);
  const habitsToday = journal.filter((e) => e.date === date).map((e) => e.habit);
  const texts = memories.map((m) => m.text);
  const routine = texts.length ? await routineFromMemories(texts, cachedRoutine) : null;
  const plan = buildDayPlan({
    today: payload.today,
    history: payload.history7Days,
    baseline: payload.baseline,
    signals: payload.signals,
    goals: goals?.goals,
    todayWorkouts: payload.todayWorkouts,
    hour,
    loggedYesterday: habitsYesterday,
    wakeTomorrow: wakeOn(routine, shiftIso(date, 1)),
  });
  return { payload, plan, habitsYesterday, habitsToday, memories: texts, routine };
}

/**
 * Sends every reminder that is due now, once per user, kind and local day. Meant to run hourly.
 * The morning briefing waits for last night's sleep to sync and for steps after it (the user is up,
 * not just stirring mid-night), up to two hours past the usual wake time; the bedtime nudge follows the bedtime on the user's Today plan.
 */
export async function sendDueReminders(db: Db, now = new Date()): Promise<ReminderRunResult> {
  const result: ReminderRunResult = { enabled: Boolean(vapidConfig()), checked: 0, sent: { morning: 0, bedtime: 0 }, wakeDetected: 0, written: 0 };
  if (!result.enabled) return result;

  // Only users who turned a reminder on and have at least one subscribed browser.
  const rows: Row[] = await db
    .select({
      userId: userSettings.userId,
      data: userSettings.data,
      state: userSettings.reminderState,
      timeZone: users.timeZone,
      email: users.email,
      displayName: users.displayName,
      refreshTokenEnc: users.refreshTokenEnc,
    })
    .from(userSettings)
    .innerJoin(users, eq(users.id, userSettings.userId))
    .where(
      and(
        sql`(${userSettings.data}->'reminders'->>'morning' = 'true' or ${userSettings.data}->'reminders'->>'bedtime' = 'true')`,
        sql`exists (select 1 from ${pushSubscriptions} where ${pushSubscriptions.userId} = ${userSettings.userId})`
      )
    );

  for (const row of rows) {
    result.checked++;
    try {
      await remindUser(db, row, now, result);
    } catch (err) {
      console.warn("Reminders failed for a user:", (err as Error)?.message);
    }
  }
  return result;
}

/** Steps walked between `start` and `now`, or null when the wearable's steps could not be read. */
async function stepsSince(token: string, start: Date, now: Date): Promise<number | null> {
  if (start >= now) return 0;
  const rollup = await api.hourlyRollup(token, "steps", start, now);
  if (!rollup) return null;
  return (rollup.rollupDataPoints ?? []).reduce((sum, pt) => sum + Number(pt.steps?.countSum ?? 0), 0);
}

async function remindUser(db: Db, row: Row, now: Date, result: ReminderRunResult) {
  const settings = sanitizeSettings(row.data);
  const before: ReminderState = row.state ?? {};
  const state: ReminderState = { ...before };
  const timeZone = row.timeZone ?? undefined;
  const hour = Math.floor(localClock(now, timeZone).minutes / 60);
  let auth: AuthState | null | undefined;
  const signedIn = async () => (auth === undefined ? (auth = await signIn(row)) : auth);

  const send = async (kind: "morning" | "bedtime", date: string, message: PushMessage) => {
    try {
      if ((await deliverToUser(db, row.userId, kind, message)) > 0) result.sent[kind]++;
    } catch (err) {
      console.warn(`Sending the ${kind} reminder failed:`, (err as Error)?.message);
    }
    // Marked as handled even if no browser accepted it, so a broken subscription isn't retried all day.
    state[kind] = date;
  };

  const morning = morningWindow(settings, before, now, timeZone);
  if (morning) {
    const session = await signedIn();
    const token = session?.session?.access_token;
    const sleep = token ? await api.listDataPoints(token, "sleep", SLEEP_POINTS) : null;
    const sessionEnd = sleep ? wakeUpOn(sleep.dataPoints ?? [], morning.date, timeZone) : null;
    // An ended session can be a night split by a brief awakening, so wait until the user is on their feet.
    const wokeAt = token && sessionEnd && awakeAfter(sessionEnd, await stepsSince(token, sessionEnd, now), now) ? sessionEnd : null;
    if (wokeAt || morning.fallbackDue) {
      if (wokeAt) result.wakeDetected++;
      await send("morning", morning.date, await morningMessage(db, row, session, morning.date, timeZone, hour, wokeAt, result, state));
    }
  }

  const evening = eveningWindow(settings, before, now, timeZone);
  if (evening) {
    const known = before.plannedBedtime?.date === evening.date ? before.plannedBedtime.at : null;
    // Reading the wearable every hour from 5 PM is wasteful: re-plan only on the first run and near the nudge.
    if (!known || bedtimeNudgeDue(known, now, timeZone, REPLAN_WITHIN_MINUTES)) {
      const session = await signedIn();
      const day = session ? await planFor(session, evening.date, timeZone, hour, false, before.routine).catch(() => null) : null;
      if (day?.routine) state.routine = day.routine;
      const sleepPlan = day?.plan.sleep ?? null;
      const planned = sleepPlan ? parseClock(sleepPlan.bedtime) : null;
      const bedtime = planned === null ? settingsBedtime(settings) : minutesClock(planned);
      state.plannedBedtime = { date: evening.date, at: bedtime };
      if (bedtimeNudgeDue(bedtime, now, timeZone)) {
        await send("bedtime", evening.date, await eveningMessage(day && planned !== null ? day : null, evening.date, settings, result));
      }
    }
  }

  if (JSON.stringify(state) !== JSON.stringify(before)) {
    await db.update(userSettings).set({ reminderState: state }).where(eq(userSettings.userId, row.userId));
  }
}

/** Tonight's nudge, written by the model from today's and the previous days' data when the plan could be read. */
async function eveningMessage(
  day: Awaited<ReturnType<typeof planFor>> | null,
  date: string,
  settings: ReturnType<typeof sanitizeSettings>,
  result: ReminderRunResult
): Promise<PushMessage> {
  const sleep = day?.plan.sleep;
  if (!day || !sleep) return bedtimeMessage(null, settings);
  const facts = eveningFacts({ date, payload: day.payload, plan: day.plan, habitsToday: day.habitsToday, memories: day.memories });
  if (!facts) return bedtimeMessage(sleep, settings);
  const message = await writeEveningReminder(facts, settings, sleep);
  if (message.byModel) result.written++;
  return { title: message.title, body: message.body, url: message.url, tag: message.tag, ...(message.detail && { detail: message.detail }) };
}

async function morningMessage(
  db: Db,
  row: Row,
  session: AuthState | null,
  date: string,
  timeZone: string | undefined,
  hour: number,
  wokeAt: Date | null,
  result: ReminderRunResult,
  state: ReminderState
): Promise<PushMessage> {
  if (session) {
    try {
      const { payload, plan, habitsYesterday, memories, routine } = await planFor(session, date, timeZone, hour, true, state.routine);
      if (routine) state.routine = routine;
      const message = await writeMorningBriefing(morningFacts({ date, payload, plan, wokeAt, habitsYesterday, memories }));
      if (message.byModel) result.written++;
      return { title: message.title, body: message.body, url: message.url, tag: message.tag, ...(message.detail && { detail: message.detail }) };
    } catch (err) {
      console.warn("Morning briefing: reading the day failed, sending the basic one:", (err as Error)?.message);
    }
  }
  const [day] = await db
    .select({ steps: dailyMetrics.steps })
    .from(dailyMetrics)
    .where(and(eq(dailyMetrics.userId, row.userId), eq(dailyMetrics.date, shiftIso(date, -1))));
  return basicMorningMessage(day ?? null);
}

