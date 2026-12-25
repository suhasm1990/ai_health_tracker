"use client";

import { Dumbbell, HeartPulse, Sparkles, Sun, type LucideIcon } from "lucide-react";
import type { Tab } from "@/hooks/useTab";
import { onTabListKeyDown } from "@/components/ui/tabKeys";

const ITEMS: { tab: Tab; label: string; icon: LucideIcon }[] = [
  { tab: "today", label: "Today", icon: Sun },
  { tab: "training", label: "Training", icon: Dumbbell },
  { tab: "health", label: "Health", icon: HeartPulse },
];
const TABS = ITEMS.map((i) => i.tab);
/** Each tab button controls the one section panel rendered below the tabs. */
export const TAB_PANEL_ID = "section-panel";

interface AppNavProps {
  tab: Tab;
  onChange: (tab: Tab) => void;
  onOpenCoach: () => void;
}

/** Segmented tabs under the header on tablet and desktop. */
export function TopTabs({ tab, onChange }: Omit<AppNavProps, "onOpenCoach">) {
  return (
    <div
      role="tablist"
      aria-label="Sections"
      onKeyDown={(e) => onTabListKeyDown(e, TABS, tab, onChange)}
      className="hidden sm:flex items-center gap-0.5 p-1 rounded-full bg-slate-900/[0.05] dark:bg-white/[0.06] w-fit"
    >
      {ITEMS.map(({ tab: value, label, icon: Icon }) => {
        const active = tab === value;
        return (
          <button
            key={value}
            id={`tab-${value}`}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={TAB_PANEL_ID}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(value)}
            className={`flex items-center gap-1.5 px-4 h-8 rounded-full text-[13px] font-semibold transition-all duration-200 ${
              active
                ? "bg-white dark:bg-white/[0.12] text-slate-900 dark:text-white shadow-[0_1px_3px_rgb(15_23_42/0.12)]"
                : "text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            <Icon className={`w-[15px] h-[15px] ${active ? "text-emerald-500" : ""}`} />
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** Thumb-reach tab bar on phones, with the coach one tap away in the middle. */
export function BottomTabBar({ tab, onChange, onOpenCoach }: AppNavProps) {
  const item = ({ tab: value, label, icon: Icon }: (typeof ITEMS)[number]) => {
    const active = tab === value;
    return (
      <button
        key={value}
        type="button"
        role="tab"
        aria-selected={active}
        aria-controls={TAB_PANEL_ID}
        tabIndex={active ? 0 : -1}
        onClick={() => onChange(value)}
        className={`${value === "today" ? "order-1" : value === "training" ? "order-3" : "order-4"} flex-1 flex flex-col items-center justify-center gap-0.5 min-h-12 rounded-full text-[11px] font-semibold transition-colors ${active ? "text-slate-900 dark:text-white" : "text-slate-500 dark:text-slate-400"}`}
      >
        <span className={`flex items-center justify-center w-12 h-7 rounded-full transition-colors ${active ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : ""}`}>
          <Icon className="w-5 h-5" strokeWidth={active ? 2.4 : 2} />
        </span>
        {label}
      </button>
    );
  };
  return (
    <nav
      aria-label="Sections"
      className="sm:hidden fixed inset-x-3 z-40 bottom-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <div className="flex items-stretch p-1 rounded-full bg-white/85 dark:bg-slate-900/85 backdrop-blur-xl backdrop-saturate-150 border border-slate-200/80 dark:border-white/10 shadow-[0_10px_40px_-10px_rgb(15_23_42/0.35)] dark:shadow-black/60">
        {/* The tabs stay one tablist in DOM order; CSS order puts the coach button between them. */}
        <div className="contents" role="tablist" aria-label="Sections" onKeyDown={(e) => onTabListKeyDown(e, TABS, tab, onChange)}>
          {ITEMS.map(item)}
        </div>
        <button type="button" onClick={onOpenCoach} className="order-2 flex-1 flex items-center justify-center" aria-label="Open AI coach">
          <span className="flex items-center gap-1.5 h-11 px-4 rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 text-white text-[13px] font-semibold shadow-[0_6px_20px_-6px_rgb(16_185_129/0.7)]">
            <Sparkles className="w-4 h-4" />
            Coach
          </span>
        </button>
      </div>
    </nav>
  );
}
