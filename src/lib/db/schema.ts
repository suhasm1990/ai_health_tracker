import { date, index, integer, jsonb, pgTable, primaryKey, real, text, timestamp } from "drizzle-orm/pg-core";
import type { Goal } from "../goals/types";
import type { ManualEntryData } from "../manual/types";
import type { ReminderState, Settings } from "../settings/types";
import type { SyncErrorKind } from "../syncErrors";
import type { DailyMetricSummary, HealthMetricsPayload, WorkoutSession } from "../types";

const tstz = (name: string) => timestamp(name, { withTimezone: true });

export const users = pgTable("users", {
  /** Google subject id */
  id: text("id").primaryKey(),
  email: text("email").notNull().default(""),
  displayName: text("display_name"),
  /** AES-256-GCM encrypted refresh token */
  refreshTokenEnc: text("refresh_token_enc"),
  /** IANA time zone */
  timeZone: text("time_zone"),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
  lastSyncedAt: tstz("last_synced_at"),
  backfilledAt: tstz("backfilled_at"),
  /** When the nightly job last started on this user, whatever the outcome; tells a failing sync from a job that never ran. */
  lastSyncAttemptAt: tstz("last_sync_attempt_at"),
  /** Why the latest attempt failed; cleared when a sync succeeds. */
  lastSyncError: text("last_sync_error").$type<SyncErrorKind>(),
  lastSyncErrorAt: tstz("last_sync_error_at"),
  /** Short error message for the admin, never a token. */
  lastSyncErrorDetail: text("last_sync_error_detail"),
});

export const dailyMetrics = pgTable(
  "daily_metrics",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    steps: integer("steps").notNull().default(0),
    activeZoneMinutes: integer("active_zone_minutes").notNull().default(0),
    caloriesBurned: integer("calories_burned").notNull().default(0),
    distanceKm: real("distance_km").notNull().default(0),
    restingHeartRate: integer("resting_heart_rate"),
    heartRateVariability: integer("heart_rate_variability"),
    sleepMinutes: integer("sleep_minutes").notNull().default(0),
    sleepScore: integer("sleep_score").notNull().default(0),
    readinessScore: integer("readiness_score"),
    data: jsonb("data").$type<DailyMetricSummary>().notNull(),
    updatedAt: tstz("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.date] })]
);

export const workouts = pgTable(
  "workouts",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    activityType: text("activity_type").notNull(),
    durationMinutes: integer("duration_minutes").notNull().default(0),
    data: jsonb("data").$type<WorkoutSession>().notNull(),
    updatedAt: tstz("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.id] }), index("workouts_user_date_idx").on(t.userId, t.date)]
);

/** Last live dashboard payload per user and day, shared across server instances to avoid refetching from Google. */
export const liveSnapshots = pgTable(
  "live_snapshots",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    payload: jsonb("payload").$type<HealthMetricsPayload>().notNull(),
    fetchedAt: tstz("fetched_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.date] })]
);

/** Training programs and activity goals; the full goal (including a generated plan) lives in `data`. */
export const goals = pgTable(
  "goals",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    status: text("status").notNull().default("active"),
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }).notNull(),
    data: jsonb("data").$type<Goal>().notNull(),
    createdAt: tstz("created_at").notNull().defaultNow(),
    updatedAt: tstz("updated_at").notNull().defaultNow(),
  },
  (t) => [index("goals_user_status_idx").on(t.userId, t.status)]
);

/** Lasting facts the coach keeps about a user (an injury, a schedule, a preference), shown to them and editable. */
export const coachMemories = pgTable(
  "coach_memories",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    text: text("text").notNull(),
    createdAt: tstz("created_at").notNull().defaultNow(),
  },
  (t) => [index("coach_memories_user_idx").on(t.userId)]
);

/** One logged habit per user, day and habit (e.g. alcohol on 2026-11-20), used to find what affects recovery. */
export const journalEntries = pgTable(
  "journal_entries",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    habit: text("habit").notNull(),
    amount: real("amount"),
    note: text("note"),
    createdAt: tstz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.date, t.habit] })]
);

/**
 * A device or app that has sent a user's health data, as named by Google Health
 * (e.g. "Apple Watch" via Apple Health, or "Samsung Health" via Health Connect).
 * `metrics` maps each reading it sent (e.g. "steps") to the newest time it was seen.
 */
export const dataSources = pgTable(
  "data_sources",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    via: text("via"),
    kind: text("kind").notNull(),
    platform: text("platform"),
    manufacturer: text("manufacturer"),
    model: text("model"),
    packageName: text("package_name"),
    metrics: jsonb("metrics").$type<Record<string, string>>().notNull(),
    firstSeenAt: tstz("first_seen_at").notNull().defaultNow(),
    lastDataAt: tstz("last_data_at").notNull(),
    updatedAt: tstz("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })]
);

/** Per-account settings (goals, units, wake time, reminders), so they follow the user across devices. */
export const userSettings = pgTable("user_settings", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  data: jsonb("data").$type<Settings>().notNull(),
  /** Which reminders went out on which local date, so an hourly job never sends one twice. */
  reminderState: jsonb("reminder_state").$type<ReminderState>().notNull().default({}),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
});

/**
 * Readings the user typed in (weight, a workout the watch missed, water, mood). Kept apart from
 * device data so a manual value is always labelled as manual and never passes for a device reading.
 */
export const manualEntries = pgTable(
  "manual_entries",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    kind: text("kind").notNull(),
    /** Weight in kg, workout minutes, water in ml, mood 1-5. */
    value: real("value").notNull(),
    data: jsonb("data").$type<ManualEntryData>().notNull().default({}),
    createdAt: tstz("created_at").notNull().defaultNow(),
  },
  (t) => [index("manual_entries_user_date_idx").on(t.userId, t.date)]
);

/** A browser that agreed to receive reminders for this user. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    endpoint: text("endpoint").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: tstz("created_at").notNull().defaultNow(),
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)]
);

/**
 * Every reminder the app pushed, so the full text can be read in the app after the system
 * notification is gone or cut short. Tapping a notification opens its entry here.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** "morning", "bedtime" or "test". */
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    /** What the lock screen showed. */
    body: text("body").notNull(),
    /** A fuller version written for the app; null for older or simpler reminders. */
    detail: text("detail"),
    createdAt: tstz("created_at").notNull().defaultNow(),
    readAt: tstz("read_at"),
  },
  (t) => [index("notifications_user_created_idx").on(t.userId, t.createdAt)]
);

export type NotificationRow = typeof notifications.$inferSelect;

export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;
export type DailyMetricRow = typeof dailyMetrics.$inferSelect;
export type NewDailyMetricRow = typeof dailyMetrics.$inferInsert;
export type WorkoutRow = typeof workouts.$inferSelect;
export type NewWorkoutRow = typeof workouts.$inferInsert;

/**
 * Changes to the app that an admin asked for. Claude reads the open ones, builds each as a
 * pull request for the owner to review, and records the PR here, so the admin sees progress.
 */
export const changeRequests = pgTable(
  "change_requests",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** Copied at submit time, so the request still says who asked if the account goes. */
    email: text("email").notNull(),
    title: text("title").notNull(),
    details: text("details").notNull(),
    /** Where in the app it applies, e.g. "Today" or "/admin". */
    area: text("area"),
    /** "change" or "bug". */
    kind: text("kind").notNull().default("change"),
    /** new, building, pr_open, needs_info, done or declined. */
    status: text("status").notNull().default("new"),
    prUrl: text("pr_url"),
    /** Claude's or the owner's reply shown to the admin: a question, or why it was declined. */
    response: text("response"),
    createdAt: tstz("created_at").notNull().defaultNow(),
    updatedAt: tstz("updated_at").notNull().defaultNow(),
  },
  (t) => [index("change_requests_status_created_idx").on(t.status, t.createdAt)]
);

/** Screenshots attached to a change request, shrunk in the browser before upload. */
export const changeRequestImages = pgTable(
  "change_request_images",
  {
    id: text("id").primaryKey(),
    requestId: text("request_id").notNull().references(() => changeRequests.id, { onDelete: "cascade" }),
    /** Order the admin attached them in. */
    position: integer("position").notNull().default(0),
    contentType: text("content_type").notNull(),
    /** Base64 image bytes; small enough after resizing to keep in the database. */
    data: text("data").notNull(),
    createdAt: tstz("created_at").notNull().defaultNow(),
  },
  (t) => [index("change_request_images_request_idx").on(t.requestId, t.position)]
);
