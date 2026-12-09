"use client";

import { ArrowLeft, Download, Eye, Loader2, Lock, MessageSquare, Ruler, ShieldAlert, Target, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { clearOfflineData } from "@/components/ServiceWorker";
import { ThemeToggle } from "@/components/ThemeToggle";
import { RemindersPanel } from "@/components/settings/RemindersPanel";
import { CHAT_TTL_DAYS, SLEEP_GOAL_RANGE, STEP_GOAL_RANGE, useAccountPreferences, usePreferences, type SyncStatus } from "@/lib/preferences";
import { targetBedtime } from "@/lib/settings/types";
import { clock12 } from "@/lib/push/messages";
import type { AuthStatus } from "@/lib/types";

export interface OwnerView {
  email: string;
  joinedAt: string;
  lastSyncedAt: string | null;
  syncProblem: string | null;
  healthStatus: "attention" | "watch" | "ok" | "limited" | "unknown";
  flags: { severity: "attention" | "watch"; message: string; longTerm: boolean }[];
  note: string | null;
  receives: string[];
  notReceived: string[];
  sources: string[];
}

interface SettingsViewProps {
  authStatus: AuthStatus;
  signedIn: boolean;
  hasDatabase: boolean;
  owner: OwnerView | null;
}

const STATUS_TEXT: Record<OwnerView["healthStatus"], string> = {
  attention: "Needs attention",
  watch: "Worth watching",
  ok: "Nothing unusual",
  limited: "Limited data to compare",
  unknown: "Not assessed yet",
};

const SYNC_TEXT: Record<SyncStatus, string> = {
  device: "Saved in this browser",
  account: "Saved to your account",
  saving: "Saving…",
  error: "Couldn't save to your account; kept in this browser",
};

const SLEEP_OPTIONS = Array.from({ length: (SLEEP_GOAL_RANGE.max - SLEEP_GOAL_RANGE.min) / 30 + 1 }, (_, i) => SLEEP_GOAL_RANGE.min + i * 30);
const hoursLabel = (m: number) => (m % 60 ? `${Math.floor(m / 60)}h 30m` : `${m / 60}h`);

const BTN = "inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors";
const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "never");

function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-3 border-t first:border-t-0 border-slate-200 dark:border-slate-800">
      <div>
        <div className="text-sm font-medium text-slate-900 dark:text-white">{label}</div>
        {hint && <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function DeleteData({ signedIn }: { signedIn: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/account", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: "DELETE" }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Deletion failed (${res.status})`);
      // Local copies go too: chat history, preferences and any offline cache.
      try {
        Object.keys(localStorage).filter((k) => k.startsWith("aht-") || k.startsWith("health-")).forEach((k) => localStorage.removeItem(k));
        await clearOfflineData();
      } catch {
        /* storage blocked: nothing to clear */
      }
      // A full reload, so nothing from the deleted session stays in memory.
      window.location.replace("/?deleted=true");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Deletion failed");
      setBusy(false);
    }
  };

  if (!signedIn) return <p className="text-sm text-slate-500 dark:text-slate-400">Nothing is stored for you: you aren&apos;t signed in.</p>;
  if (!confirming) {
    return (
      <button onClick={() => setConfirming(true)} className={`${BTN} border border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10`}>
        <Trash2 className="w-4 h-4" />
        Delete my data
      </button>
    );
  }
  return (
    <div className="space-y-3 rounded-xl border border-rose-500/40 bg-rose-500/5 p-4">
      <p className="text-sm text-slate-700 dark:text-slate-200">
        This permanently deletes your stored health history, workouts, entries you logged, goals, journal, settings, reminders, saved coach facts and sign-in token, revokes this
        app&apos;s access to your Google account, and signs you out. It can&apos;t be undone. Your data in Google Health is not touched.
      </p>
      <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300" htmlFor="confirm-delete">
        Type DELETE to confirm
      </label>
      <input id="confirm-delete" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" className="w-full sm:w-60 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
      {error && (
        <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button onClick={remove} disabled={typed !== "DELETE" || busy} className={`${BTN} bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white`}>
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          Delete everything
        </button>
        <button onClick={() => setConfirming(false)} disabled={busy} className={`${BTN} text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800`}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** Goals, units, chat history, export/delete, and what the app owner can see about you. */
export function SettingsView({ authStatus, signedIn, hasDatabase, owner }: SettingsViewProps) {
  const [prefs, setPrefs] = usePreferences();
  const sync = useAccountPreferences(signedIn);
  const [stepsDraft, setStepsDraft] = useState<string | null>(null);
  const canExport = signedIn && hasDatabase;

  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6 sm:py-10">
      <header className="space-y-2">
        <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-400 hover:underline">
          <ArrowLeft className="w-4 h-4" />
          Back to dashboard
        </Link>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Settings</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {signedIn ? `Signed in as ${authStatus.user?.email ?? "your Google account"}.` : "You're using demo mode. Display settings still apply."}
        </p>
      </header>

      <Panel>
        <PanelHeader icon={Target} iconClass="bg-emerald-500/10 text-emerald-600 border-emerald-500/20" title="Goals and units" subtitle={SYNC_TEXT[sync]} />
        <Row label="Daily step goal" hint={`Used for the step ring, charts and today's checklist (${STEP_GOAL_RANGE.min.toLocaleString()}–${STEP_GOAL_RANGE.max.toLocaleString()}).`}>
          <input
            type="number"
            inputMode="numeric"
            min={STEP_GOAL_RANGE.min}
            max={STEP_GOAL_RANGE.max}
            step={500}
            aria-label="Daily step goal"
            value={stepsDraft ?? prefs.stepsGoal}
            onChange={(e) => setStepsDraft(e.target.value)}
            onBlur={() => {
              if (stepsDraft !== null && Number(stepsDraft) > 0) setPrefs({ stepsGoal: Number(stepsDraft) });
              setStepsDraft(null);
            }}
            className="w-32 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm tabular-nums"
          />
        </Row>
        <Row label="Sleep goal" hint="Used for the sleep ring, sleep charts and your target bedtime.">
          <select
            aria-label="Sleep goal"
            value={prefs.sleepGoalMinutes}
            onChange={(e) => setPrefs({ sleepGoalMinutes: Number(e.target.value) })}
            className="w-32 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
          >
            {SLEEP_OPTIONS.map((m) => (
              <option key={m} value={m}>
                {hoursLabel(m)}
              </option>
            ))}
          </select>
        </Row>
        <Row label="Usual wake time" hint={`With your sleep goal, that means lights out by ${clock12(targetBedtime(prefs))}.`}>
          <input
            type="time"
            aria-label="Usual wake time"
            value={prefs.wakeTime}
            onChange={(e) => e.target.value && setPrefs({ wakeTime: e.target.value })}
            className="w-32 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm tabular-nums"
          />
        </Row>
        <Row label="Units" hint="Distance, weight and height on the dashboard, and new goals.">
          <div role="radiogroup" aria-label="Units" className="flex rounded-lg border border-slate-300 dark:border-slate-700 overflow-hidden text-sm">
            {(
              [
                ["metric", "km · kg"],
                ["imperial", "mi · lb"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                role="radio"
                aria-checked={prefs.units === value}
                onClick={() => setPrefs({ units: value })}
                className={`px-3 py-2 font-medium ${prefs.units === value ? "bg-emerald-600 text-white" : "text-slate-600 dark:text-slate-300"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </Row>
        <Row label="Appearance">
          <ThemeToggle />
        </Row>
        <p className="pt-2 text-xs text-slate-500 dark:text-slate-400">
          <Ruler className="inline w-3.5 h-3.5 mr-1 -mt-0.5" />
          {signedIn
            ? "These follow your Google account to any device you sign in on. The coach still assumes a 10,000-step goal and metric units unless you tell it otherwise."
            : "In demo mode these live in this browser only. The coach still assumes a 10,000-step goal and metric units unless you tell it otherwise."}
        </p>
      </Panel>

      <RemindersPanel signedIn={signedIn} />

      <Panel>
        <PanelHeader icon={MessageSquare} iconClass="bg-teal-500/10 text-teal-600 border-teal-500/20" title="Coach history" subtitle="Stored on this device only" />
        <Row label="Save conversations on this device" hint={`Kept for ${CHAT_TTL_DAYS} days, then removed. Turning this off deletes what's saved.`}>
          <input type="checkbox" checked={prefs.saveChatHistory} onChange={(e) => setPrefs({ saveChatHistory: e.target.checked })} aria-label="Save coach conversations on this device" className="w-5 h-5 accent-emerald-600" />
        </Row>
      </Panel>

      <Panel>
        <PanelHeader icon={Eye} iconClass="bg-indigo-500/10 text-indigo-600 border-indigo-500/20" title="What the app owner can see" subtitle="The same view the owner's admin page shows" />
        {!signedIn ? (
          <p className="text-sm text-slate-600 dark:text-slate-300">Nothing: in demo mode no account or health data is stored.</p>
        ) : !owner ? (
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {hasDatabase ? "Nothing yet: your first nightly sync hasn't been stored." : "Nothing: this server has no database, so nothing about you is stored."}
          </p>
        ) : (
          <div className="space-y-3 text-sm text-slate-700 dark:text-slate-200">
            <p>
              The owner sees your email ({owner.email}), that you joined on {date(owner.joinedAt)}, that your data last synced on {date(owner.lastSyncedAt)}
              {owner.syncProblem ? ` (sync issue: ${owner.syncProblem})` : ""}, and these automated checks:
            </p>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2">
              <div className="font-semibold">Status: {STATUS_TEXT[owner.healthStatus]}</div>
              {owner.flags.length ? (
                <ul className="space-y-1">
                  {owner.flags.map((f) => (
                    <li key={f.message} className="flex items-start gap-2">
                      <ShieldAlert className={`w-4 h-4 mt-0.5 shrink-0 ${f.severity === "attention" ? "text-rose-500" : "text-amber-500"}`} />
                      <span>
                        {f.message}
                        {f.longTerm ? " (long-term pattern)" : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-500 dark:text-slate-400">No flags right now.</p>
              )}
              {owner.note && <p className="text-xs text-slate-500 dark:text-slate-400">{owner.note}</p>}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Readings your devices send: {owner.receives.join(", ") || "none yet"}
              {owner.notReceived.length ? `; not received: ${owner.notReceived.join(", ")}` : ""}.
              {owner.sources.length ? ` Sources: ${owner.sources.join(", ")}.` : ""} These flags are automated, not a diagnosis. To stop the owner seeing anything, delete your data below.
            </p>
          </div>
        )}
      </Panel>

      <Panel>
        <PanelHeader icon={Lock} iconClass="bg-rose-500/10 text-rose-600 border-rose-500/20" title="Your data" subtitle="Export or delete everything stored about you" />
        <Row label="Download a copy" hint="Everything stored: daily summaries, workouts, entries you logged, goals, journal, settings, saved coach facts and data sources.">
          {canExport ? (
            <div className="flex gap-2">
              <a href="/api/account/export" className={`${BTN} bg-emerald-600 hover:bg-emerald-500 text-white`}>
                <Download className="w-4 h-4" />
                JSON
              </a>
              <a href="/api/account/export?format=csv" className={`${BTN} border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800`}>
                Daily CSV
              </a>
            </div>
          ) : (
            <span className="text-sm text-slate-500 dark:text-slate-400">{signedIn ? "Nothing stored on this server" : "Sign in to export"}</span>
          )}
        </Row>
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
          <DeleteData signedIn={signedIn} />
        </div>
        <p className="pt-3 text-xs text-slate-500 dark:text-slate-400">
          See the <Link href="/privacy" className="underline">privacy policy</Link> for what&apos;s stored and who it&apos;s shared with.
        </p>
      </Panel>
    </main>
  );
}
