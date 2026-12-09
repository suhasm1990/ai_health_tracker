"use client";

import { useCallback, useSyncExternalStore } from "react";
import { GOALS } from "./constants";

/**
 * Display preferences kept in this browser (no account needed, nothing sent to the server).
 * Server-side features such as the coach still use the defaults; see Settings.
 */
export interface Preferences {
  units: "metric" | "imperial";
  stepsGoal: number;
  /** Keep the coach conversation on this device between visits (expires after CHAT_TTL_DAYS). */
  saveChatHistory: boolean;
}

export const PREFERENCES_KEY = "aht-preferences";
export const DEFAULT_PREFERENCES: Preferences = { units: "metric", stepsGoal: GOALS.steps, saveChatHistory: true };
export const STEP_GOAL_RANGE = { min: 1_000, max: 50_000 } as const;
export const CHAT_TTL_DAYS = 7;

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedValue: Preferences = DEFAULT_PREFERENCES;

function sanitize(raw: unknown): Preferences {
  const p = (raw && typeof raw === "object" ? raw : {}) as Partial<Preferences>;
  const steps = Number(p.stepsGoal);
  return {
    units: p.units === "imperial" ? "imperial" : "metric",
    stepsGoal: Number.isFinite(steps) ? Math.min(STEP_GOAL_RANGE.max, Math.max(STEP_GOAL_RANGE.min, Math.round(steps))) : DEFAULT_PREFERENCES.stepsGoal,
    saveChatHistory: p.saveChatHistory !== false,
  };
}

export function readPreferences(): Preferences {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(PREFERENCES_KEY);
  } catch {
    /* storage blocked: defaults */
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    try {
      cachedValue = sanitize(raw ? JSON.parse(raw) : null);
    } catch {
      cachedValue = DEFAULT_PREFERENCES;
    }
  }
  return cachedValue;
}

export function writePreferences(patch: Partial<Preferences>): void {
  const next = sanitize({ ...readPreferences(), ...patch });
  try {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify(next));
  } catch {
    /* storage blocked: the change lasts until reload */
    cachedRaw = JSON.stringify(next);
    cachedValue = next;
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** Current preferences; defaults during server rendering so hydration matches. */
export function usePreferences(): [Preferences, (patch: Partial<Preferences>) => void] {
  const prefs = useSyncExternalStore(subscribe, readPreferences, () => DEFAULT_PREFERENCES);
  const update = useCallback((patch: Partial<Preferences>) => writePreferences(patch), []);
  return [prefs, update];
}

const KM_PER_MILE = 1.609344;
const LB_PER_KG = 2.2046226;

export const distanceIn = (km: number, units: Preferences["units"]) =>
  units === "imperial" ? { value: Number((km / KM_PER_MILE).toFixed(1)), unit: "mi" } : { value: Number(km.toFixed(1)), unit: "km" };
export const weightIn = (kg: number, units: Preferences["units"]) =>
  units === "imperial" ? { value: Number((kg * LB_PER_KG).toFixed(1)), unit: "lb" } : { value: Number(kg.toFixed(1)), unit: "kg" };
export const heightIn = (m: number, units: Preferences["units"]) => {
  if (units === "metric") return `${Math.round(m * 100)} cm`;
  const inches = Math.round(m / 0.0254);
  return `${Math.floor(inches / 12)}′${inches % 12}″`;
};
