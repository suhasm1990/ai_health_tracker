import { targetBedtime, type ReminderKind, type Settings } from "../settings/types";

export interface PushMessage {
  title: string;
  body: string;
  /** Page to open when tapped. */
  url: string;
  /** Replaces an older notification of the same kind instead of stacking. */
  tag: string;
}

/** "22:30" -> "10:30 PM". */
export const clock12 = (hhmm: string) => {
  const h = Number(hhmm.slice(0, 2));
  return `${h % 12 || 12}:${hhmm.slice(3)} ${h < 12 ? "AM" : "PM"}`;
};

const hours = (mins: number) => (mins % 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins / 60}h`);

export function reminderMessage(kind: ReminderKind, settings: Settings, yesterday?: { steps: number } | null): PushMessage {
  if (kind === "morning") {
    const steps = yesterday && yesterday.steps > 0 ? `Yesterday: ${yesterday.steps.toLocaleString("en-US")} steps. ` : "";
    return { title: "Good morning", body: `${steps}Your plan for today is ready.`, url: "/", tag: "aht-morning" };
  }
  return {
    title: "Time to wind down",
    body: `Lights out by ${clock12(targetBedtime(settings))} gets you ${hours(settings.sleepGoalMinutes)} before ${clock12(settings.wakeTime)}.`,
    url: "/",
    tag: "aht-bedtime",
  };
}

export const TEST_MESSAGE: PushMessage = { title: "Reminders are on", body: "This is how your reminders will look.", url: "/settings", tag: "aht-test" };
