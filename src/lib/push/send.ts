import { and, eq, inArray } from "drizzle-orm";
import { sendNotification, setVapidDetails, WebPushError } from "web-push";
import { pushSubscriptions, type Db } from "../db";
import { vapidConfig } from "./config";
import type { PushMessage } from "./messages";

/** Sends to every browser the user subscribed; drops subscriptions the push service says are gone. Returns how many got it. */
export async function sendToUser(db: Db, userId: string, message: PushMessage): Promise<number> {
  const vapid = vapidConfig();
  if (!vapid) return 0;
  setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);
  const subs = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  const gone: string[] = [];
  let delivered = 0;
  const payload = JSON.stringify(message);
  await Promise.all(
    subs.map(async (s) => {
      try {
        await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 60 * 60 * 2, urgency: "normal" });
        delivered++;
      } catch (err) {
        const status = err instanceof WebPushError ? err.statusCode : (err as { statusCode?: number })?.statusCode;
        if (status === 404 || status === 410) gone.push(s.endpoint);
        else console.warn("Push failed:", status ?? (err as Error)?.message);
      }
    })
  );
  if (gone.length) await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), inArray(pushSubscriptions.endpoint, gone)));
  return delivered;
}
