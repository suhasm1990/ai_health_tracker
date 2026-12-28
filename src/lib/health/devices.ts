import { AuthError, getAuthState, getValidAccessToken, type AuthState } from "../auth";
import { eq } from "drizzle-orm";
import { cached, getCached, setCached } from "../cache";
import { loadSources, saveSources } from "../dataSources";
import { getDb, users } from "../db";
import { getMockDevices } from "../mockData";
import type { BatteryStatus, DeviceIcon, PairedDevice } from "../types";
import { isPositive } from "../utils";
import * as api from "./client";
import { collectSources, metricsOf, silentDaysOf, sourceKey, type SourceKind, type SourceRecord } from "./dataSources";

const DEVICES_TTL_MS = 2 * 60 * 1000;
/** Sources seen in earlier discoveries are remembered so a device that has not synced recently does not vanish. */
const KNOWN_TTL_MS = 24 * 60 * 60 * 1000;

/** Paired hardware plus platforms (Apple Health, Health Connect) discovered from live telemetry. */
export async function getPairedDevices(force = false, auth?: AuthState): Promise<PairedDevice[]> {
  const state = auth ?? (await getAuthState());
  if (state.isDemo) return getMockDevices();
  return cached(`${state.scope}:devices`, DEVICES_TTL_MS, () => discoverDevices(state), { force });
}

async function discoverDevices(state: AuthState): Promise<PairedDevice[]> {
  const token = await getValidAccessToken(state.session);
  if (!token) throw new AuthError();

  const knownKey = `${state.scope}:devices-known`;
  const found = new Map<string, PairedDevice>((getCached<PairedDevice[]>(knownKey) ?? []).map((d) => [sourceKey(d.displayName), { ...d }]));

  const [paired, live] = await Promise.all([api.listPairedDevices(token), collectSources(token)]);
  const sources = await withStoredHistory(state, live);

  paired?.pairedDevices?.forEach((raw, i) => {
    const device = mapPairedDevice(raw, i);
    found.set(sourceKey(device.displayName), device);
  });
  for (const source of sources) mergeSource(found, source, sources);

  const devices = Array.from(found.values());
  setCached(knownKey, devices, KNOWN_TTL_MS);
  return devices;
}

/**
 * With a database, stores what this read found and returns every recorded source, so a
 * device that has gone quiet stays listed with when it last sent data and when it was first seen.
 */
async function withStoredHistory(state: AuthState, live: SourceRecord[]): Promise<(SourceRecord & { firstSeenAt?: string })[]> {
  const db = getDb();
  const userId = state.session?.user?.id;
  if (!db || !userId) return live;
  try {
    // The nightly sync owns the user row; without it, the insert would fail its foreign key.
    const [row] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId));
    if (!row) return live;
    await saveSources(db, userId, live);
    return await loadSources(db, userId);
  } catch (err) {
    console.error("Storing data sources failed:", err);
    return live;
  }
}

/* ---------- official pairedDevices ---------- */

const has = (text: string | undefined, ...needles: string[]) => needles.some((n) => text?.toLowerCase().includes(n));

function parseBattery(raw: api.RawPairedDevice): { batteryLevel?: number; batteryStatus: BatteryStatus } {
  const level = [raw.batteryLevel, raw.batteryPercentage, raw.battery?.level, raw.battery?.percentage].find(isPositive);
  const status = (raw.batteryStatus ?? "").toUpperCase();
  const batteryStatus: BatteryStatus = status.includes("CHARG")
    ? "CHARGING"
    : has(status, "low", "empty")
      ? "LOW"
      : status.includes("MED")
        ? "MEDIUM"
        : has(status, "high", "full")
          ? "HIGH"
          : "UNKNOWN";
  return { batteryLevel: level === undefined ? undefined : Math.round(level <= 1 ? level * 100 : level), batteryStatus };
}

function mapPairedDevice(raw: api.RawPairedDevice, idx: number): PairedDevice {
  const displayName = raw.displayName || raw.deviceVersion || raw.model || `Device ${idx + 1}`;
  const isScale = has(displayName, "scale", "aria") || raw.deviceType === "SCALE";
  const isWatch = !isScale && (has(displayName, "watch") || raw.deviceType === "SMARTWATCH");
  return {
    id: raw.name?.split("/").pop() || `device-${idx}`,
    name: raw.name || "",
    displayName,
    model: raw.deviceVersion || raw.model || displayName,
    deviceType: isScale ? "SCALE" : isWatch ? "SMARTWATCH" : "FITNESS_TRACKER",
    manufacturer: "Google / Fitbit",
    hardwareVersion: raw.deviceVersion || "1.0",
    firmwareVersion: "Latest",
    ...parseBattery(raw),
    lastSyncTime: raw.lastSyncTime || new Date().toISOString(),
    iconType: isScale ? "scale" : isWatch ? "watch" : "band",
  };
}

/* ---------- sources found in telemetry ---------- */

const ICONS: Record<SourceKind, DeviceIcon> = { watch: "watch", ring: "band", band: "band", phone: "phone", scale: "scale", "chest strap": "band", app: "phone", other: "band" };
const TYPES: Record<SourceKind, PairedDevice["deviceType"]> = {
  watch: "SMARTWATCH",
  ring: "FITNESS_TRACKER",
  band: "FITNESS_TRACKER",
  phone: "FITNESS_TRACKER",
  scale: "SCALE",
  "chest strap": "FITNESS_TRACKER",
  app: "FITNESS_TRACKER",
  other: "FITNESS_TRACKER",
};

function mergeSource(found: Map<string, PairedDevice>, source: SourceRecord & { firstSeenAt?: string }, all: SourceRecord[]): void {
  const details = {
    via: source.via ?? undefined,
    sends: metricsOf(source.metrics),
    lastDataTime: source.lastDataAt,
    firstSeenTime: source.firstSeenAt,
    silentDays: silentDaysOf(source, all) ?? undefined,
  };
  const existing = found.get(source.key);
  if (existing) {
    // A paired Fitbit or Pixel device keeps its own battery and sync time; telemetry adds what it sends.
    Object.assign(existing, details);
    if (Date.parse(source.lastDataAt) > Date.parse(existing.lastSyncTime)) existing.lastSyncTime = source.lastDataAt;
    return;
  }
  const isApple = source.platform === "HEALTH_KIT" || source.via === "Apple Health";
  found.set(source.key, {
    id: source.key.replace(/\s+/g, "-"),
    name: `users/me/devices/${source.key.replace(/\s+/g, "-")}`,
    displayName: source.name,
    model: [source.model && source.model !== source.name ? source.model : null, source.via ? `via ${source.via}` : null].filter(Boolean).join(" ") || source.name,
    deviceType: TYPES[source.kind] ?? "FITNESS_TRACKER",
    // On Apple Health only the watch and phone are Apple's; a ring like RingConn goes by its own name.
    manufacturer: source.manufacturer || (isApple ? (source.kind === "watch" || source.kind === "phone" ? "Apple" : source.name) : source.via || "Health Connect"),
    hardwareVersion: undefined,
    firmwareVersion: source.via ?? "Connected",
    batteryStatus: "UNKNOWN",
    lastSyncTime: source.lastDataAt,
    iconType: ICONS[source.kind] ?? "band",
    ...details,
  });
}
