/**
 * Readings typed in by the user. Every one is stored and shown as manual, never merged into
 * device totals, so a typed number cannot pass for something the watch measured.
 */
export const MANUAL_KINDS = ["weight", "workout", "water", "mood"] as const;
export type ManualKind = (typeof MANUAL_KINDS)[number];

export const WORKOUT_TYPES = ["Run", "Walk", "Ride", "Swim", "Strength", "Yoga", "Hike", "Other"] as const;
export type WorkoutType = (typeof WORKOUT_TYPES)[number];

export const MOODS = ["Rough", "Low", "Okay", "Good", "Great"] as const;

export interface ManualEntryData {
  /** Workouts: what kind. */
  activity?: WorkoutType;
  /** Workouts: distance in km, when given. */
  distanceKm?: number;
  note?: string;
}

export interface ManualEntry {
  id: string;
  date: string;
  kind: ManualKind;
  /** Weight in kg, workout minutes, water in ml, mood 1 (rough) to 5 (great). */
  value: number;
  data: ManualEntryData;
  createdAt: string;
}

/** Plausible ranges; anything outside is a typo, not a reading. */
export const VALUE_RANGE: Record<ManualKind, { min: number; max: number }> = {
  weight: { min: 20, max: 400 },
  workout: { min: 1, max: 600 },
  water: { min: 50, max: 10_000 },
  mood: { min: 1, max: 5 },
};

/** How far back an entry may be dated. */
export const MANUAL_BACKFILL_DAYS = 30;
export const MAX_NOTE_CHARS = 140;

export const isManualKind = (v: unknown): v is ManualKind => typeof v === "string" && (MANUAL_KINDS as readonly string[]).includes(v);

export type ParsedEntry = { kind: ManualKind; value: number; data: ManualEntryData } | { error: string };

/** Validates a request body or tool call into an entry (without id and date). */
export function parseManualEntry(body: Record<string, unknown> | null | undefined): ParsedEntry {
  if (!body || !isManualKind(body.kind)) return { error: `kind must be one of ${MANUAL_KINDS.join(", ")}` };
  const kind = body.kind;
  const value = Number(body.value);
  const range = VALUE_RANGE[kind];
  if (!Number.isFinite(value) || value < range.min || value > range.max) return { error: `${kind} must be between ${range.min} and ${range.max}` };
  const data: ManualEntryData = {};
  if (kind === "workout") {
    data.activity = (WORKOUT_TYPES as readonly string[]).includes(body.activity as string) ? (body.activity as WorkoutType) : "Other";
    const km = Number(body.distanceKm);
    if (body.distanceKm != null && body.distanceKm !== "" && Number.isFinite(km) && km > 0 && km < 500) data.distanceKm = Math.round(km * 100) / 100;
  }
  if (typeof body.note === "string" && body.note.trim()) data.note = body.note.replace(/\s+/g, " ").trim().slice(0, MAX_NOTE_CHARS);
  const rounded = kind === "mood" ? Math.round(value) : kind === "weight" ? Math.round(value * 10) / 10 : Math.round(value);
  return { kind, value: rounded, data };
}

/** Short text such as "Run · 35 min · 5.2 km" for lists and the coach. */
export function describeEntry(e: Pick<ManualEntry, "kind" | "value" | "data">, units: "metric" | "imperial" = "metric"): string {
  switch (e.kind) {
    case "weight":
      return units === "imperial" ? `${(e.value * 2.2046226).toFixed(1)} lb` : `${e.value.toFixed(1)} kg`;
    case "workout": {
      const dist = e.data.distanceKm ? (units === "imperial" ? ` · ${(e.data.distanceKm / 1.609344).toFixed(1)} mi` : ` · ${e.data.distanceKm} km`) : "";
      return `${e.data.activity ?? "Workout"} · ${e.value} min${dist}`;
    }
    case "water":
      return units === "imperial" ? `${Math.round(e.value / 29.5735)} fl oz` : e.value >= 1000 ? `${(e.value / 1000).toFixed(1)} L` : `${e.value} ml`;
    case "mood":
      return MOODS[Math.min(4, Math.max(0, e.value - 1))];
  }
}
