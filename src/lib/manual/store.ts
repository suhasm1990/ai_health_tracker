import { and, asc, eq, gte } from "drizzle-orm";
import type { AuthState } from "../auth";
import { getDb, manualEntries } from "../db";
import { ensureUser } from "../history";
import { isMissingTable } from "../db/errors";
import { lastDays, shiftIso, todayIso } from "../utils";
import type { ManualEntry, ManualEntryData, ManualKind } from "./types";

export interface ManualStore {
  /** False when entries live only in this server process (demo mode, a guest, or no database). */
  persistent: boolean;
  /** Entries dated on or after `fromIso`, oldest first. */
  list(fromIso: string): Promise<ManualEntry[]>;
  add(entry: { date: string; kind: ManualKind; value: number; data: ManualEntryData }): Promise<ManualEntry>;
  remove(id: string): Promise<boolean>;
}

const MAX_SCOPES = 500;
const MAX_ENTRIES_IN_MEMORY = 400;
const g = globalThis as unknown as { __ghManual?: Map<string, ManualEntry[]> };
const scopes = (g.__ghManual ??= new Map<string, ManualEntry[]>());

const newId = () => `man_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** Demo visitors see a couple of sample entries so the card is not empty. */
function demoEntries(today: string): ManualEntry[] {
  const [twoAgo, yesterday] = lastDays(shiftIso(today, -1), 2);
  const at = new Date().toISOString();
  return [
    { id: "man_demo_weight", date: twoAgo, kind: "weight", value: 72.4, data: { note: "Sample entry" }, createdAt: at },
    { id: "man_demo_swim", date: yesterday, kind: "workout", value: 30, data: { activity: "Swim", note: "Sample entry: pool, no watch" }, createdAt: at },
  ];
}

function memoryStore(key: string, isDemo: boolean, timeZone?: string): ManualStore {
  const get = (): ManualEntry[] => {
    const list = scopes.get(key) ?? (isDemo ? demoEntries(todayIso(timeZone)) : []);
    scopes.delete(key);
    scopes.set(key, list);
    if (scopes.size > MAX_SCOPES) scopes.delete(scopes.keys().next().value!);
    return list;
  };
  return {
    persistent: false,
    list: async (fromIso) => get().filter((e) => e.date >= fromIso).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt)),
    add: async (entry) => {
      const saved: ManualEntry = { id: newId(), ...entry, createdAt: new Date().toISOString() };
      scopes.set(key, [...get(), saved].slice(-MAX_ENTRIES_IN_MEMORY));
      return saved;
    },
    remove: async (id) => {
      const list = get();
      const next = list.filter((e) => e.id !== id);
      scopes.set(key, next);
      return next.length < list.length;
    },
  };
}

let warnedMissingTable = false;

/** Postgres for connected accounts; otherwise in memory, like goals and the journal. */
export function manualStore(state: AuthState, timeZone?: string, guest?: string): ManualStore {
  const db = getDb();
  const userId = state.session?.user?.id;
  const fallback = memoryStore(state.isAuthenticated ? `user:${state.scope}` : `guest:${guest ?? "shared"}`, state.isDemo, timeZone);
  if (!db || !userId || state.isDemo) return fallback;

  const orMemory = async <T>(run: () => Promise<T>, inMemory: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (err) {
      if (!isMissingTable(err)) throw err;
      if (!warnedMissingTable) console.warn("manual_entries does not exist yet: run `npm run db:migrate`. Keeping entries in memory until then.");
      warnedMissingTable = true;
      store.persistent = false;
      return inMemory();
    }
  };

  const store: ManualStore = {
    persistent: true,
    list: (fromIso) =>
      orMemory(async () => {
        const rows = await db
          .select()
          .from(manualEntries)
          .where(and(eq(manualEntries.userId, userId), gte(manualEntries.date, fromIso)))
          .orderBy(asc(manualEntries.date), asc(manualEntries.createdAt));
        return rows.map((r) => ({ id: r.id, date: r.date, kind: r.kind as ManualKind, value: r.value, data: r.data ?? {}, createdAt: r.createdAt.toISOString() }));
      }, () => fallback.list(fromIso)),
    add: (entry) =>
      orMemory(async () => {
        await ensureUser(db, state, timeZone);
        const id = newId();
        const [row] = await db.insert(manualEntries).values({ id, userId, ...entry }).returning({ createdAt: manualEntries.createdAt });
        return { id, ...entry, createdAt: row.createdAt.toISOString() };
      }, () => fallback.add(entry)),
    remove: (id) =>
      orMemory(async () => {
        const rows = await db.delete(manualEntries).where(and(eq(manualEntries.userId, userId), eq(manualEntries.id, id))).returning({ id: manualEntries.id });
        return rows.length > 0;
      }, () => fallback.remove(id)),
  };
  return store;
}
