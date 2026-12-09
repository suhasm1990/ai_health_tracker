import { Dashboard } from "@/components/Dashboard";
import type { Notice } from "@/hooks/useDashboardData";
import { buildAuthStatus, getAuthState } from "@/lib/auth";
import { getPairedDevices } from "@/lib/health";
import { getMockDevices, getMockMetrics } from "@/lib/mockData";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** The OAuth callback redirects here with `?connected=true` or `?error=...`. */
function redirectNotice(params: Record<string, string | string[] | undefined>): Notice | null {
  if (params.connected === "true") return { kind: "success", text: "Connected to Google Health API successfully!" };
  if (params.deleted === "true") return { kind: "success", text: "Your stored data was deleted and Google access revoked." };
  const error = Array.isArray(params.error) ? params.error[0] : params.error;
  return error ? { kind: "error", text: `Couldn't connect Google: ${error}`, reconnect: true } : null;
}

export default async function DashboardPage({ searchParams }: { searchParams: SearchParams }) {
  const state = await getAuthState(); // read the session once for the whole render
  const [authStatus, params] = await Promise.all([buildAuthStatus({ state }), searchParams]);
  const notice = redirectNotice(params);

  // Demo mode is fully server-rendered. Live mode ships cached devices now and
  // loads metrics on the client, which knows the user's date and timezone.
  if (authStatus.isDemo) {
    return <Dashboard initialAuthStatus={authStatus} initialDevices={getMockDevices()} initialMetrics={getMockMetrics()} initialNotice={notice} />;
  }
  const devices = await getPairedDevices(false, state).catch(() => []);
  return <Dashboard initialAuthStatus={authStatus} initialDevices={devices} initialMetrics={null} initialNotice={notice} />;
}
