import { getAuthState } from "@/lib/auth";
import { errorResponse, json } from "@/lib/http";
import { loadSettings, saveSettings } from "@/lib/settings/store";

/** The signed-in user's saved settings; `settings` is null for guests and accounts that never saved any. */
export async function GET() {
  try {
    return json(await loadSettings(await getAuthState()));
  } catch (err) {
    return errorResponse(err, "Failed to load settings");
  }
}

/** Body: the full settings object (anything invalid falls back to defaults), plus `tz`. */
export async function PUT(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return json({ error: "Expected a settings object" }, 400);
  const tz = typeof body.tz === "string" && body.tz.length <= 64 ? body.tz : undefined;
  try {
    return json(await saveSettings(await getAuthState(), body.settings ?? body, tz));
  } catch (err) {
    return errorResponse(err, "Failed to save settings");
  }
}
