import { getAuthState } from "@/lib/auth";
import { guestId } from "@/lib/goals/guest";
import { loadGoals, setSessionSkipped } from "@/lib/goals/service";
import { goalHandlers } from "@/lib/goals/tools";
import { goalStore } from "@/lib/goals/store";
import { errorResponse, json } from "@/lib/http";
import { isValidIsoDate } from "@/lib/utils";

const tzParam = (url: URL) => {
  const tz = url.searchParams.get("tz");
  return tz && tz.length <= 64 ? tz : undefined;
};

/** Active goals with live progress, badges and nudges, plus suggestions for new ones. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const clientDate = url.searchParams.get("clientDate");
  try {
    return json(await loadGoals({ state: await getAuthState(), clientDate: isValidIsoDate(clientDate) ? clientDate : undefined, clientTz: tzParam(url), guestId: await guestId() }));
  } catch (err) {
    return errorResponse(err, "Failed to load goals");
  }
}

/** Archives one of the caller's own goals. */
export async function DELETE(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  if (!id || id.length > 64) return json({ error: "Missing goal id" }, 400);
  try {
    const removed = await goalStore(await getAuthState(), tzParam(url), await guestId()).archive(id);
    return removed ? json({ archived: true }) : json({ error: "Goal not found" }, 404);
  } catch (err) {
    return errorResponse(err, "Failed to archive goal");
  }
}

/** Marks a planned run as skipped, or takes that back: `{ goalId?, date, skipped }`. */
export async function PATCH(request: Request) {
  const url = new URL(request.url);
  const body = (await request.json().catch(() => null)) as { goalId?: unknown; date?: unknown; skipped?: unknown } | null;
  const date = body?.date;
  if (!isValidIsoDate(date) || typeof body?.skipped !== "boolean") return json({ error: "Send a date (YYYY-MM-DD) and skipped (true or false)" }, 400);
  const goalId = typeof body.goalId === "string" && body.goalId.length <= 64 ? body.goalId : undefined;
  const clientDate = url.searchParams.get("clientDate");
  try {
    const result = await setSessionSkipped(
      { state: await getAuthState(), clientDate: isValidIsoDate(clientDate) ? clientDate : undefined, clientTz: tzParam(url), guestId: await guestId() },
      goalId,
      date,
      body.skipped
    );
    return result.ok ? json({ saved: true, skipped: body.skipped, date }) : json({ error: result.error }, result.status);
  } catch (err) {
    return errorResponse(err, "Failed to update the session");
  }
}

/**
 * Creates a goal from the form, the same way the coach does in chat:
 * `{ kind: "activity", metric, target, startDate, endDate, unit?, title? }` or
 * `{ kind: "program", raceName, raceDate, distance, goalTime?, unit? }`.
 */
export async function POST(request: Request) {
  const url = new URL(request.url);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const handler = body?.kind === "activity" ? goalHandlers.create_activity_goal : body?.kind === "program" ? goalHandlers.create_training_plan : null;
  if (!body || !handler) return json({ error: 'Send kind "activity" or "program"' }, 400);
  // Only the fields the form sends; strings capped so a request can't store anything large.
  const args = Object.fromEntries(
    Object.entries(body)
      .filter(([k]) => k !== "kind")
      .map(([k, v]) => [k, typeof v === "string" ? v.slice(0, 120) : v])
      .filter(([, v]) => typeof v === "string" || typeof v === "number")
  );
  const clientDate = url.searchParams.get("clientDate");
  try {
    const ctx = { state: await getAuthState(), clientDate: isValidIsoDate(clientDate) ? clientDate : undefined, clientTz: tzParam(url), guestId: await guestId() };
    const result = await handler(args, ctx);
    const data = result.data as { saved?: boolean; error?: string };
    return data.saved ? json({ saved: true, summary: result.summary.resultSummary }) : json({ error: data.error ?? "Could not save the goal" }, 400);
  } catch (err) {
    return errorResponse(err, "Failed to create the goal");
  }
}
