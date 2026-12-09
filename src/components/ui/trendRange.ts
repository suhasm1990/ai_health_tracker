import { Calendar, CalendarDays, CalendarRange, type LucideIcon } from "lucide-react";
import type { DailyMetricSummary } from "@/lib/types";
import { formatShortDate } from "@/lib/utils";

export type TrendView = "7d" | "30d" | "90d";
export const TREND_DAYS: Record<TrendView, number> = { "7d": 7, "30d": 30, "90d": 90 };
const ICONS: Record<TrendView, LucideIcon> = { "7d": Calendar, "30d": CalendarDays, "90d": CalendarRange };

/** 7 days always; 30 and 90 when stored history reaches past the 7-day window. */
export function trendOptions(longHistory: DailyMetricSummary[] | undefined): { value: TrendView; label: string; icon: LucideIcon }[] {
  const days = longHistory?.length ?? 0;
  const views: TrendView[] = days > 7 ? (days > 30 ? ["7d", "30d", "90d"] : ["7d", "30d"]) : ["7d"];
  return views.map((v) => ({ value: v, label: `${TREND_DAYS[v]} days`, icon: ICONS[v] }));
}

export const isTrendView = (v: string): v is TrendView => v in TREND_DAYS;

/** The days for a trend view, oldest first; longer windows label each day by date instead of weekday. */
export function trendDays(view: TrendView, history7Days: DailyMetricSummary[], longHistory: DailyMetricSummary[] | undefined, locale?: string): DailyMetricSummary[] {
  if (view === "7d" || !longHistory?.length) return history7Days;
  return longHistory.slice(-TREND_DAYS[view]).map((d) => ({ ...d, label: formatShortDate(d.date, locale) }));
}

/** Tick spacing so 30/90-day axes stay readable. */
export const tickInterval = (view: TrendView | "intraday" | "today") => (view === "90d" ? 13 : view === "30d" ? 4 : 0);
