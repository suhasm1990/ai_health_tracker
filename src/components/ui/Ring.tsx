import type { ReactNode } from "react";

interface RingProps {
  /** 0-100 */
  value: number | null;
  size?: number;
  stroke?: number;
  /** Tailwind text colour class for the progress arc, e.g. "text-emerald-500". */
  colorClass: string;
  /** Optional target band, 0-100 on the same scale, drawn under the arc. */
  band?: [number, number];
  children?: ReactNode;
  label: string;
}

/**
 * A single-value ring gauge that starts at 12 o'clock and sweeps in on first paint.
 * pathLength=100 lets every dash be written on the 0-100 score scale.
 */
export function Ring({ value, size = 76, stroke = 8, colorClass, band, children, label }: RingProps) {
  const r = (size - stroke) / 2;
  const mid = size / 2;
  const arc = (from: number, to: number) => ({ strokeDasharray: `${Math.max(0, to - from)} 100`, strokeDashoffset: -from });
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} className="-rotate-90 overflow-visible">
        <circle cx={mid} cy={mid} r={r} fill="none" strokeWidth={stroke} pathLength={100} className="stroke-slate-900/[0.07] dark:stroke-white/[0.08]" />
        {band && <circle cx={mid} cy={mid} r={r} fill="none" strokeWidth={stroke} pathLength={100} className={`${colorClass} opacity-25`} stroke="currentColor" style={arc(band[0], band[1])} />}
        {value !== null && value > 0 && (
          <circle
            cx={mid}
            cy={mid}
            r={r}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            pathLength={100}
            stroke="currentColor"
            className={`${colorClass} ring-sweep dark:drop-shadow-[0_0_5px_color-mix(in_oklab,currentColor_45%,transparent)]`}
            style={arc(0, Math.min(100, value))}
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">{children}</div>
    </div>
  );
}
