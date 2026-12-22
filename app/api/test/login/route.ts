import { NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, handle, readBody } from "@/lib/http";
import { endTestSession, passwordIsCorrect, startTestSession } from "@/lib/test-session";

export function POST(request: Request) {
  return handle(async () => {
    const body = await readBody(request, z.object({ password: z.string().min(1, "Enter the password.").max(200) }));
    if (body.response) return body.response;
    if (!passwordIsCorrect(body.data.password)) {
      await new Promise((resolve) => setTimeout(resolve, 500)); // slows down guessing
      return errorResponse(401, "That password is not correct.");
    }
    await startTestSession();
    return NextResponse.json({ ok: true });
  });
}

export function DELETE() {
  return handle(async () => {
    await endTestSession();
    return NextResponse.json({ ok: true });
  });
}
