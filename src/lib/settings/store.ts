import { eq } from "drizzle-orm";
import type { AuthState } from "../auth";
import { getDb, userSettings } from "../db";
import { isMissingTable } from "../db/errors";
import { ensureUser } from "../history";
import { sanitizeSettings, type Settings } from "./types";

/** Only connected (non-demo) accounts with a database keep settings on the server. */
const accountOf = (state: AuthState) => {
  const db = getDb();
  const userId = state.session?.user?.id;
  return db && userId && state.isAuthenticated && !state.isDemo ? { db, userId } : null;
};

/** The account's saved settings, or null when it has none (or cannot have any). */
export async function loadSettings(state: AuthState): Promise<{ settings: Settings | null; persistent: boolean }> {
  const account = accountOf(state);
  if (!account) return { settings: null, persistent: false };
  try {
    const [row] = await account.db.select({ data: userSettings.data }).from(userSettings).where(eq(userSettings.userId, account.userId));
    return { settings: row ? sanitizeSettings(row.data) : null, persistent: true };
  } catch (err) {
    if (isMissingTable(err)) return { settings: null, persistent: false };
    throw err;
  }
}

export async function saveSettings(state: AuthState, raw: unknown, timeZone?: string): Promise<{ settings: Settings; persistent: boolean }> {
  const settings = sanitizeSettings(raw);
  const account = accountOf(state);
  if (!account) return { settings, persistent: false };
  try {
    await ensureUser(account.db, state, timeZone);
    await account.db
      .insert(userSettings)
      .values({ userId: account.userId, data: settings })
      .onConflictDoUpdate({ target: userSettings.userId, set: { data: settings, updatedAt: new Date() } });
    return { settings, persistent: true };
  } catch (err) {
    if (isMissingTable(err)) return { settings, persistent: false };
    throw err;
  }
}
