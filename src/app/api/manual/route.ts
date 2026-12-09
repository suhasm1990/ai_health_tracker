import { getAuthState } from "@/lib/auth";
import { guestId } from "@/lib/goals/guest";
import { errorResponse, json } from "@/lib/http";
import { manualStore } from "@/lib/manual/store";
import { MANUAL_BACKFILL_DAYS, parseManualEntry } from "@/lib/manual/types";
import { isValidIsoDate, shiftIso, todayIso } from "@/lib/utils";

const tzParam = (value: unknown) => (typeof value === "string" && value.length <= 64 ? value : undefined);

/** Entries from the last 30 days, oldest first. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const tz = tzParam(url.searchParams.get("tz"));
  const clientDate = url.searchParams.get("clientDate");
  const today = isValidIsoDate(clientDate) ? clientDate : todayIso(tz);
  try {
    const store = manualStore(await getAuthState(), tz, await guestId());
    return json({ today, entries: await store.list(shiftIso(today, -MANUAL_BACKFILL_DAYS)), persistent: store.persistent });
  } catch (err) {
    return errorResponse(err, "Failed to load manual entries");
  }
}

/** Body: { kind, value, date, activity?, distanceKm?, note? }; dates up to 30 days back, never in the future. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const tz = tzParam(body?.tz);
  const today = isValidIsoDate(body?.clientDate) ? body.clientDate : todayIso(tz);
  if (!isValidIsoDate(body?.date) || body.date > today || body.date < shiftIso(today, -MANUAL_BACKFILL_DAYS)) {
    return json({ error: `date must be within the last ${MANUAL_BACKFILL_DAYS} days` }, 400);
  }
  const parsed = parseManualEntry(body);
  if ("error" in parsed) return json({ error: parsed.error }, 400);
  try {
    const store = manualStore(await getAuthState(), tz, await guestId());
    return json({ entry: await store.add({ date: body.date, ...parsed }), persistent: store.persistent });
  } catch (err) {
    return errorResponse(err, "Failed to save entry");
  }
}

/** Body: { id }. */
export async function DELETE(request: Request) {
  const body = await request.json().catch(() => null);
  if (typeof body?.id !== "string" || body.id.length > 64) return json({ error: "Missing entry id" }, 400);
  try {
    const store = manualStore(await getAuthState(), tzParam(body?.tz), await guestId());
    return (await store.remove(body.id)) ? json({ removed: true }) : json({ error: "Entry not found" }, 404);
  } catch (err) {
    return errorResponse(err, "Failed to delete entry");
  }
}
