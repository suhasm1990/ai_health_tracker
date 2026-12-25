"use client";

import { CheckCircle2, CloudOff, RefreshCw } from "lucide-react";
import type { DataFreshness, PairedDevice } from "@/lib/types";
import { formatRelativeTime } from "@/lib/utils";

interface SyncSummaryProps {
  devices: PairedDevice[];
  /** When the dashboard last fetched metrics (epoch ms). */
  loadedAt: number | null;
  freshness: DataFreshness;
  isDemo: boolean;
}

/** One line on whether data is current: last fetch, today's sync, and any device that has gone quiet. */
export function SyncSummary({ devices, loadedAt, freshness, isDemo }: SyncSummaryProps) {
  const quiet = devices.filter((d) => d.silentDays !== undefined);
  const ok = freshness.syncedToday && quiet.length === 0;
  const Icon = ok ? CheckCircle2 : CloudOff;
  const parts = [
    isDemo ? "Sample data" : freshness.syncedToday ? "Today's data has synced" : "No sync from your devices yet today",
    devices.length ? `${devices.length} source${devices.length === 1 ? "" : "s"}` : "no devices found",
    quiet.length ? `${quiet.map((d) => d.displayName).join(", ")} quiet for ${Math.max(...quiet.map((d) => d.silentDays ?? 0))}+ days` : null,
  ].filter(Boolean);
  return (
    <div
      role="status"
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 rounded-full border text-sm ${
        ok ? "bg-emerald-500/5 border-emerald-500/20 text-slate-700 dark:text-slate-200" : "bg-amber-500/10 border-amber-500/30 text-amber-900 dark:text-amber-200"
      }`}
    >
      <Icon className={`w-4 h-4 shrink-0 ${ok ? "text-emerald-500" : "text-amber-600 dark:text-amber-400"}`} />
      <span className="font-semibold">Sync status</span>
      <span>{parts.join(" · ")}</span>
      {loadedAt !== null && (
        <span className="ml-auto inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400" suppressHydrationWarning>
          <RefreshCw className="w-3 h-3" />
          Updated {formatRelativeTime(new Date(loadedAt).toISOString()).toLowerCase()}
        </span>
      )}
    </div>
  );
}
