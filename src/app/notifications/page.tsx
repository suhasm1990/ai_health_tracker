import type { Metadata } from "next";
import { NotificationsView } from "@/components/notifications/NotificationsView";
import { getAuthState } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { listNotifications, type InboxItem } from "@/lib/push/inbox";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Notifications | AI Health Tracker", robots: { index: false, follow: false } };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function NotificationsPage({ searchParams }: { searchParams: SearchParams }) {
  const [state, params] = await Promise.all([getAuthState(), searchParams]);
  const db = getDb();
  const userId = state.session?.user?.id;
  const signedIn = Boolean(db && userId && state.isAuthenticated && !state.isDemo);
  let items: InboxItem[] = [];
  let failed = false;
  if (signedIn && db && userId) {
    try {
      items = await listNotifications(db, userId);
    } catch (err) {
      console.error("Notifications: loading the inbox failed:", err);
      failed = true;
    }
  }
  const open = Array.isArray(params.open) ? params.open[0] : params.open;
  return <NotificationsView items={items} signedIn={signedIn} failed={failed} openId={open ?? null} />;
}
