import { NextResponse } from "next/server";
import { z } from "zod";
import { handleTest, readBody } from "@/lib/http";
import { retryPendingLeads } from "@/lib/leads";
import { sendNotifications } from "@/lib/notifications";

export const maxDuration = 60;

export function POST(request: Request) {
  return handleTest(async () => {
    const body = await readBody(request, z.object({ what: z.enum(["allocations", "notifications"]) }));
    if (body.response) return body.response;
    if (body.data.what === "notifications") return NextResponse.json(await sendNotifications());
    const result = await retryPendingLeads();
    if (result.allocated > 0) await sendNotifications();
    return NextResponse.json({ ...result, stillPending: result.tried - result.allocated });
  });
}
