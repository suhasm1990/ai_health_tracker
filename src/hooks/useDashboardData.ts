"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { recentBaseline } from "@/lib/baseline";
import type { AuthStatus, HealthMetricsPayload, PairedDevice } from "@/lib/types";
import { clientLocale, emptyDay, todayIso } from "@/lib/utils";

export interface Notice {
  kind: "success" | "error";
  text: string;
  /** Errors that need the user to sign in again stay up and offer a Reconnect link. */
  reconnect?: boolean;
}

export interface DashboardInitial {
  authStatus: AuthStatus;
  devices: PairedDevice[];
  /** null when the server could not render metrics (live mode needs the client's date and timezone). */
  metrics: HealthMetricsPayload | null;
  /** A one-time message decided on the server, e.g. the OAuth redirect result. */
  notice?: Notice | null;
}

const SUCCESS_MS = 4000;
const ERROR_MS = 10_000;
/** Returning to the tab refetches when the data is older than this. */
const STALE_ON_FOCUS_MS = 5 * 60 * 1000;

let offlineListener: (() => void) | null = null;

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  // The service worker answered from its offline copy: say so instead of passing it off as live.
  if (res.headers.get("X-From-Offline-Cache")) offlineListener?.();
  return data as T;
}

/** Fetches metrics for the user's local date and timezone. */
function fetchMetrics(force: boolean): Promise<HealthMetricsPayload> {
  const { clientDate, tz } = clientLocale();
  const params = new URLSearchParams({ clientDate });
  if (tz) params.set("tz", tz);
  if (force) params.set("refresh", "true");
  return getJson<HealthMetricsPayload>(`/api/health/metrics?${params}`);
}

const emptyPayload = (): HealthMetricsPayload => {
  const date = todayIso();
  return {
    today: emptyDay(date, "Today"),
    intradaySteps: [],
    intradayHeartRate: [],
    history7Days: [],
    baseline: recentBaseline([], date),
    freshness: { syncedToday: false, fallbackDate: null },
    todayWorkouts: [],
  };
};

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : "Could not refresh health data");
const isUnauthorized = (err: unknown) => (err as { status?: number } | null)?.status === 401;

/** Owns dashboard state and all client-side data loading. */
export function useDashboardData(initial: DashboardInitial) {
  const [authStatus, setAuthStatus] = useState(initial.authStatus);
  const [devices, setDevices] = useState(initial.devices);
  const [metrics, setMetrics] = useState(initial.metrics);
  const [isRefreshing, setRefreshing] = useState(initial.metrics === null);
  const [toast, setToast] = useState<Notice | null>(initial.notice ?? null);
  /** When metrics last arrived from the server; shown in the header and used to revalidate on focus. */
  const [loadedAt, setLoadedAt] = useState<number | null>(() => (initial.metrics ? Date.now() : null));
  const loadedAtRef = useRef(loadedAt);
  useEffect(() => {
    loadedAtRef.current = loadedAt;
  }, [loadedAt]);

  useEffect(() => {
    offlineListener = () => setToast({ kind: "error", text: "You're offline. Showing the last data saved on this device." });
    return () => {
      offlineListener = null;
    };
  }, []);

  const applyMetrics = useCallback((payload: HealthMetricsPayload) => {
    setMetrics(payload);
    setLoadedAt(Date.now());
  }, []);

  /** Surfaces a failure; a 401 means the Google session died, so drop the stale profile and show "Connect Google". */
  const reportError = useCallback((err: unknown) => {
    const unauthorized = isUnauthorized(err);
    if (unauthorized) setAuthStatus((prev) => ({ ...prev, isAuthenticated: false, user: undefined, scopesGranted: [] }));
    setToast(
      unauthorized
        ? { kind: "error", text: "Your Google session has ended, so this data may be out of date.", reconnect: true }
        : { kind: "error", text: errorMessage(err) }
    );
  }, []);

  // Successes dismiss quickly, errors stay longer, and a sign-in problem stays until it is dealt with.
  useEffect(() => {
    if (!toast || toast.reconnect) return;
    const timer = setTimeout(() => setToast(null), toast.kind === "error" ? ERROR_MS : SUCCESS_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const loadMetrics = useCallback(
    (force = false) =>
      fetchMetrics(force).then(applyMetrics, (err: unknown) => {
        setMetrics((prev) => prev ?? emptyPayload()); // never leave the dashboard in a skeleton state
        throw err;
      }),
    [applyMetrics]
  );

  const loadDevices = useCallback(async (force = false) => {
    const data = await getJson<{ devices: PairedDevice[] }>(`/api/health/devices${force ? "?refresh=true" : ""}`);
    setDevices(data.devices ?? []);
  }, []);

  /** Runs a data task with the shared refreshing flag and surfaces failures as a toast. */
  const run = useCallback(async (task: () => Promise<unknown>, successMessage?: string) => {
    setRefreshing(true);
    try {
      await task();
      if (successMessage) setToast({ kind: "success", text: successMessage });
    } catch (err) {
      reportError(err);
    } finally {
      setRefreshing(false);
    }
  }, [reportError]);

  const refreshAll = useCallback(
    (successMessage = "Refreshed latest health metrics") => run(() => Promise.all([loadDevices(true), loadMetrics(true)]), successMessage),
    [run, loadDevices, loadMetrics]
  );

  const toggleDemo = useCallback(async () => {
    const isDemo = !authStatus.isDemo;
    await run(async () => {
      await getJson("/api/auth/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "toggle_demo", isDemo }),
      });
      setAuthStatus((prev) => ({ ...prev, isDemo }));
      await Promise.all([loadDevices(true), loadMetrics(true)]);
    }, isDemo ? "Switched to Demo Sandbox Mode" : "Switched to Live Google Health API");
  }, [authStatus.isDemo, run, loadDevices, loadMetrics]);

  // Mount: drop OAuth redirect flags from the URL and load metrics when the server did not provide them.
  useEffect(() => {
    if (window.location.search) window.history.replaceState({}, "", "/");
    if (initial.metrics) return;
    fetchMetrics(false)
      .then(applyMetrics, (err: unknown) => {
        setMetrics(emptyPayload());
        reportError(err);
      })
      .finally(() => setRefreshing(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally runs once on mount
  }, []);

  // Coming back to the tab after a while: quietly fetch fresh numbers (live mode only; demo data never changes).
  useEffect(() => {
    if (authStatus.isDemo) return;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      const at = loadedAtRef.current;
      if (at !== null && Date.now() - at < STALE_ON_FOCUS_MS) return;
      fetchMetrics(false).then(applyMetrics, reportError);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [authStatus.isDemo, applyMetrics, reportError]);

  return {
    authStatus,
    loadedAt,
    devices,
    metrics: metrics ?? emptyPayload(),
    isInitialLoading: metrics === null,
    isRefreshing,
    toast,
    dismissToast: () => setToast(null),
    refreshAll,
    toggleDemo,
  };
}
