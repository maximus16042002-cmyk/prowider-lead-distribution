import type { Metadata } from "next";
import { hasTestSession } from "@/lib/test-session";
import { getTestState } from "@/lib/test-state";
import { Login } from "./login";
import { TestPanel, type TestState } from "./test-panel";

export const metadata: Metadata = { title: "Test tools", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function TestToolsPage() {
  if (!(await hasTestSession())) return <Login />;
  return <TestPanel initial={JSON.parse(JSON.stringify(await getTestState())) as TestState} />;
}
