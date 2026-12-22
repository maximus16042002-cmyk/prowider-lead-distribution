import { after, NextResponse } from "next/server";
import { errorResponse, handle, readBody } from "@/lib/http";
import { createLead, leadSchema } from "@/lib/leads";
import { sendNotifications } from "@/lib/notifications";

export const maxDuration = 30;

export function POST(request: Request) {
  return handle(async () => {
    const body = await readBody(request, leadSchema);
    if (body.response) return body.response;

    const result = await createLead(body.data);
    if (result.duplicate) {
      const error = "This mobile number has already sent an enquiry for this service.";
      return errorResponse(409, error, { fields: { mobile: error } });
    }
    // The lead is already saved. Emails go out after the response; a failure is recorded, not lost.
    if (result.status === "allocated") after(() => sendNotifications(result.leadId));
    const { duplicate, ...lead } = result;
    void duplicate;
    return NextResponse.json(lead, { status: 201 });
  });
}
