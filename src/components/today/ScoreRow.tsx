"use client";

import { ChevronRight, Flame, Moon, Zap } from "lucide-react";
import type { ReactNode } from "react";
import { PANEL_SURFACE } from "@/components/ui/Panel";
import { Ring } from "@/components/ui/Ring";
import type { Tab } from "@/hooks/useTab";
import type { DayPlan } from "@/lib/coach/dayPlan";
import type { DailyMetricSummary } from "@/lib/types";
import { formatDuration } from "@/lib/utils";
import { useLocale } from "@/hooks/useLocale";
import { displayClock } from "@/lib/locale";

interface ScoreRowProps {
  plan: DayPlan;
  today: DailyMetricSummary;
  isLoading?: boolean;
  onOpen: (tab: Tab) => void;
  /** Opens the full readiness breakdown (on the Health tab). */
  onOpenReadiness: () => void;
}

/** Rings are a touch larger than the default so the scores lead the page. */
const RING = 80;
const STROKE = 8;
const readinessColor = (s: number) => (s >= 85 ? "text-emerald-500" : s >= 65 ? "text-sky-500" : "text-amber-500");
const sleepWord = (s: number) => (s >= 85 ? "Excellent" : s >= 75 ? "Good" : s >= 60 ? "Fair" : "Poor");

function ScoreCard({ title, icon, ring, value, caption, onClick }: { title: string; icon: ReactNode; ring: ReactNode; value: ReactNode; caption: ReactNode; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`group relative text-center sm:text-left flex flex-col sm:flex-row items-center gap-2 sm:gap-4 px-2 py-3.5 sm:p-5 min-w-0 ${PANEL_SURFACE} hover:-translate-y-0.5 hover:shadow-lg active:translate-y-0 transition-all duration-300`}
    >
      {ring}
      <div className="min-w-0 flex-1 w-full">
        <div className="flex items-center justify-center sm:justify-start gap-1.5 eyebrow">
          {icon}
          {title}
        </div>
        <div className="mt-1 text-[13px] sm:text-base font-semibold text-slate-900 dark:text-white truncate">{value}</div>
        <div className="hidden sm:block text-xs text-slate-500 dark:text-slate-400 truncate">{caption}</div>
      </div>
      <ChevronRight className="hidden sm:block w-4 h-4 text-slate-300 dark:text-slate-600 group-hover:translate-x-0.5 transition-transform" />
    </button>
  );
}

const Big = ({ children }: { children: ReactNode }) => <span className="text-xl sm:text-2xl font-semibold tabular-nums tracking-tight text-slate-900 dark:text-white leading-none">{children}</span>;

function SkeletonCard({ title }: { title: string }) {
  return (
    <div className={`flex flex-col sm:flex-row items-center gap-2 sm:gap-4 px-2 py-3.5 sm:p-5 ${PANEL_SURFACE}`} aria-hidden>
      <div className="w-[76px] h-[76px] sm:w-[84px] sm:h-[84px] rounded-full border-8 border-slate-200 dark:border-slate-800 animate-pulse shrink-0" />
      <div className="flex-1 space-y-2 flex flex-col items-center sm:items-start">
        <div className="eyebrow">{title}</div>
        <div className="h-4 w-20 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
      </div>
    </div>
  );
}

/** Readiness, sleep and effort at a glance; each opens the tab with the detail. */
export function ScoreRow({ plan, today, isLoading, onOpen, onOpenReadiness }: ScoreRowProps) {
  const locale = useLocale();
  // While the first load runs, today's numbers are placeholders (0 steps), so show shapes, never values.
  if (isLoading) {
    return (
      <div className="grid grid-cols-3 gap-2.5 sm:gap-4" role="status" aria-label="Loading today's scores">
        {["Readiness", "Sleep", "Effort"].map((t) => (
          <SkeletonCard key={t} title={t} />
        ))}
      </div>
    );
  }
  const { effort } = plan;
  const sleepScore = today.sleepScore || null;
  const effortWord =
    effort.status === "in_range" ? "In target" : effort.status === "above" ? "Above target" : plan.workout.done ? "Workout done" : plan.mode === "rest" ? "Resting" : "Below target";
  return (
    <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
      <ScoreCard
        title="Readiness"
        icon={<Zap className="w-3.5 h-3.5 text-emerald-500" />}
        ring={
          <Ring size={RING} stroke={STROKE} value={plan.readinessScore} colorClass={plan.readinessScore === null ? "text-slate-400" : readinessColor(plan.readinessScore)} label={plan.readinessScore === null ? "Readiness: not enough data" : `Readiness ${plan.readinessScore} of 100`}>
            <Big>{plan.readinessScore ?? "—"}</Big>
          </Ring>
        }
        value={plan.readinessScore === null ? "Not enough data" : plan.mode === "push" ? "Ready to push" : plan.mode === "steady" ? "Steady" : plan.mode === "recover" ? "Recovering" : "Needs rest"}
        caption={plan.readinessScore === null ? "Needs last night's sleep and heart data" : "HRV, sleep, resting HR, body signals"}
        onClick={onOpenReadiness}
      />
      <ScoreCard
        title="Sleep"
        icon={<Moon className="w-3.5 h-3.5 text-indigo-500" />}
        ring={
          <Ring size={RING} stroke={STROKE} value={sleepScore} colorClass="text-indigo-500" label={sleepScore ? `Sleep score ${sleepScore} of 100` : "No sleep recorded"}>
            <Big>{sleepScore ?? "—"}</Big>
          </Ring>
        }
        value={sleepScore ? `${sleepWord(sleepScore)} · ${formatDuration(today.sleepDurationMinutes)}` : "No sleep recorded"}
        caption={plan.sleep ? `Tonight: in bed by ${displayClock(plan.sleep.bedtime, locale)}` : "Wear your watch to bed"}
        onClick={() => onOpen("health")}
      />
      <ScoreCard
        title="Effort"
        icon={<Flame className="w-3.5 h-3.5 text-orange-500" />}
        ring={
          <Ring size={RING} stroke={STROKE} value={effort.score} band={effort.target} colorClass="text-orange-500" label={`Effort ${effort.score} of 100, target ${effort.target[0]} to ${effort.target[1]}`}>
            <Big>{effort.score}</Big>
          </Ring>
        }
        value={effortWord}
        caption={`Target today ${effort.target[0]}–${effort.target[1]}`}
        onClick={() => onOpen("training")}
      />
    </div>
  );
}
