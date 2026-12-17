"use client";

import { ArrowLeft, Bell, BellOff, Moon, Sun } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { INBOX_READ_EVENT } from "@/components/notifications/NotificationBell";
import { Panel } from "@/components/ui/Panel";
import type { InboxItem } from "@/lib/push/inbox";

interface NotificationsViewProps {
  items: InboxItem[];
  signedIn: boolean;
  failed: boolean;
  /** The notification that was tapped, shown highlighted at the top of the screen. */
  openId: string | null;
}

const KIND = {
  morning: { label: "Morning briefing", icon: Sun, chip: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20" },
  bedtime: { label: "Bedtime reminder", icon: Moon, chip: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 border-indigo-500/20" },
  test: { label: "Test reminder", icon: Bell, chip: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20" },
} as const;

const kindOf = (kind: string) => KIND[kind as keyof typeof KIND] ?? KIND.test;

function when(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return `Today, ${time}`;
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday, ${time}`;
  return `${d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
}

function Item({ item, open }: { item: InboxItem; open: boolean }) {
  const ref = useRef<HTMLLIElement>(null);
  const { label, icon: Icon, chip } = kindOf(item.kind);
  useEffect(() => {
    if (open) ref.current?.scrollIntoView({ block: "center" });
  }, [open]);
  return (
    <li
      ref={ref}
      id={`n-${item.id}`}
      className={`rounded-2xl border p-4 sm:p-5 transition-colors ${
        open
          ? "border-emerald-500/60 bg-emerald-50 dark:bg-emerald-500/10 ring-2 ring-emerald-500/30"
          : "border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60"
      }`}
    >
      <div className="flex items-start gap-3">
        <div className={`p-2 rounded-xl border shrink-0 ${chip}`}>
          <Icon className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-medium">{label}</span>
            <span aria-hidden>·</span>
            <time dateTime={item.createdAt} suppressHydrationWarning>
              {when(item.createdAt)}
            </time>
            {!item.read && <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-semibold text-white">New</span>}
          </div>
          <h2 className="mt-1 text-base font-semibold text-slate-900 dark:text-white">{item.title}</h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-line">{item.body}</p>
          {item.detail && (
            <ul className="mt-3 space-y-1.5 border-t border-slate-200 dark:border-slate-800 pt-3">
              {item.detail.split("\n").map((line, i) => (
                <li key={i} className="flex gap-2 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                  <span aria-hidden className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </li>
  );
}

/** Every reminder the app sent, in full; the one that was tapped is highlighted. */
export function NotificationsView({ items, signedIn, failed, openId }: NotificationsViewProps) {
  const hasUnread = items.some((i) => !i.read);

  // Seeing the inbox counts as reading it. The "New" labels stay until the next visit.
  useEffect(() => {
    if (!hasUnread) return;
    fetch("/api/notifications", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ read: "all" }) })
      .then(() => window.dispatchEvent(new Event(INBOX_READ_EVENT)))
      .catch(() => {});
  }, [hasUnread]);

  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6 sm:py-10">
      <header className="space-y-2">
        <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-400 hover:underline">
          <ArrowLeft className="w-4 h-4" />
          Back to dashboard
        </Link>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Notifications</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">Your morning briefings and bedtime reminders, kept here for 60 days.</p>
      </header>

      {!signedIn ? (
        <Panel>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Sign in with Google to see your reminders here.{" "}
            <Link href="/connect" className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline">
              Connect Google
            </Link>
          </p>
        </Panel>
      ) : failed ? (
        <Panel>
          <p className="text-sm text-rose-600 dark:text-rose-400">Your notifications couldn&apos;t be loaded. Try again in a moment.</p>
        </Panel>
      ) : items.length === 0 ? (
        <Panel className="text-center py-10">
          <BellOff className="mx-auto w-8 h-8 text-slate-400" />
          <p className="mt-3 text-sm font-medium text-slate-900 dark:text-white">No notifications yet</p>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Reminders you get from now on will show up here.{" "}
            <Link href="/settings" className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline">
              Reminder settings
            </Link>
          </p>
        </Panel>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <Item key={item.id} item={item} open={item.id === openId} />
          ))}
        </ul>
      )}
    </main>
  );
}
