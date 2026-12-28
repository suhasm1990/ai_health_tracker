import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ChangeRequests } from "@/components/admin/ChangeRequests";
import { isAdmin } from "@/lib/admin";
import { getAuthState } from "@/lib/auth";
import { listChangeRequests } from "@/lib/changeRequests";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Request a change | AI Health Tracker", robots: { index: false, follow: false } };

export default async function ChangeRequestsPage() {
  const { session, isAuthenticated } = await getAuthState();
  if (!isAuthenticated || !isAdmin(session)) notFound();
  const db = getDb();
  const items = db ? await listChangeRequests(db) : null;
  return <ChangeRequests items={items} />;
}
