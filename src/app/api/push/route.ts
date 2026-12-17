import { and, eq } from "drizzle-orm";
import { getAuthState } from "@/lib/auth";
import { getDb, pushSubscriptions } from "@/lib/db";
import { ensureUser } from "@/lib/history";
import { errorResponse, json } from "@/lib/http";
import { vapidConfig } from "@/lib/push/config";
import { TEST_MESSAGE } from "@/lib/push/messages";
import { deliverToUser } from "@/lib/push/send";

const MAX_SUBSCRIPTIONS = 10;

async function account() {
  const state = await getAuthState();
  const db = getDb();
  const userId = state.session?.user?.id;
  return db && userId && state.isAuthenticated && !state.isDemo ? { state, db, userId } : null;
}

const validEndpoint = (v: unknown): v is string => {
  if (typeof v !== "string" || v.length > 1000) return false;
  try {
    return new URL(v).protocol === "https:";
  } catch {
    return false;
  }
};

/** Whether reminders can work here, the key browsers need to subscribe, and whether this browser is subscribed. */
export async function GET(request: Request) {
  const vapid = vapidConfig();
  const acct = await account();
  const endpoint = new URL(request.url).searchParams.get("endpoint");
  let subscribed = false;
  if (acct && validEndpoint(endpoint)) {
    const rows = await acct.db
      .select({ endpoint: pushSubscriptions.endpoint })
      .from(pushSubscriptions)
      .where(and(eq(pushSubscriptions.userId, acct.userId), eq(pushSubscriptions.endpoint, endpoint)))
      .catch(() => []);
    subscribed = rows.length > 0;
  }
  return json({ publicKey: vapid?.publicKey ?? null, available: Boolean(vapid && acct), signedIn: Boolean(acct), subscribed });
}

/** Body: { subscription: PushSubscriptionJSON } to subscribe this browser, or { action: "test" } to send a test. */
export async function POST(request: Request) {
  const acct = await account();
  if (!acct) return json({ error: "Sign in with Google to turn on reminders" }, 401);
  if (!vapidConfig()) return json({ error: "Reminders aren't set up on this server" }, 503);
  const body = await request.json().catch(() => null);
  try {
    if (body?.action === "test") return json({ delivered: await deliverToUser(acct.db, acct.userId, "test", TEST_MESSAGE) });
    const sub = body?.subscription;
    const p256dh = sub?.keys?.p256dh;
    const auth = sub?.keys?.auth;
    if (!validEndpoint(sub?.endpoint) || typeof p256dh !== "string" || typeof auth !== "string" || p256dh.length > 200 || auth.length > 100) {
      return json({ error: "Invalid subscription" }, 400);
    }
    const tz = typeof body?.tz === "string" && body.tz.length <= 64 ? body.tz : undefined;
    await ensureUser(acct.db, acct.state, tz);
    const existing = await acct.db.select({ endpoint: pushSubscriptions.endpoint }).from(pushSubscriptions).where(eq(pushSubscriptions.userId, acct.userId));
    if (existing.length >= MAX_SUBSCRIPTIONS && !existing.some((e) => e.endpoint === sub.endpoint)) return json({ error: "Too many devices have reminders on; turn them off on one first" }, 409);
    await acct.db
      .insert(pushSubscriptions)
      .values({ endpoint: sub.endpoint, userId: acct.userId, p256dh, auth })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId: acct.userId, p256dh, auth } });
    return json({ subscribed: true });
  } catch (err) {
    return errorResponse(err, "Failed to turn on reminders");
  }
}

/** Body: { endpoint } — stops reminders on that browser. */
export async function DELETE(request: Request) {
  const acct = await account();
  if (!acct) return json({ error: "Not signed in" }, 401);
  const body = await request.json().catch(() => null);
  if (!validEndpoint(body?.endpoint)) return json({ error: "Missing endpoint" }, 400);
  try {
    await acct.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, acct.userId), eq(pushSubscriptions.endpoint, body.endpoint)));
    return json({ removed: true });
  } catch (err) {
    return errorResponse(err, "Failed to turn off reminders");
  }
}
