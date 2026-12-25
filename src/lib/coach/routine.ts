/**
 * Schedule facts the user told the coach (e.g. "Wakes at 6 AM on Mondays and Wednesdays"),
 * turned into structure the planner can use. Coach memories are free text in the user's own
 * words, so the server's model reads them once per change of the memory list; the result is
 * cached by a hash of the memories.
 */

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export interface Routine {
  /** Wake-up time by weekday, "HH:MM" 24h local, for days a saved fact names one. */
  wake: Partial<Record<Weekday, string>>;
}

/** A routine worked out for one exact list of memories. */
export interface CachedRoutine extends Routine {
  key: string;
}

export const EMPTY_ROUTINE: Routine = { wake: {} };

const isClock = (v: unknown): v is string => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

/** Identifies a list of memory texts and their order (FNV-1a; a cache key, not a security check). */
export function routineKey(memories: string[]): string {
  let hash = 0x811c9dc5;
  const text = memories.map((m) => m.trim()).join("\n");
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `${memories.length}:${hash.toString(36)}`;
}

/**
 * Whether any memory could say when the user gets up. Saves a model call for the many users whose
 * memories are about injuries or preferences only.
 */
export const mentionsSchedule = (memories: string[]) =>
  memories.some((m) => /\b(wake|wakes|waking|woke|alarm|get(s)? up|getting up|up at|up by|rise|rises|early)\b|\d\s*(am|a\.m\.)|\b\d{1,2}:\d{2}\b/i.test(m));

export const ROUTINE_SYSTEM_PROMPT = `You read facts a user told their health coach and pull out when they wake up on each day of the week.

Reply with JSON only: {"wake": {"mon": "HH:MM", ...}}
- Keys: sun, mon, tue, wed, thu, fri, sat. Values: 24-hour local time, e.g. "06:00".
- Include only days a fact gives a wake-up or must-be-up time for. "Weekdays" means mon to fri, "weekends" sat and sun, "every day" all seven.
- A fact about one past or one-off day is not a routine: leave it out.
- If a later fact contradicts an earlier one, the later one wins (facts are listed oldest first).
- No wake-up facts: {"wake": {}}`;

/** Reads the model's reply, keeping only valid days and times. Null when it isn't usable JSON. */
export function parseRoutine(text: string | null): Routine | null {
  if (!text) return null;
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (!json) return null;
  try {
    const raw = JSON.parse(json) as { wake?: Record<string, unknown> };
    const wake: Routine["wake"] = {};
    for (const day of WEEKDAYS) {
      const value = raw.wake?.[day];
      if (isClock(value)) wake[day] = value;
    }
    return { wake };
  } catch {
    return null;
  }
}

/** The weekday of a local date "YYYY-MM-DD". */
export const weekdayOf = (date: string): Weekday => WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()];

/** When the user said they get up on `date`, "HH:MM", or null when no saved fact says. */
export const wakeOn = (routine: Routine | null | undefined, date: string): string | null => routine?.wake[weekdayOf(date)] ?? null;
