import { NextResponse } from "next/server";
import { handleTest } from "@/lib/http";
import { resetDemo } from "@/lib/reset";

export const POST = () =>
  handleTest(async () => {
    await resetDemo();
    return NextResponse.json({ ok: true });
  });
