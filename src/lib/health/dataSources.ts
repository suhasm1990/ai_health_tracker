import { civilToIso } from "../utils";
import * as api from "./client";
import { appName, formFactorLabel, sourceLabel } from "./sources";

/** What a source is, for its icon and wording. "app" means Google named only the app, not the hardware behind it. */
export type SourceKind = "watch" | "ring" | "band" | "phone" | "scale" | "chest strap" | "app" | "other";

/** A device or app that sent data, with the newest time each kind of reading arrived from it. */
export interface SourceRecord {
  /** Stable id within a user, from the name. */
  key: string;
  /** e.g. "Apple Watch", "Pixel Watch 3", "Samsung Health". */
  name: string;
  /** The app or platform it came through, e.g. "Apple Health", "Samsung Health", "Fitbit". */
  via: string | null;
  kind: SourceKind;
  platform: string | null;
  manufacturer: string | null;
  model: string | null;
  packageName: string | null;
  /** Reading label (e.g. "steps", "HRV") to the newest ISO time it was seen from this source. */
  metrics: Record<string, string>;
  lastDataAt: string;
}

/**
 * Data types sampled for their sources, labelled as the admin page names readings.
 * Lists come back newest first, so a small page shows who is sending now; high-rate
 * types need larger pages so one busy source cannot hide another.
 */
const PROBES: { dataType: string; label: string; pageSize: number }[] = [
  { dataType: "steps", label: "steps", pageSize: 200 },
  { dataType: "heart-rate", label: "heart rate", pageSize: 100 },
  { dataType: "daily-resting-heart-rate", label: "resting heart rate", pageSize: 10 },
  { dataType: "daily-heart-rate-variability", label: "HRV", pageSize: 10 },
  { dataType: "sleep", label: "sleep", pageSize: 10 },
  { dataType: "daily-respiratory-rate", label: "breathing rate", pageSize: 10 },
  { dataType: "daily-sleep-temperature-derivations", label: "skin temperature", pageSize: 10 },
  { dataType: "oxygen-saturation", label: "blood oxygen", pageSize: 20 },
  { dataType: "exercise", label: "workouts", pageSize: 20 },
  { dataType: "weight", label: "weight", pageSize: 5 },
];

/** Order readings are listed in, most telling first. */
export const SOURCE_METRIC_ORDER = PROBES.map((p) => p.label);

const PLATFORM_NAMES: Record<string, string> = {
  FITBIT: "Fitbit",
  HEALTH_CONNECT: "Health Connect",
  HEALTH_KIT: "Apple Health",
  FIT: "Google Fit",
};

const has = (text: string | undefined | null, ...needles: string[]) => needles.some((n) => text?.toLowerCase().includes(n.toLowerCase()));

/** Folds "Google Pixel Watch 3" and "Pixel Watch 3" together, so the paired-device list and telemetry agree. */
export const sourceKey = (name: string) => name.toLowerCase().replace(/\bgoogle\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();

const isAppleSource = (ds: api.DataSource) =>
  ds.platform === "HEALTH_KIT" || ds.device?.manufacturer === "Apple Inc." || has(ds.application?.packageName, "apple.health");

const isWatchSource = (ds: api.DataSource) => ds.device?.formFactor === "WATCH" || has(ds.device?.model, "watch") || has(ds.device?.displayName, "watch");

const isPhoneSource = (ds: api.DataSource) => ds.device?.formFactor === "PHONE" || has(ds.device?.model, "iphone") || has(ds.device?.displayName, "iphone");

/** Apple's own bundle ids, e.g. "com.apple.health" and "com.apple.health.<device id>". */
const isApplePackage = (pkg: string) => pkg.toLowerCase().startsWith("com.apple.");

/** Package name parts that never name the product. */
const PACKAGE_NOISE = new Set(["com", "net", "org", "io", "co", "app", "apps", "ios", "iphone", "ipad", "mobile", "android", "health", "healthkit", "prod", "release"]);

/** A readable name for an app we have not listed, from its package: "com.gdjztech.ringconn" gives "Ringconn". */
export function nameFromPackage(pkg: string): string | undefined {
  const parts = pkg.split(".").filter((p) => p && !PACKAGE_NOISE.has(p.toLowerCase()));
  const last = parts.at(-1);
  return last ? last.charAt(0).toUpperCase() + last.slice(1) : undefined;
}

/**
 * The app other than Apple's that wrote this Apple Health data, e.g. "RingConn", "Oura" or "WHOOP".
 * Google names only the app on that data, with no device, so this is the best name it has.
 */
const thirdPartyAppOf = (ds: api.DataSource) => {
  const pkg = ds.application?.packageName;
  if (!pkg || isApplePackage(pkg)) return undefined;
  return appName(pkg) ?? nameFromPackage(pkg);
};

/** Readings only a worn sensor can take. An iPhone measures none of them, so on Apple Health they come from an Apple Watch. */
const WORN_SENSOR_READINGS = new Set(["heart rate", "resting heart rate", "HRV", "sleep", "breathing rate", "skin temperature", "blood oxygen"]);

/**
 * Human name for a source. Apple data is split by the device that recorded it, always via Apple
 * Health. Data another maker's app wrote (RingConn, Oura, WHOOP, or any app we have not listed)
 * goes by that app, or by the device Google names on it.
 * Google names the device only on some Apple data (the phone on steps, the watch on workouts),
 * so data that names neither goes by what it measures: heart and sleep readings to the Apple
 * Watch, everything else (steps, logged workouts, weight) to the iPhone it was kept on.
 */
export function sourceName(ds: api.DataSource, label?: string): string | undefined {
  if (isAppleSource(ds)) {
    // Another maker's ring, band or app writing to Apple Health goes by its own device or app name.
    const thirdParty = thirdPartyAppOf(ds);
    if (thirdParty) return ds.device?.displayName || thirdParty;
    if (isWatchSource(ds)) return ds.device?.displayName && has(ds.device.displayName, "watch") ? ds.device.displayName : "Apple Watch";
    if (isPhoneSource(ds)) return "iPhone";
    return label && WORN_SENSOR_READINGS.has(label) ? "Apple Watch" : "iPhone";
  }
  return ds.device?.displayName || sourceLabel(ds);
}

function kindOf(ds: api.DataSource, name: string): SourceKind {
  const form = ds.device?.formFactor;
  if (form === "WATCH" || has(name, "watch")) return "watch";
  if (form === "RING" || has(name, "ring", "oura")) return "ring";
  if (form === "PHONE" || has(name, "iphone", "phone")) return "phone";
  if (form === "SCALE" || has(name, "scale", "aria")) return "scale";
  if (form === "CHEST_STRAP") return "chest strap";
  if (form === "FITNESS_BAND" || has(name, "band", "fitbit", "charge", "inspire", "whoop")) return "band";
  return ds.device ? "other" : "app";
}

/** The app or platform a source reached Google through, unless that is the source itself. */
function viaOf(ds: api.DataSource, name: string): string | null {
  if (isAppleSource(ds)) return "Apple Health";
  const app = appName(ds.application?.packageName);
  if (app && sourceKey(app) !== sourceKey(name)) return app;
  const platform = ds.platform ? (PLATFORM_NAMES[ds.platform] ?? null) : null;
  return platform && sourceKey(platform) !== sourceKey(name) ? platform : null;
}

/** When a data point was recorded; daily readings carry only a date, read as midday UTC. */
export function pointTime(pt: api.DataPoint): string | undefined {
  const timed =
    pt.steps?.interval?.endTime ??
    pt.distance?.interval?.endTime ??
    pt.exercise?.interval?.endTime ??
    pt.sleep?.interval?.endTime ??
    // Single readings carry an object here, not a string; reading it as one dropped every heart-rate sample.
    pt.heartRate?.sampleTime?.physicalTime ??
    pt.oxygenSaturation?.sampleTime?.physicalTime ??
    pt.interval?.endTime ??
    pt.sampleTime;
  if (timed) return timed;
  const date =
    pt.dailyRestingHeartRate?.date ??
    pt.dailyHeartRateVariability?.date ??
    pt.dailyRespiratoryRate?.date ??
    pt.dailySleepTemperatureDerivations?.date ??
    pt.oxygenSaturation?.sampleTime?.civilTime?.date ??
    pt.civilEndTime?.date ??
    pt.civilStartTime?.date;
  return date ? `${civilToIso(date)}T12:00:00.000Z` : undefined;
}

const newer = (a: string | undefined, b: string) => (!a || Date.parse(b) > Date.parse(a) ? b : a);

/** Adds one data point's source to `found`, keyed by source name. */
export function addPoint(found: Map<string, SourceRecord>, pt: api.DataPoint, label: string): void {
  const ds = pt.dataSource;
  const name = ds && sourceName(ds, label);
  const at = pointTime(pt);
  if (!ds || !name || !at || Number.isNaN(Date.parse(at))) return;
  // A clock on a device can run ahead; a future time would keep a source "fresh" for good.
  const when = Date.parse(at) > Date.now() ? new Date().toISOString() : at;

  const key = sourceKey(name);
  const existing = found.get(key);
  if (existing) {
    existing.metrics[label] = newer(existing.metrics[label], when);
    existing.lastDataAt = newer(existing.lastDataAt, when);
    existing.model ??= ds.device?.model ?? null;
    return;
  }
  const form = formFactorLabel(ds.device?.formFactor);
  found.set(key, {
    key,
    name,
    via: viaOf(ds, name),
    kind: kindOf(ds, name),
    platform: ds.platform ?? null,
    // A wearable's app writing to Apple Health does not make Apple its maker.
    manufacturer: ds.device?.manufacturer ?? (isAppleSource(ds) && !thirdPartyAppOf(ds) ? "Apple" : null),
    model: ds.device?.model ?? (form && !has(name, form) ? form : null),
    packageName: ds.application?.packageName ?? null,
    metrics: { [label]: when },
    lastDataAt: when,
  });
}

/** Reads the newest points of each probed type and groups them by the device or app that sent them. */
export async function collectSources(token: string): Promise<SourceRecord[]> {
  const pages = await Promise.all(PROBES.map((p) => api.listDataPoints(token, p.dataType, p.pageSize)));
  const found = new Map<string, SourceRecord>();
  pages.forEach((page, i) => {
    for (const pt of page?.dataPoints ?? []) addPoint(found, pt, PROBES[i].label);
  });
  return [...found.values()];
}

const DAY_MS = 86_400_000;
/** A source quiet this long, while another still sends, has likely stopped being worn or syncing. */
export const SOURCE_SILENT_DAYS = 3;
/** Past this, a quiet source is an old device rather than a fresh problem. */
export const SOURCE_RETIRED_DAYS = 30;
/** Another source with data this recent shows the account itself is still syncing. */
const SOURCE_ACTIVE_DAYS = 2;

export const daysSince = (iso: string, now = Date.now()) => Math.floor((now - Date.parse(iso)) / DAY_MS);

/** Days a source has been quiet while another source still sends, or null when that is not the case. */
export function silentDaysOf(source: Pick<SourceRecord, "key" | "lastDataAt">, all: Pick<SourceRecord, "key" | "lastDataAt">[], now = Date.now()): number | null {
  const age = daysSince(source.lastDataAt, now);
  if (age < SOURCE_SILENT_DAYS || age > SOURCE_RETIRED_DAYS) return null;
  return all.some((o) => o.key !== source.key && daysSince(o.lastDataAt, now) < SOURCE_ACTIVE_DAYS) ? age : null;
}

/** Readings a source sent, in display order. */
export const metricsOf = (metrics: Record<string, string>) =>
  Object.keys(metrics).sort((a, b) => (SOURCE_METRIC_ORDER.indexOf(a) + 1 || 99) - (SOURCE_METRIC_ORDER.indexOf(b) + 1 || 99));

/** Names the Apple Health fallback gave data that named no device, before other makers' apps were told apart. */
const APPLE_FALLBACK_NAMES = new Set(["Apple Watch", "iPhone"]);

/**
 * Stored sources an older version of this naming got wrong, with the key each belongs under now.
 * Before other makers' apps were told apart, a RingConn ring's heart and sleep data on Apple Health
 * was saved as "Apple Watch". A row qualifies when another maker's app created it, this read found
 * nothing under its name (a real Apple Watch that is still sending keeps it), and the name it gets
 * today differs.
 */
export function misnamedSources(
  stored: Pick<SourceRecord, "key" | "name" | "platform" | "packageName">[],
  live: Pick<SourceRecord, "key">[]
): { from: string; to: string; name: string }[] {
  const liveKeys = new Set(live.map((l) => l.key));
  const fixes: { from: string; to: string; name: string }[] = [];
  for (const row of stored) {
    if (row.platform !== "HEALTH_KIT" || !APPLE_FALLBACK_NAMES.has(row.name) || liveKeys.has(row.key)) continue;
    const ds: api.DataSource = { platform: row.platform, application: { packageName: row.packageName ?? undefined } };
    if (!thirdPartyAppOf(ds)) continue;
    const name = sourceName(ds);
    if (name && sourceKey(name) !== row.key) fixes.push({ from: row.key, to: sourceKey(name), name });
  }
  return fixes;
}

/** Fields of a source that follow from its name and where it came from, for renaming a stored row. */
export function describeSource(name: string, platform: string | null, packageName: string | null): Pick<SourceRecord, "key" | "name" | "via" | "kind" | "manufacturer"> {
  const ds: api.DataSource = { platform: platform ?? undefined, application: { packageName: packageName ?? undefined } };
  return { key: sourceKey(name), name, via: viaOf(ds, name), kind: kindOf(ds, name), manufacturer: null };
}
