import { NextResponse } from "next/server";
import { dailyMetricsCsv, exportUserData } from "@/lib/account";
import { getAuthState } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { errorResponse, json } from "@/lib/http";

/** Downloads everything stored about the signed-in user: `?format=json` (default) or `?format=csv` (daily metrics). */
export async function GET(request: Request) {
  const state = await getAuthState();
  const userId = state.session?.user?.id;
  if (!state.isAuthenticated || !userId) return json({ error: "Sign in with Google to export your data" }, 401);
  const db = getDb();
  if (!db) return json({ error: "Nothing is stored: this server has no database, so your data stays with Google" }, 404);

  try {
    const data = await exportUserData(db, userId);
    const csv = new URL(request.url).searchParams.get("format") === "csv";
    const stamp = data.exportedAt.slice(0, 10);
    const body = csv ? dailyMetricsCsv(data.dailyMetrics) : JSON.stringify(data, null, 2);
    return new NextResponse(body, {
      headers: {
        "Content-Type": csv ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="ai-health-tracker-${csv ? "daily-metrics" : "export"}-${stamp}.${csv ? "csv" : "json"}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    return errorResponse(err, "Export failed");
  }
}
