import { eq, sql } from "drizzle-orm";
import { getDb, userSettings } from "../db";
import { completeText } from "../llm/complete";
import { EMPTY_ROUTINE, mentionsSchedule, parseRoutine, ROUTINE_SYSTEM_PROMPT, routineKey, type CachedRoutine, type Routine } from "./routine";

/**
 * The routine in `memories` (oldest first). Uses `cached` when it was worked out for the same list.
 * Null when the model could not be asked or answered badly, so the caller doesn't cache a failure.
 */
export async function routineFromMemories(memories: string[], cached?: CachedRoutine | null, complete = completeText): Promise<CachedRoutine | null> {
  const key = routineKey(memories);
  if (cached?.key === key) return cached;
  if (!mentionsSchedule(memories)) return { key, ...EMPTY_ROUTINE };
  try {
    const routine = parseRoutine(await complete(ROUTINE_SYSTEM_PROMPT, memories.map((m) => `- ${m}`).join("\n")));
    return routine && { key, ...routine };
  } catch (err) {
    console.warn("Reading the routine from coach memories failed:", (err as Error)?.message);
    return null;
  }
}

/** Routines this server process already worked out, by memory list, so a warm server asks the model once. */
const g = globalThis as unknown as { __ghRoutines?: Map<string, CachedRoutine> };
const recent = (g.__ghRoutines ??= new Map<string, CachedRoutine>());
const MAX_CACHED = 500;

/**
 * The user's routine from their coach memories, for the dashboard and the chat. Kept on the
 * user's settings row (beside the reminder state) once worked out, so the hourly reminder job and
 * every page load share one model call per change of memories.
 */
export async function loadRoutine(userId: string | null | undefined, memories: string[]): Promise<Routine> {
  if (memories.length === 0) return EMPTY_ROUTINE;
  const key = routineKey(memories);
  const warm = recent.get(key);
  if (warm) return warm;
  const db = userId ? getDb() : null;
  let stored: CachedRoutine | null = null;
  if (db && userId) {
    const [row] = await db.select({ state: userSettings.reminderState }).from(userSettings).where(eq(userSettings.userId, userId)).catch(() => []);
    stored = row?.state?.routine ?? null;
  }
  const routine = await routineFromMemories(memories, stored);
  if (!routine) return EMPTY_ROUTINE;
  recent.set(key, routine);
  if (recent.size > MAX_CACHED) recent.delete(recent.keys().next().value!);
  if (db && userId && routine !== stored) {
    // Merged in rather than written whole, so a reminder run's own state is left as it is.
    await db
      .update(userSettings)
      .set({ reminderState: sql`coalesce(${userSettings.reminderState}, '{}'::jsonb) || jsonb_build_object('routine', ${JSON.stringify(routine)}::jsonb)` })
      .where(eq(userSettings.userId, userId))
      .catch((err) => console.warn("Saving the routine failed:", (err as Error)?.message));
  }
  return routine;
}
