import { getAuthState } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { errorResponse, json } from "@/lib/http";
import { listNotifications, markRead, unreadCount } from "@/lib/push/inbox";

async function account() {
  const state = await getAuthState();
  const db = getDb();
  const userId = state.session?.user?.id;
  return db && userId && state.isAuthenticated && !state.isDemo ? { db, userId } : null;
}

/** The signed-in user's notifications, newest first, with the unread count. `?count=true` returns only the count. */
export async function GET(request: Request) {
  const acct = await account();
  if (!acct) return json({ signedIn: false, items: [], unread: 0 });
  try {
    if (new URL(request.url).searchParams.get("count") === "true") return json({ signedIn: true, unread: await unreadCount(acct.db, acct.userId) });
    const items = await listNotifications(acct.db, acct.userId);
    return json({ signedIn: true, items, unread: items.filter((i) => !i.read).length });
  } catch (err) {
    return errorResponse(err, "Failed to load notifications");
  }
}

/** Body: { read: string[] } to mark those notifications read, or { read: "all" }. */
export async function POST(request: Request) {
  const acct = await account();
  if (!acct) return json({ error: "Not signed in" }, 401);
  const body = await request.json().catch(() => null);
  const read = body?.read;
  const ids = read === "all" ? "all" : Array.isArray(read) && read.length <= 100 && read.every((v: unknown) => typeof v === "string" && v.length <= 64) ? (read as string[]) : null;
  if (!ids) return json({ error: 'Send { "read": [ids] } or { "read": "all" }' }, 400);
  try {
    return json({ marked: await markRead(acct.db, acct.userId, ids) });
  } catch (err) {
    return errorResponse(err, "Failed to update notifications");
  }
}
