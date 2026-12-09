import { deleteUserData } from "@/lib/account";
import { getAuthState } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { errorResponse, json } from "@/lib/http";
import { clearSessionCookie } from "@/lib/session";

/**
 * Deletes everything stored about the signed-in user, revokes Google access and signs out.
 * The client must send `{ "confirm": "DELETE" }` so a stray request can't wipe an account.
 */
export async function DELETE(request: Request) {
  const body = (await request.json().catch(() => null)) as { confirm?: unknown } | null;
  if (body?.confirm !== "DELETE") return json({ error: 'Send { "confirm": "DELETE" } to delete your data' }, 400);
  const state = await getAuthState();
  if (!state.session?.user?.id && !state.session?.access_token) return json({ error: "Sign in with Google first" }, 401);

  try {
    const result = await deleteUserData(getDb(), state);
    const res = json({ deleted: true, ...result });
    clearSessionCookie(res);
    return res;
  } catch (err) {
    return errorResponse(err, "Deleting your data failed");
  }
}
