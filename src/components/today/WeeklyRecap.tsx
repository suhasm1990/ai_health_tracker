"use client";

import { ArrowDownRight, ArrowUpRight, CalendarRange, Footprints, Heart, MessageCircle, Moon, Trophy, Zap, type LucideIcon } from "lucide-react";
import { useMemo } from "react";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { useLocale } from "@/hooks/useLocale";
import type { DailyMetricSummary } from "@/lib/types";
import { dayLabel, formatDuration, formatShortDate } from "@/lib/utils";
import { buildWeeklyRecap, WEEKLY_ACTIVE_MINUTES_TARGET, type RecapFigure } from "@/lib/weeklyRecap";

interface WeeklyRecapProps {
  /** Every day the dashboard has: the long history when stored, otherwise the live 7 days. */
  history: DailyMetricSummary[];
  todayIso: string;
  onAsk: (prompt: string) => void;
}

/** A change chip; `higherIsBetter` decides whether up reads as good (green) or worth a look (amber). */
function Change({ figure, format, higherIsBetter = true }: { figure: RecapFigure; format: (n: number) => string; higherIsBetter?: boolean }) {
  if (figure.change === null || figure.change === 0) return <span className="text-[11px] text-slate-500 dark:text-slate-400">{figure.change === 0 ? "Same as last week" : "No comparison yet"}</span>;
  const up = figure.change > 0;
  const good = up === higherIsBetter;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`inline-flex items-center gap-0.5 text-[11px] font-semibold tabular-nums ${good ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`}>
      <Icon className="w-3.5 h-3.5" />
      {format(Math.abs(figure.change))} vs last week
    </span>
  );
}

function Stat({ icon: Icon, tint, label, value, children }: { icon: LucideIcon; tint: string; label: string; value: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl p-3.5 sm:p-4 bg-slate-50/80 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06] min-w-0">
      <div className="flex items-center gap-1.5 eyebrow">
        <Icon className={`w-3.5 h-3.5 ${tint}`} />
        {label}
      </div>
      <div className="mt-1.5 text-xl sm:text-2xl font-semibold tracking-tight tabular-nums text-slate-900 dark:text-white truncate">{value}</div>
      <div className="mt-0.5 truncate">{children}</div>
    </div>
  );
}

/** The week that ended yesterday against the one before: the Sunday-paper view of your health. */
export function WeeklyRecap({ history, todayIso, onAsk }: WeeklyRecapProps) {
  const locale = useLocale();
  const recap = useMemo(() => buildWeeklyRecap(history, todayIso), [history, todayIso]);
  const active = recap.activeMinutes.value ?? 0;
  const activePct = Math.min(100, Math.round((active / WEEKLY_ACTIVE_MINUTES_TARGET) * 100));
  const maxEffort = Math.max(40, ...recap.days.map((d) => d.effort));
  const range = `${formatShortDate(recap.from, locale)} – ${formatShortDate(recap.to, locale)}`;

  return (
    <Panel>
      <PanelHeader icon={CalendarRange} iconClass="bg-sky-500/10 text-sky-600 dark:text-sky-400" title="Your week" subtitle={`${range} · compared with the 7 days before`}>
        <button
          onClick={() => onAsk("Give me a recap of my last 7 days compared with the week before, and one thing to focus on next week.")}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-white/[0.06] hover:bg-slate-200 dark:hover:bg-white/10 transition-colors"
        >
          <MessageCircle className="w-3.5 h-3.5 text-emerald-500" />
          Plan next week
        </button>
      </PanelHeader>

      <p className="text-lg sm:text-xl font-semibold tracking-tight text-slate-900 dark:text-white text-balance">{recap.headline}</p>

      <div className="mt-5 grid gap-5 lg:grid-cols-[1.4fr_1fr] lg:gap-8">
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
          <Stat icon={Footprints} tint="text-emerald-500" label="Steps / day" value={recap.steps.value?.toLocaleString(locale) ?? "—"}>
            <Change figure={recap.steps} format={(n) => n.toLocaleString(locale)} />
          </Stat>
          <Stat icon={Moon} tint="text-indigo-500" label="Sleep / night" value={recap.sleepMinutes.value ? formatDuration(recap.sleepMinutes.value) : "—"}>
            <Change figure={recap.sleepMinutes} format={(n) => `${n} min`} />
          </Stat>
          <Stat icon={Heart} tint="text-rose-500" label="Resting HR" value={recap.restingHeartRate.value ? `${recap.restingHeartRate.value} bpm` : "—"}>
            <Change figure={recap.restingHeartRate} format={(n) => `${n} bpm`} higherIsBetter={false} />
          </Stat>
          <Stat icon={Trophy} tint="text-amber-500" label="Step goal" value={`${recap.stepGoalDays} of 7 days`}>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {recap.bestDay ? `Best: ${dayLabel(recap.bestDay.date, todayIso)}, ${recap.bestDay.steps.toLocaleString(locale)}` : "No steps recorded"}
            </span>
          </Stat>
        </div>

        <div className="flex flex-col justify-between gap-5">
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="flex items-center gap-1.5 eyebrow">
                <Zap className="w-3.5 h-3.5 text-teal-500" />
                Active minutes
              </span>
              <span className="text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                {active} <span className="text-slate-500 dark:text-slate-400 font-normal">/ {WEEKLY_ACTIVE_MINUTES_TARGET}</span>
              </span>
            </div>
            <div className="mt-2 h-2.5 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.08] overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={activePct} aria-label="Active minutes against the weekly guideline">
              <div className="h-full rounded-full bg-gradient-to-r from-teal-500 to-emerald-400 transition-[width] duration-700" style={{ width: `${activePct}%` }} />
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              {active >= WEEKLY_ACTIVE_MINUTES_TARGET ? "Weekly guideline met." : `${WEEKLY_ACTIVE_MINUTES_TARGET - active} min short of the WHO's 150 a week.`}
            </p>
          </div>

          <div>
            <span className="eyebrow">Effort by day</span>
            <div className="mt-2 flex items-end gap-1.5 h-20" role="img" aria-label={`Daily effort: ${recap.days.map((d) => `${dayLabel(d.date, todayIso)} ${d.effort}`).join(", ")}`}>
              {recap.days.map((d) => (
                <div key={d.date} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
                  <div
                    className={`w-full max-w-7 rounded-md ${d.hasData ? "bg-gradient-to-t from-orange-500 to-amber-400" : "bg-slate-900/[0.06] dark:bg-white/[0.08]"}`}
                    style={{ height: `${d.hasData ? Math.max(6, (d.effort / maxEffort) * 100) : 6}%` }}
                    title={`${dayLabel(d.date, todayIso)}: effort ${d.effort}${d.hitStepGoal ? ", step goal hit" : ""}`}
                  />
                  <span className={`text-[10px] font-semibold ${d.hitStepGoal ? "text-emerald-600 dark:text-emerald-400" : "text-slate-500 dark:text-slate-400"}`}>{dayLabel(d.date, todayIso).charAt(0)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </Panel>
  );
}
