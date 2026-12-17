import { randomUUID } from "node:crypto";
import { and, count, desc, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import { notifications, type Db } from "../db";
import type { PushMessage } from "./messages";

export type NotificationKind = "morning" | "bedtime" | "test";

export interface InboxItem {
  id: string;
  kind: string;
  title: string;
  body: string;
  /** The fuller text written for the app, when there is one. */
  detail: string | null;
  createdAt: string;
  read: boolean;
}

/** Notifications older than this are removed when a new one is stored. */
export const INBOX_KEEP_DAYS = 7;
/** The most the inbox lists at once. */
export const INBOX_LIMIT = 50;

/** The page a tapped notification opens: the inbox, with that message open. */
export const inboxUrl = (id: string) => `/notifications?open=${encodeURIComponent(id)}`;

/**
 * Saves a notification before it is pushed and points its tap at the saved copy, so the full
 * text is always readable in the app. Old entries are pruned on the way.
 */
export async function recordNotification(db: Db, userId: string, kind: NotificationKind, message: PushMessage, now = new Date()): Promise<PushMessage> {
  const id = randomUUID();
  await db.insert(notifications).values({ id, userId, kind, title: message.title, body: message.body, detail: message.detail ?? null, createdAt: now });
  await db.delete(notifications).where(and(eq(notifications.userId, userId), lt(notifications.createdAt, keepFrom(now))));
  // The detail stays in the inbox; push payloads are small and lock screens cut text short.
  const pushed: PushMessage = { title: message.title, body: message.body, tag: message.tag, url: inboxUrl(id) };
  return pushed;
}

/** The oldest time still shown; older rows are deleted with the next reminder. */
const keepFrom = (now: Date) => new Date(now.getTime() - INBOX_KEEP_DAYS * 86_400_000);

/** Newest first, from the last INBOX_KEEP_DAYS days. */
export async function listNotifications(db: Db, userId: string, limit = INBOX_LIMIT, now = new Date()): Promise<InboxItem[]> {
  const rows = await db.select().from(notifications).where(and(eq(notifications.userId, userId), gte(notifications.createdAt, keepFrom(now)))).orderBy(desc(notifications.createdAt)).limit(limit);
  return rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, detail: r.detail, createdAt: r.createdAt.toISOString(), read: r.readAt !== null }));
}

export async function unreadCount(db: Db, userId: string, now = new Date()): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt), gte(notifications.createdAt, keepFrom(now))));
  return Number(row?.n ?? 0);
}

/** Marks the given notifications read, or all of them when `ids` is "all". Returns how many changed. */
export async function markRead(db: Db, userId: string, ids: string[] | "all", now = new Date()): Promise<number> {
  if (ids !== "all" && ids.length === 0) return 0;
  const scope = ids === "all" ? eq(notifications.userId, userId) : and(eq(notifications.userId, userId), inArray(notifications.id, ids));
  const changed = await db
    .update(notifications)
    .set({ readAt: now })
    .where(and(scope, isNull(notifications.readAt)))
    .returning({ id: notifications.id });
  return changed.length;
}
