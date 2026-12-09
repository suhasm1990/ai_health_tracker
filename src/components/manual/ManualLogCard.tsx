"use client";

import { Droplet, Dumbbell, Hand, Loader2, Plus, Scale, Smile, X, type LucideIcon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import type { ManualPayload } from "@/hooks/useManualEntries";
import { kgFrom, usePreferences } from "@/lib/preferences";
import { describeEntry, MANUAL_BACKFILL_DAYS, MOODS, WORKOUT_TYPES, type ManualEntry, type ManualKind } from "@/lib/manual/types";
import { formatShortDate, shiftIso } from "@/lib/utils";

const KINDS: { kind: ManualKind; label: string; icon: LucideIcon; tint: string }[] = [
  { kind: "weight", label: "Weight", icon: Scale, tint: "text-indigo-600 dark:text-indigo-400" },
  { kind: "workout", label: "Workout", icon: Dumbbell, tint: "text-orange-600 dark:text-orange-400" },
  { kind: "water", label: "Water", icon: Droplet, tint: "text-sky-600 dark:text-sky-400" },
  { kind: "mood", label: "Mood", icon: Smile, tint: "text-amber-600 dark:text-amber-400" },
];
const ICON: Record<ManualKind, (typeof KINDS)[number]> = Object.fromEntries(KINDS.map((k) => [k.kind, k])) as Record<ManualKind, (typeof KINDS)[number]>;

const INPUT = "w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm";
const LABEL = "block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1";
const ML_PER_FL_OZ = 29.5735;
const KM_PER_MILE = 1.609344;

interface ManualLogCardProps {
  data: ManualPayload | null;
  error: string | null;
  onAdd: (entry: Record<string, unknown>) => Promise<void>;
  onRemove: (id: string) => void;
}

function EntryForm({ kind, today, onSave, onCancel }: { kind: ManualKind; today: string; onSave: (entry: Record<string, unknown>) => Promise<void>; onCancel: () => void }) {
  const [{ units }] = usePreferences();
  const imperial = units === "imperial";
  const [date, setDate] = useState(today);
  const [value, setValue] = useState(kind === "mood" ? "4" : "");
  const [activity, setActivity] = useState<string>("Run");
  const [distance, setDistance] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const n = Number(value);
    if (!value || !Number.isFinite(n) || n <= 0) return setError("Enter a number.");
    // Stored in metric; converted here so the server never guesses units.
    const stored = kind === "weight" ? kgFrom(n, units) : kind === "water" && imperial ? n * ML_PER_FL_OZ : n;
    const km = distance ? (imperial ? Number(distance) * KM_PER_MILE : Number(distance)) : undefined;
    setBusy(true);
    setError(null);
    try {
      await onSave({ kind, value: stored, date, note: note || undefined, ...(kind === "workout" ? { activity, distanceKm: km } : {}) });
      onCancel();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
      setBusy(false);
    }
  };

  const unit = kind === "weight" ? (imperial ? "lb" : "kg") : kind === "water" ? (imperial ? "fl oz" : "ml") : kind === "workout" ? "minutes" : "";
  return (
    <form onSubmit={submit} className="mt-3 rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-3">
      <div className="grid grid-cols-2 gap-3">
        {kind === "workout" && (
          <div>
            <label className={LABEL} htmlFor="manual-activity">Activity</label>
            <select id="manual-activity" value={activity} onChange={(e) => setActivity(e.target.value)} className={INPUT}>
              {WORKOUT_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
        )}
        {kind === "mood" ? (
          <div className="col-span-2">
            <span className={LABEL} id="manual-mood">How do you feel?</span>
            <div role="radiogroup" aria-labelledby="manual-mood" className="flex flex-wrap gap-1.5">
              {MOODS.map((m, i) => (
                <button
                  type="button"
                  key={m}
                  role="radio"
                  aria-checked={value === String(i + 1)}
                  onClick={() => setValue(String(i + 1))}
                  className={`px-3 py-2 rounded-lg text-sm font-medium border ${value === String(i + 1) ? "bg-amber-500 border-amber-500 text-white" : "border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300"}`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div>
            <label className={LABEL} htmlFor="manual-value">
              {kind === "workout" ? "Duration" : kind === "weight" ? "Weight" : "Amount"} ({unit})
            </label>
            <input id="manual-value" type="number" inputMode="decimal" step="any" min="0" value={value} onChange={(e) => setValue(e.target.value)} className={`${INPUT} tabular-nums`} autoFocus />
          </div>
        )}
        {kind === "workout" && (
          <div>
            <label className={LABEL} htmlFor="manual-distance">Distance ({imperial ? "mi" : "km"}, optional)</label>
            <input id="manual-distance" type="number" inputMode="decimal" step="any" min="0" value={distance} onChange={(e) => setDistance(e.target.value)} className={`${INPUT} tabular-nums`} />
          </div>
        )}
        <div>
          <label className={LABEL} htmlFor="manual-date">Date</label>
          <input id="manual-date" type="date" value={date} min={shiftIso(today, -MANUAL_BACKFILL_DAYS)} max={today} onChange={(e) => setDate(e.target.value)} className={INPUT} />
        </div>
        <div className={kind === "workout" ? "col-span-2" : ""}>
          <label className={LABEL} htmlFor="manual-note">Note (optional)</label>
          <input id="manual-note" maxLength={140} value={note} onChange={(e) => setNote(e.target.value)} className={INPUT} placeholder={kind === "workout" ? "e.g. watch was charging" : ""} />
        </div>
      </div>
      {error && (
        <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-semibold">
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          Save
        </button>
        <button type="button" onClick={onCancel} className="px-4 py-2 rounded-lg text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
          Cancel
        </button>
      </div>
    </form>
  );
}

function EntryRow({ entry, onRemove }: { entry: ManualEntry; onRemove: (id: string) => void }) {
  const [{ units }] = usePreferences();
  const { icon: Icon, tint, label } = ICON[entry.kind];
  return (
    <li className="flex items-center gap-3 py-2 border-t first:border-t-0 border-slate-200 dark:border-slate-800">
      <Icon className={`w-4 h-4 shrink-0 ${tint}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="text-sm text-slate-900 dark:text-white">
          <span className="sr-only">{label}: </span>
          {describeEntry(entry, units)}
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
          {formatShortDate(entry.date)}
          {entry.data.note ? ` · ${entry.data.note}` : ""}
        </div>
      </div>
      <button onClick={() => onRemove(entry.id)} aria-label={`Delete ${label.toLowerCase()} entry from ${formatShortDate(entry.date)}`} className="touch-target p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-rose-500 hover:bg-rose-500/10">
        <X className="w-4 h-4" />
      </button>
    </li>
  );
}

/**
 * Typing in what a device missed or never measures. Entries are labelled "Logged by you" everywhere
 * and never added to device totals such as steps or streaks.
 */
export function ManualLogCard({ data, error, onAdd, onRemove }: ManualLogCardProps) {
  const [open, setOpen] = useState<ManualKind | null>(null);
  const today = data?.today;
  const recent = [...(data?.entries ?? [])].reverse().slice(0, 6);

  return (
    <Panel>
      <PanelHeader icon={Hand} iconClass="bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20" title="Log it yourself" subtitle="For what your watch missed or doesn't measure. Marked as logged by you." />
      <div className="flex flex-wrap gap-2">
        {KINDS.map(({ kind, label, icon: Icon, tint }) => (
          <button
            key={kind}
            onClick={() => setOpen(open === kind ? null : kind)}
            aria-expanded={open === kind}
            disabled={!today}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-sm font-medium transition-colors ${open === kind ? "border-emerald-500 bg-emerald-500/10 text-slate-900 dark:text-white" : "border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"}`}
          >
            <Icon className={`w-4 h-4 ${tint}`} aria-hidden />
            {label}
            <Plus className="w-3.5 h-3.5 text-slate-400" aria-hidden />
          </button>
        ))}
      </div>
      {open && today && <EntryForm key={open} kind={open} today={today} onSave={onAdd} onCancel={() => setOpen(null)} />}
      {error && !data && <p className="mt-3 text-xs text-rose-600 dark:text-rose-400">{error}</p>}
      {recent.length > 0 && (
        <ul className="mt-3" aria-label="Recent entries">
          {recent.map((e) => (
            <EntryRow key={e.id} entry={e} onRemove={onRemove} />
          ))}
        </ul>
      )}
      {data && !data.persistent && data.entries.length > 0 && (
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Not saved to an account: these go away when the server restarts.</p>
      )}
    </Panel>
  );
}
