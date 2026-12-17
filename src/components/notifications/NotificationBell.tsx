"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

/** Sent when the inbox marks messages read, so the bell's count drops without a reload. */
export const INBOX_READ_EVENT = "aht-inbox-read";

/** Link to the notifications inbox with the number of unread reminders. Signed-in accounts only. */
export function NotificationBell({ enabled, className = "" }: { enabled: boolean; className?: string }) {
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = () =>
      fetch("/api/notifications?count=true")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => !cancelled && d && setUnread(Number(d.unread) || 0))
        .catch(() => {});
    const onVisible = () => document.visibilityState === "visible" && load();
    load();
    window.addEventListener(INBOX_READ_EVENT, load);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.removeEventListener(INBOX_READ_EVENT, load);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled]);

  if (!enabled) return null;
  const label = unread > 0 ? `Notifications, ${unread} unread` : "Notifications";
  return (
    <Link href="/notifications" title={label} aria-label={label} className={`relative p-2 ${className}`}>
      <Bell className="w-4 h-4" />
      {unread > 0 && (
        <span className="absolute -top-1 -right-1 min-w-4.5 h-4.5 px-1 rounded-full bg-rose-600 text-white text-[11px] font-bold leading-4.5 text-center ring-2 ring-white dark:ring-slate-900">
          {unread > 9 ? "9+" : unread}
        </span>
      )}
    </Link>
  );
}
