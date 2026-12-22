import { NextResponse } from "next/server";
import { z } from "zod";
import { pool } from "@/lib/db";
import { errorResponse, handleTest, readBody } from "@/lib/http";

/** Switches a provider on or off, to test that inactive providers get no leads. */
export function POST(request: Request) {
  return handleTest(async () => {
    const body = await readBody(request, z.object({ providerId: z.number().int().min(1).max(32767), isActive: z.boolean() }));
    if (body.response) return body.response;
    const { rowCount } = await pool.query("UPDATE providers SET is_active = $2 WHERE id = $1", [
      body.data.providerId,
      body.data.isActive,
    ]);
    return rowCount ? NextResponse.json(body.data) : errorResponse(404, "No such provider.");
  });
}
