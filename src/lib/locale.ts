import { parseClock } from "./coach/dayPlan";

/**
 * Clock strings such as "10:45 PM" are the app's stored format (they are parsed for bedtime maths),
 * so they stay in en-US internally. These helpers re-render them in the user's locale.
 * `locale` undefined means the runtime default; pass `useLocale()` from components so server and
 * client render the same markup on hydration.
 */
export function displayClock(value: string | null | undefined, locale?: string): string | null {
  const minutes = parseClock(value);
  if (minutes === null) return value ?? null;
  const d = new Date(Date.UTC(2000, 0, 1, Math.floor(minutes / 60), minutes % 60));
  try {
    return d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
  } catch {
    return value ?? null;
  }
}

/** A number with the user's grouping and decimal separators. */
export const displayNumber = (n: number, locale?: string, digits?: number): string =>
  n.toLocaleString(locale, digits === undefined ? undefined : { maximumFractionDigits: digits });
