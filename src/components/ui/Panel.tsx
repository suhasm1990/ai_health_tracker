import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** Standard dashboard card surface: one radius, hairline border and soft shadow everywhere. */
export const PANEL_SURFACE =
  "bg-white dark:bg-white/[0.035] border border-slate-200/80 dark:border-white/[0.07] rounded-3xl shadow-[0_1px_2px_rgb(15_23_42/0.04),0_12px_32px_-16px_rgb(15_23_42/0.12)] dark:shadow-none";

export function Panel({ className = "", children }: { className?: string; children: ReactNode }) {
  return <section className={`${PANEL_SURFACE} p-4 sm:p-6 transition-colors duration-200 ${className}`}>{children}</section>;
}

interface PanelHeaderProps {
  icon: LucideIcon;
  /** Colour classes for the icon chip, e.g. "bg-rose-500/10 text-rose-500 border-rose-500/20". */
  iconClass: string;
  title: string;
  subtitle?: ReactNode;
  /** Right-aligned controls. */
  children?: ReactNode;
}

export function PanelHeader({ icon: Icon, iconClass, title, subtitle, children }: PanelHeaderProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 mb-4 sm:mb-5">
      <div className="flex items-center gap-3 min-w-0">
        {/* The chip keeps its colour but loses the outline, so headers read quieter. */}
        <div className={`size-9 shrink-0 rounded-2xl flex items-center justify-center border-transparent! ${iconClass}`}>
          <Icon className="w-[18px] h-[18px]" />
        </div>
        <div className="min-w-0">
          <h3 className="text-[15px] sm:text-base font-semibold tracking-tight text-slate-900 dark:text-white">{title}</h3>
          {subtitle && <p className="hidden sm:block text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>}
        </div>
      </div>
      {children && <div className="flex items-center gap-2">{children}</div>}
    </div>
  );
}
