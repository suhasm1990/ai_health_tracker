"use client";

import { useCallback, useEffect, useState } from "react";
import type { ManualEntry } from "@/lib/manual/types";
import { clientLocale } from "@/lib/utils";

export interface ManualPayload {
  today: string;
  entries: ManualEntry[];
  persistent: boolean;
}

async function fetchEntries(): Promise<ManualPayload> {
  const { clientDate, tz } = clientLocale();
  const params = new URLSearchParams({ clientDate });
  if (tz) params.set("tz", tz);
  const res = await fetch(`/api/manual?${params}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Could not load your entries (${res.status})`);
  return body as ManualPayload;
}

async function send(method: "POST" | "DELETE", body: Record<string, unknown>) {
  const { clientDate, tz } = clientLocale();
  const res = await fetch("/api/manual", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, clientDate, tz }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Could not save");
  return data;
}

/** Weight, workouts, water and mood the user typed in; `scope` changing reloads them. */
export function useManualEntries(scope: string) {
  const [data, setData] = useState<ManualPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(
    () =>
      fetchEntries().then(
        (payload) => (setData(payload), setError(null)),
        (err: unknown) => setError(err instanceof Error ? err.message : "Could not load your entries")
      ),
    []
  );

  useEffect(() => {
    let live = true;
    fetchEntries().then(
      (payload) => live && (setData(payload), setError(null)),
      (err: unknown) => live && setError(err instanceof Error ? err.message : "Could not load your entries")
    );
    return () => {
      live = false;
    };
  }, [scope]);

  /** Resolves once saved; throws with the server's reason so the form can show it. */
  const add = useCallback(async (entry: Record<string, unknown>) => {
    const { entry: saved } = (await send("POST", entry)) as { entry: ManualEntry };
    setData((prev) => prev && { ...prev, entries: [...prev.entries, saved].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt)) });
  }, []);

  const remove = useCallback(
    async (id: string) => {
      setData((prev) => prev && { ...prev, entries: prev.entries.filter((e) => e.id !== id) });
      await send("DELETE", { id }).catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not delete"));
      await refresh();
    },
    [refresh]
  );

  return { data, error, refresh, add, remove };
}

/** The newest typed-in weight, if any. */
export const latestManualWeight = (entries: ManualEntry[] | undefined) => [...(entries ?? [])].reverse().find((e) => e.kind === "weight") ?? null;
