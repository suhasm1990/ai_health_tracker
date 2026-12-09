export type DeviceType = "SMARTWATCH" | "FITNESS_TRACKER" | "SCALE" | "PHONE" | "OTHER";
export type BatteryStatus = "UNKNOWN" | "LOW" | "MEDIUM" | "HIGH" | "CHARGING" | "FULL";
export type DeviceIcon = "watch" | "band" | "scale" | "phone";

export interface PairedDevice {
  id: string;
  name: string;
  displayName: string;
  model: string;
  deviceType: DeviceType;
  manufacturer: string;
  hardwareVersion?: string;
  firmwareVersion?: string;
  /** 0-100 */
  batteryLevel?: number;
  batteryStatus: BatteryStatus;
  /** ISO timestamp */
  lastSyncTime: string;
  iconType: DeviceIcon;
  /** The app or platform its data came through, e.g. "Apple Health" or "Samsung Health". */
  via?: string;
  /** Readings it sends, most telling first (e.g. "steps", "HRV"). */
  sends?: string[];
  /** ISO time of the newest data seen from it. */
  lastDataTime?: string;
  /** ISO time this app first saw data from it; only known with a database. */
  firstSeenTime?: string;
  /** Days it has been quiet while another source still sends. */
  silentDays?: number;
}

export interface IntradayStepPoint {
  /** "HH:00" */
  time: string;
  steps: number;
}

export type HeartRateZone = "Resting" | "Fat Burn" | "Cardio" | "Peak";

export interface IntradayHeartRatePoint {
  time: string;
  bpm: number;
  zone: HeartRateZone;
}

export type SleepStage = "Deep" | "Light" | "REM" | "Awake";

export interface SleepStageSegment {
  stage: SleepStage;
  durationMinutes: number;
  percentage: number;
}

export interface DailyMetricSummary {
  /** ISO date, YYYY-MM-DD */
  date: string;
  /** Short display label, e.g. "Mon" or "Today" */
  label: string;
  steps: number;
  stepsGoal: number;
  activeZoneMinutes: number;
  activeZoneMinutesGoal: number;
  caloriesBurned: number;
  caloriesGoal: number;
  distanceKm: number;
  floors: number;
  restingHeartRate: number | null;
  avgHeartRate: number | null;
  maxHeartRate: number | null;
  /** RMSSD in ms */
  heartRateVariability: number | null;
  /** SpO2 % */
  oxygenSaturation: number | null;
  minOxygenSaturation?: number | null;
  maxOxygenSaturation?: number | null;
  oxygenSaturationSamples?: number;
  /** Average breaths per minute during sleep */
  respiratoryRate: number | null;
  /** Nightly skin temperature, °C; absent on days stored before it was fetched */
  skinTemperatureCelsius?: number | null;
  /** Nightly skin temperature minus the device's own baseline, °C */
  skinTemperatureDeviationCelsius?: number | null;
  sleepDurationMinutes: number;
  sleepScore: number;
  /** Time asleep / time in bed, % */
  sleepEfficiency: number | null;
  sleepStages: SleepStageSegment[];
  sleepStartTime: string | null;
  sleepEndTime: string | null;
  weightKg: number | null;
  heightMeters?: number | null;
  bmi?: number | null;
  bodyFatPercent?: number | null;
  fatBurnMinutes: number;
  cardioPeakMinutes: number;
}

export interface WorkoutSession {
  id: string;
  activityType: string;
  rawType?: string;
  startTime: string;
  endTime: string;
  startIso?: string;
  endIso?: string;
  durationMinutes: number;
  activeMinutes?: number;
  caloriesBurned?: number | null;
  averageHeartRate?: number | null;
  peakHeartRate?: number | null;
  activeZoneMinutes?: number | null;
  distanceKm?: number | null;
  speedKmh?: number | null;
  paceFormatted?: string | null;
  steps?: number | null;
  cadenceSpm?: number | null;
  elevationGainMeters?: number | null;
  sourceDevice?: string | null;
  heartRateZones?: {
    fatBurnMinutes?: number;
    cardioMinutes?: number;
    peakMinutes?: number;
  };
}

export interface DataFreshness {
  /** True when at least one activity rollup exists for today (the device has synced today). */
  syncedToday: boolean;
  /** ISO date of the most recent day that supplied a reading shown as "today"; null when nothing fell back. */
  fallbackDate: string | null;
}

export type VitalKey = "restingHeartRate" | "heartRateVariability" | "respiratoryRate" | "oxygenSaturation" | "skinTemperatureDeviationCelsius";

export interface VitalStats {
  mean: number;
  sd: number;
  /** Nights with a reading */
  n: number;
}

/** Personal averages over the days before today, used as the reference for readiness and briefings. */
export interface PersonalBaseline {
  /** Requested window length in days, e.g. 30. */
  windowDays: number;
  /** Days within the window that actually had data (0 when nothing is stored yet). */
  days: number;
  restingHeartRate: number | null;
  /** RMSSD in ms */
  heartRateVariability: number | null;
  sleepMinutes: number | null;
  steps: number | null;
  /** Mean daily training load (see lib/effort.ts) over the window. Absent on payloads cached before it existed. */
  effortLoad?: number | null;
  /** Spread of each vital over the window, for personal normal ranges (see lib/vitals.ts). */
  vitals?: Partial<Record<VitalKey, VitalStats>>;
  /** "stored": long-term history from the database; "recent": derived from the 7-day window only. */
  source: "stored" | "recent";
}

export interface HealthMetricsPayload {
  today: DailyMetricSummary;
  intradaySteps: IntradayStepPoint[];
  intradayHeartRate: IntradayHeartRatePoint[];
  history7Days: DailyMetricSummary[];
  /**
   * Up to 90 days ending today, oldest first, for the 30- and 90-day chart views. Stored history
   * with the live 7-day window on top; absent without a database (charts then offer 7 days only).
   */
  history?: DailyMetricSummary[];
  freshness: DataFreshness;
  todayWorkouts: WorkoutSession[];
  baseline: PersonalBaseline;
  /** Multi-day wellness patterns from stored history; absent without a database. */
  signals?: WellnessSignals;
}

export interface WellnessMarker {
  metric: "resting heart rate" | "HRV" | "breathing rate" | "skin temperature" | "steps";
  /** Plain description, e.g. "+6 bpm vs your usual 58 bpm" */
  detail: string;
}

export interface WellnessSignals {
  illness: { level: "watch" | "attention"; markers: WellnessMarker[] } | null;
  /** Metrics compared for the illness pattern (with enough baseline). */
  illnessChecked: string[];
  drift: WellnessMarker[];
  /** False until about 3 months of history are stored. */
  driftReady: boolean;
}

export interface UserProfile {
  id: string;
  displayName: string;
  email: string;
  avatarUrl?: string;
}

export interface LlmStatus {
  provider: string;
  model: string;
  hasApiKey: boolean;
  /** Free models the chat can switch between; `available` is false when the server lacks that key. */
  models?: { id: string; label: string; model: string; available: boolean }[];
  /** The picker entry used when the user has not chosen one. */
  defaultModelId?: string;
}

export interface AuthStatus {
  isAuthenticated: boolean;
  isDemo: boolean;
  hasCredentials: boolean;
  user?: UserProfile;
  scopesGranted: string[];
  apiVersion: string;
  llm?: LlmStatus;
  /** In ADMIN_EMAILS: sees /admin and the developer API Explorer. */
  isAdmin?: boolean;
}
