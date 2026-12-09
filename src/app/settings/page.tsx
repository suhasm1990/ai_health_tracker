import type { Metadata } from "next";
import { SettingsView, type OwnerView } from "@/components/settings/SettingsView";
import { loadUserAssessment } from "@/lib/admin";
import { buildAuthStatus, getAuthState } from "@/lib/auth";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Settings | AI Health Tracker", robots: { index: false, follow: false } };

/** What the owner's admin page shows about the signed-in user, trimmed to what is about them. */
async function ownerView(userId: string | undefined): Promise<OwnerView | null> {
  const db = getDb();
  if (!db || !userId) return null;
  try {
    const row = await loadUserAssessment(db, userId);
    if (!row) return null;
    return {
      email: row.email,
      joinedAt: row.createdAt.toISOString(),
      lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
      syncProblem: row.syncProblem?.label ?? null,
      healthStatus: row.healthStatus,
      flags: row.flags.map((f) => ({ severity: f.severity, message: f.message, longTerm: Boolean(f.longTerm) })),
      note: row.note,
      receives: row.receives,
      notReceived: row.notReceived,
      sources: row.sources.filter((s) => !s.retired).map((s) => (s.via ? `${s.name} via ${s.via}` : s.name)),
    };
  } catch (err) {
    console.error("Settings: loading the owner view failed:", err);
    return null;
  }
}

export default async function SettingsPage() {
  const state = await getAuthState();
  const authStatus = await buildAuthStatus({ state });
  const signedIn = state.isAuthenticated && !state.session?.is_demo_mode;
  const owner = signedIn ? await ownerView(state.session?.user?.id) : null;
  return <SettingsView authStatus={authStatus} signedIn={state.isAuthenticated} hasDatabase={Boolean(getDb())} owner={owner} />;
}
