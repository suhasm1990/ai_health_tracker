import { isAdmin } from "@/lib/admin";
import { getAuthState } from "@/lib/auth";
import { loadChangeRequestImage } from "@/lib/changeRequests";
import { getDb } from "@/lib/db";

/** One screenshot from a change request, for admins only. */
export async function GET(_: Request, ctx: { params: Promise<{ id: string }> }) {
  const state = await getAuthState();
  const db = getDb();
  if (!db || !state.isAuthenticated || !isAdmin(state.session)) return new Response(null, { status: 404 });
  const { id } = await ctx.params;
  const image = await loadChangeRequestImage(db, id);
  if (!image) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(image.bytes), {
    headers: { "Content-Type": image.contentType, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" },
  });
}
