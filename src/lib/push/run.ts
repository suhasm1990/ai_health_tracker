import { and, eq, sql } from "drizzle-orm";
import { dailyMetrics, pushSubscriptions, users, userSettings, type Db } from "../db";
import { sanitizeSettings } from "../settings/types";
import { shiftIso } from "../utils";
import { vapidConfig } from "./config";
import { reminderMessage } from "./messages";
import { dueReminders } from "./schedule";
import { sendToUser } from "./send";

export interface ReminderRunResult {
  enabled: boolean;
  checked: number;
  sent: { morning: number; bedtime: number };
}

/** Sends every reminder that is due now, once per user, kind and local day. Meant to run hourly. */
export async function sendDueReminders(db: Db, now = new Date()): Promise<ReminderRunResult> {
  const result: ReminderRunResult = { enabled: Boolean(vapidConfig()), checked: 0, sent: { morning: 0, bedtime: 0 } };
  if (!result.enabled) return result;

  // Only users who turned a reminder on and have at least one subscribed browser.
  const rows = await db
    .select({ userId: userSettings.userId, data: userSettings.data, state: userSettings.reminderState, timeZone: users.timeZone })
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
    const settings = sanitizeSettings(row.data);
    const due = dueReminders(settings, row.state ?? {}, now, row.timeZone);
    if (!due.length) continue;
    const state = { ...(row.state ?? {}) };
    for (const reminder of due) {
      let yesterday: { steps: number } | null = null;
      if (reminder.kind === "morning") {
        const [day] = await db
          .select({ steps: dailyMetrics.steps })
          .from(dailyMetrics)
          .where(and(eq(dailyMetrics.userId, row.userId), eq(dailyMetrics.date, shiftIso(reminder.date, -1))));
        yesterday = day ?? null;
      }
      try {
        if ((await sendToUser(db, row.userId, reminderMessage(reminder.kind, settings, yesterday))) > 0) result.sent[reminder.kind]++;
      } catch (err) {
        console.warn("Reminder failed for a user:", (err as Error)?.message);
      }
      // Marked as handled even if no browser accepted it, so a broken subscription isn't retried all evening.
      state[reminder.kind] = reminder.date;
    }
    await db.update(userSettings).set({ reminderState: state }).where(eq(userSettings.userId, row.userId));
  }
  return result;
}
