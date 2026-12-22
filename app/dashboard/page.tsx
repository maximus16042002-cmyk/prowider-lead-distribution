import type { Metadata } from "next";
import { getDashboard } from "@/lib/dashboard";
import { Dashboard } from "./dashboard";

export const metadata: Metadata = { title: "Provider dashboard" };
export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const providers = await getDashboard({ search: "", serviceId: null, pages: new Map() });
  // Through JSON so the first render has the same shape as later API responses (dates as text).
  return <Dashboard initial={JSON.parse(JSON.stringify(providers))} />;
}
