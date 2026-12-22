import { after, NextResponse } from "next/server";
import { handle } from "@/lib/http";
import { retryPendingLeads } from "@/lib/leads";
import { sendNotifications } from "@/lib/notifications";
import { handleWebhook } from "@/lib/payments";
import { requireEnv, SIGNATURE_HEADER } from "@/lib/signature";

export const maxDuration = 60;

/** Payment gateway callback. The signature is checked against the raw body before anything else. */
export function POST(request: Request) {
  return handle(async () => {
    const outcome = await handleWebhook(
      await request.text(),
      request.headers.get(SIGNATURE_HEADER),
      requireEnv("WEBHOOK_SECRET"),
    );
    // A renewed quota may unblock leads that were waiting for this provider.
    if (outcome.result === "activated") {
      after(async () => {
        const { allocated } = await retryPendingLeads();
        if (allocated > 0) await sendNotifications();
      });
    }
    return NextResponse.json({ result: outcome.result, message: outcome.message }, { status: outcome.httpStatus });
  });
}
