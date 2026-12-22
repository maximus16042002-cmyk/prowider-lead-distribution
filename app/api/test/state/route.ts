import { NextResponse } from "next/server";
import { handleTest } from "@/lib/http";
import { getTestState } from "@/lib/test-state";

export const GET = () =>
  handleTest(async () => NextResponse.json(await getTestState(), { headers: { "Cache-Control": "no-store" } }));
