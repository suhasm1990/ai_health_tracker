import crypto from "crypto";
import { getDb } from "@/lib/db";
import { errorResponse, json } from "@/lib/http";
import { sendDueReminders } from "@/lib/push/run";

/** Reads each user's wearable and may ask the model for a briefing; allow the platform maximum. */
export const maxDuration = 300;

const sameSecret = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Hourly: morning briefings and bedtime nudges that are due. Vercel Cron sends `Authorization: Bearer $CRON_SECRET`. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization");
  if (!secret || !auth || !sameSecret(auth, `Bearer ${secret}`)) return json({ error: "Unauthorized" }, 401);
  const db = getDb();
  if (!db) return json({ enabled: false, reason: "No database" });
  try {
    return json(await sendDueReminders(db));
  } catch (err) {
    return errorResponse(err, "Reminder run failed");
  }
}
