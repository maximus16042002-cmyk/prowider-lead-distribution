import { NextResponse } from "next/server";
import { z } from "zod";
import { pool } from "@/lib/db";
import { handleTest, readBody } from "@/lib/http";

/** Makes the pretend email service fail, to test that leads survive and emails can be retried. */
export function POST(request: Request) {
  return handleTest(async () => {
    const body = await readBody(request, z.object({ emailDown: z.boolean() }));
    if (body.response) return body.response;
    await pool.query("UPDATE app_settings SET fail_notifications = $1", [body.data.emailDown]);
    return NextResponse.json(body.data);
  });
}
