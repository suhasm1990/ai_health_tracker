"use client";

import { Loader2, MessageCircle, X } from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";
import { useDialog } from "@/hooks/useDialog";
import { goalsUrl } from "@/hooks/useGoals";
import { usePreferences } from "@/lib/preferences";
import { todayIso } from "@/lib/utils";

type Kind = "activity" | "program";

const METRIC_OPTIONS = [
  { value: "steps", label: "Steps", distance: false },
  { value: "distance", label: "Distance moved (walking and running)", distance: true },
  { value: "run_distance", label: "Running distance", distance: true },
  { value: "active_minutes", label: "Active zone minutes", distance: false },
  { value: "workouts", label: "Workouts", distance: false },
  { value: "runs", label: "Runs", distance: false },
] as const;

const RACE_OPTIONS = [
  { value: "5k", label: "5K" },
  { value: "10k", label: "10K" },
  { value: "half", label: "Half marathon" },
  { value: "marathon", label: "Marathon" },
] as const;

const endOfMonth = (iso: string) => {
  const [y, m] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

const FIELD = "w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white focus:border-emerald-500";
const LABEL = "block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1";

interface GoalFormProps {
  onClose: () => void;
  onCreated: () => void;
  /** Hands over to the coach for goals the form can't express. */
  onOpenChat: () => void;
}

/** Create a step, distance or workout goal, or a race training plan, without chatting. */
export function GoalForm({ onClose, onCreated, onOpenChat }: GoalFormProps) {
  const [prefs] = usePreferences();
  const unit = prefs.units === "imperial" ? "mi" : "km";
  const today = todayIso();
  const [kind, setKind] = useState<Kind>("activity");
  const [metric, setMetric] = useState<(typeof METRIC_OPTIONS)[number]["value"]>("steps");
  const [target, setTarget] = useState("");
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(endOfMonth(today));
  const [raceName, setRaceName] = useState("");
  const [distance, setDistance] = useState<(typeof RACE_OPTIONS)[number]["value"]>("half");
  const [raceDate, setRaceDate] = useState("");
  const [goalTime, setGoalTime] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstField = useRef<HTMLSelectElement>(null);
  const dialogRef = useDialog<HTMLDivElement>(true, onClose, firstField);
  const titleId = useId();
  const isDistance = METRIC_OPTIONS.find((m) => m.value === metric)?.distance ?? false;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const body =
      kind === "activity"
        ? { kind, metric, target: Number(target), startDate, endDate, unit }
        : { kind, raceName: raceName.trim() || RACE_OPTIONS.find((r) => r.value === distance)!.label, raceDate, distance, unit, ...(goalTime.trim() ? { goalTime: goalTime.trim() } : {}) };
    try {
      const res = await fetch(goalsUrl(), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Could not save (${res.status})`);
      onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the goal");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-0 sm:p-4" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
      >
        <div className="flex items-center justify-between mb-4">
          <h2 id={titleId} className="text-lg font-bold text-slate-900 dark:text-white">
            New goal
          </h2>
          <button onClick={onClose} aria-label="Close" className="touch-target p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={submit} className="space-y-4">
          <fieldset>
            <legend className={LABEL}>Type</legend>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ["activity", "Total over a period"],
                  ["program", "Train for a race"],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-sm font-medium cursor-pointer ${kind === value ? "border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300"}`}>
                  <input type="radio" name="kind" value={value} checked={kind === value} onChange={() => setKind(value)} className="sr-only" />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>

          {kind === "activity" ? (
            <>
              <div>
                <label className={LABEL} htmlFor="goal-metric">What to count</label>
                <select id="goal-metric" ref={firstField} value={metric} onChange={(e) => setMetric(e.target.value as typeof metric)} className={FIELD}>
                  {METRIC_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={LABEL} htmlFor="goal-target">Target for the whole period{isDistance ? ` (${unit})` : ""}</label>
                <input id="goal-target" type="number" inputMode="decimal" min={1} step="any" required value={target} onChange={(e) => setTarget(e.target.value)} placeholder={metric === "steps" ? "300000" : isDistance ? "100" : "12"} className={FIELD} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL} htmlFor="goal-start">From</label>
                  <input id="goal-start" type="date" required value={startDate} onChange={(e) => setStartDate(e.target.value)} className={FIELD} />
                </div>
                <div>
                  <label className={LABEL} htmlFor="goal-end">To</label>
                  <input id="goal-end" type="date" required min={startDate} value={endDate} onChange={(e) => setEndDate(e.target.value)} className={FIELD} />
                </div>
              </div>
            </>
          ) : (
            <>
              <div>
                <label className={LABEL} htmlFor="race-distance">Race</label>
                <select id="race-distance" ref={firstField} value={distance} onChange={(e) => setDistance(e.target.value as typeof distance)} className={FIELD}>
                  {RACE_OPTIONS.map((r) => (
                    <option key={r.value} value={r.value}>{r.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={LABEL} htmlFor="race-date">Race day</label>
                <input id="race-date" type="date" required min={today} value={raceDate} onChange={(e) => setRaceDate(e.target.value)} className={FIELD} />
              </div>
              <div>
                <label className={LABEL} htmlFor="race-name">Event name (optional)</label>
                <input id="race-name" type="text" maxLength={80} value={raceName} onChange={(e) => setRaceName(e.target.value)} placeholder="City Half Marathon" className={FIELD} />
              </div>
              <div>
                <label className={LABEL} htmlFor="race-time">Goal time (optional, h:mm:ss)</label>
                <input id="race-time" type="text" inputMode="numeric" pattern="\d{1,2}:\d{2}(:\d{2})?" value={goalTime} onChange={(e) => setGoalTime(e.target.value)} placeholder="1:59:00" className={FIELD} />
              </div>
            </>
          )}

          {error && (
            <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}

          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenChat();
              }}
              className="inline-flex items-center justify-center gap-1.5 text-sm text-slate-600 dark:text-slate-300 hover:text-emerald-600 py-2"
            >
              <MessageCircle className="w-4 h-4" />
              Describe it to the coach instead
            </button>
            <button type="submit" disabled={saving} className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-semibold">
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              Save goal
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
