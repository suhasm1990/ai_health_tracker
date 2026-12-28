import { isAdmin } from "@/lib/admin";
import { getAuthState } from "@/lib/auth";
import { createChangeRequest, listChangeRequests, parseChangeRequest } from "@/lib/changeRequests";
import { getDb } from "@/lib/db";
import { errorResponse, json } from "@/lib/http";

async function admin() {
  const state = await getAuthState();
  const db = getDb();
  const user = state.session?.user;
  return db && user?.id && state.isAuthenticated && isAdmin(state.session) ? { db, userId: user.id, email: user.email ?? "" } : null;
}

/** All change requests, newest first. Admins only; anyone else gets a 404 so the route does not reveal itself. */
export async function GET() {
  const acct = await admin();
  if (!acct) return json({ error: "Not found" }, 404);
  try {
    return json({ items: await listChangeRequests(acct.db) });
  } catch (err) {
    return errorResponse(err, "Failed to load change requests");
  }
}

/** Body: { title, details, area?, kind?: "change" | "bug", images?: dataUrl[] }. */
export async function POST(request: Request) {
  const acct = await admin();
  if (!acct) return json({ error: "Not found" }, 404);
  try {
    const parsed = parseChangeRequest(await request.json().catch(() => null));
    const id = await createChangeRequest(acct.db, acct, parsed);
    return json({ id }, 201);
  } catch (err) {
    return errorResponse(err, "Failed to save change request");
  }
}
