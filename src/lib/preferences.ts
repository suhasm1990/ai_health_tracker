"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { DEFAULT_SETTINGS, sanitizeSettings, type Settings } from "./settings/types";

export { CHAT_TTL_DAYS, SLEEP_GOAL_RANGE, STEP_GOAL_RANGE } from "./settings/types";

/**
 * Settings as the browser sees them. They are cached in localStorage so the dashboard renders
 * instantly and works offline; for signed-in users the account copy (/api/settings) wins and
 * every change is saved back to it, so settings follow them to other devices.
 */
export type Preferences = Settings;

export const PREFERENCES_KEY = "aht-preferences";
export const DEFAULT_PREFERENCES: Preferences = DEFAULT_SETTINGS;

/** Where changes are kept right now. */
export type SyncStatus = "device" | "account" | "saving" | "error";

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedValue: Preferences = DEFAULT_PREFERENCES;
let syncStatus: SyncStatus = "device";
let accountSync = false;
let syncStarted = false;
let pushTimer: ReturnType<typeof setTimeout> | undefined;

const notify = () => listeners.forEach((l) => l());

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
      cachedValue = sanitizeSettings(raw ? JSON.parse(raw) : null);
    } catch {
      cachedValue = DEFAULT_PREFERENCES;
    }
  }
  return cachedValue;
}

function storeLocally(next: Preferences) {
  try {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify(next));
  } catch {
    /* storage blocked: the change lasts until reload */
    cachedRaw = JSON.stringify(next);
    cachedValue = next;
  }
}

const timeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
};

async function pushToAccount(): Promise<void> {
  syncStatus = "saving";
  notify();
  try {
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ settings: readPreferences(), tz: timeZone() }),
    });
    const data = res.ok ? await res.json() : null;
    syncStatus = data?.persistent ? "account" : data ? "device" : "error";
  } catch {
    syncStatus = "error";
  }
  notify();
}

export function writePreferences(patch: Partial<Preferences>): void {
  const current = readPreferences();
  const next = sanitizeSettings({ ...current, ...patch, reminders: { ...current.reminders, ...patch.reminders } });
  storeLocally(next);
  notify();
  if (accountSync) {
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => void pushToAccount(), 500);
  }
}

/**
 * Loads the account's settings once per page load. An account that has never saved settings
 * adopts whatever this browser already had, so nobody loses the goals they set before.
 */
async function syncWithAccount(): Promise<void> {
  if (syncStarted) return;
  syncStarted = true;
  try {
    const res = await fetch("/api/settings", { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { settings: Preferences | null; persistent: boolean };
    if (!data.persistent) return;
    accountSync = true;
    if (data.settings) {
      storeLocally(sanitizeSettings(data.settings));
      syncStatus = "account";
      notify();
    } else {
      await pushToAccount();
    }
  } catch {
    syncStarted = false; // offline: try again on the next mount
  }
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

/** Call where a signed-in user's settings matter; returns where changes are being kept. */
export function useAccountPreferences(isAuthenticated: boolean): SyncStatus {
  useEffect(() => {
    if (isAuthenticated) void syncWithAccount();
  }, [isAuthenticated]);
  return useSyncExternalStore(subscribe, () => syncStatus, () => "device" as SyncStatus);
}

const KM_PER_MILE = 1.609344;
const LB_PER_KG = 2.2046226;

export const distanceIn = (km: number, units: Preferences["units"]) =>
  units === "imperial" ? { value: Number((km / KM_PER_MILE).toFixed(1)), unit: "mi" } : { value: Number(km.toFixed(1)), unit: "km" };
export const weightIn = (kg: number, units: Preferences["units"]) =>
  units === "imperial" ? { value: Number((kg * LB_PER_KG).toFixed(1)), unit: "lb" } : { value: Number(kg.toFixed(1)), unit: "kg" };
export const kgFrom = (value: number, units: Preferences["units"]) => (units === "imperial" ? value / LB_PER_KG : value);
export const heightIn = (m: number, units: Preferences["units"]) => {
  if (units === "metric") return `${Math.round(m * 100)} cm`;
  const inches = Math.round(m / 0.0254);
  return `${Math.floor(inches / 12)}′${inches % 12}″`;
};
