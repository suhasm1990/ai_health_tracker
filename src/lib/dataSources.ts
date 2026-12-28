import { and, eq, sql } from "drizzle-orm";
import { dataSources, type Db } from "./db";
import { collectSources, describeSource, misnamedSources, type SourceRecord } from "./health/dataSources";

export interface StoredSource extends SourceRecord {
  /** When this app first saw data from it, which is no earlier than when source tracking began. */
  firstSeenAt: string;
}

/**
 * Upserts the sources found in this read. Readings merge into what is stored, so a
 * reading a source sent last week stays listed even if this read only saw its steps.
 */
export async function saveSources(db: Db, userId: string, sources: SourceRecord[]): Promise<void> {
  if (!sources.length) return;
  const now = new Date();
  await db
    .insert(dataSources)
    .values(
      sources.map((s) => ({
        userId,
        key: s.key,
        name: s.name,
        via: s.via,
        kind: s.kind,
        platform: s.platform,
        manufacturer: s.manufacturer,
        model: s.model,
        packageName: s.packageName,
        metrics: s.metrics,
        lastDataAt: new Date(s.lastDataAt),
        updatedAt: now,
      }))
    )
    .onConflictDoUpdate({
      target: [dataSources.userId, dataSources.key],
      set: {
        name: sql.raw("excluded.name"),
        via: sql.raw("excluded.via"),
        kind: sql.raw("excluded.kind"),
        platform: sql.raw("excluded.platform"),
        manufacturer: sql.raw("coalesce(excluded.manufacturer, data_sources.manufacturer)"),
        model: sql.raw("coalesce(excluded.model, data_sources.model)"),
        packageName: sql.raw("coalesce(excluded.package_name, data_sources.package_name)"),
        metrics: sql.raw("data_sources.metrics || excluded.metrics"),
        lastDataAt: sql.raw("greatest(data_sources.last_data_at, excluded.last_data_at)"),
        updatedAt: sql.raw("excluded.updated_at"),
      },
    });
  await fixMisnamedSources(db, userId, sources);
}

const newest = (a: Record<string, string>, b: Record<string, string>) => {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) if (!out[k] || Date.parse(v) > Date.parse(out[k])) out[k] = v;
  return out;
};

/**
 * Moves rows an older naming got wrong (a RingConn ring saved as "Apple Watch") to the name they
 * get now, so the next read corrects them with no hand edits. History merges into the row this
 * read wrote, keeping the earliest first-seen time, or the row is renamed when there is none.
 */
async function fixMisnamedSources(db: Db, userId: string, live: SourceRecord[]): Promise<void> {
  const stored = await db.select().from(dataSources).where(eq(dataSources.userId, userId));
  for (const fix of misnamedSources(stored, live)) {
    const old = stored.find((r) => r.key === fix.from)!;
    const target = stored.find((r) => r.key === fix.to);
    const where = (key: string) => and(eq(dataSources.userId, userId), eq(dataSources.key, key));
    if (target) {
      await db
        .update(dataSources)
        .set({
          metrics: newest(old.metrics, target.metrics),
          firstSeenAt: old.firstSeenAt < target.firstSeenAt ? old.firstSeenAt : target.firstSeenAt,
          lastDataAt: old.lastDataAt > target.lastDataAt ? old.lastDataAt : target.lastDataAt,
          updatedAt: new Date(),
        })
        .where(where(fix.to));
      await db.delete(dataSources).where(where(fix.from));
    } else {
      await db
        .update(dataSources)
        .set({ ...describeSource(fix.name, old.platform, old.packageName), updatedAt: new Date() })
        .where(where(fix.from));
    }
  }
}

/** Reads a user's sources from Google and stores them. Never throws: sources are extra detail, never a reason to fail a sync. */
export async function recordSources(db: Db, userId: string, token: string): Promise<SourceRecord[]> {
  try {
    const sources = await collectSources(token);
    await saveSources(db, userId, sources);
    return sources;
  } catch (err) {
    console.error(`Recording data sources for user ${userId} failed:`, err);
    return [];
  }
}

type SourceRow = typeof dataSources.$inferSelect;

const toStored = (r: SourceRow): StoredSource => ({
  key: r.key,
  name: r.name,
  via: r.via,
  kind: r.kind as SourceRecord["kind"],
  platform: r.platform,
  manufacturer: r.manufacturer,
  model: r.model,
  packageName: r.packageName,
  metrics: r.metrics,
  lastDataAt: r.lastDataAt.toISOString(),
  firstSeenAt: r.firstSeenAt.toISOString(),
});

/** Stored sources for one user, newest data first. */
export async function loadSources(db: Db, userId: string): Promise<StoredSource[]> {
  const rows = await db.select().from(dataSources).where(eq(dataSources.userId, userId));
  return rows.map(toStored).sort((a, b) => b.lastDataAt.localeCompare(a.lastDataAt));
}

/** Every user's stored sources, newest data first within each user. */
export async function loadAllSources(db: Db): Promise<Map<string, StoredSource[]>> {
  const rows = await db.select().from(dataSources);
  const byUser = new Map<string, StoredSource[]>();
  for (const r of rows) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), toStored(r)]);
  for (const list of byUser.values()) list.sort((a, b) => b.lastDataAt.localeCompare(a.lastDataAt));
  return byUser;
}
