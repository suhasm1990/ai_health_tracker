export interface PushMessage {
  title: string;
  body: string;
  /** Page to open when tapped. */
  url: string;
  /** Replaces an older notification of the same kind instead of stacking. */
  tag: string;
  /** A fuller version kept in the in-app inbox; never pushed (lock screens cut text short anyway). */
  detail?: string;
}

/** "22:30" -> "10:30 PM". */
export const clock12 = (hhmm: string) => {
  const h = Number(hhmm.slice(0, 2));
  return `${h % 12 || 12}:${hhmm.slice(3)} ${h < 12 ? "AM" : "PM"}`;
};

export const TEST_MESSAGE: PushMessage = { title: "Reminders are on", body: "This is how your reminders will look.", url: "/settings", tag: "aht-test" };
