import { NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, handle, readBody } from "@/lib/http";
import { subscribe } from "@/lib/payments";

const schema = z.object({ providerId: z.number({ error: "Choose a provider." }).int().min(1).max(32767) });

/** Creates a pending payment. The subscription starts only when the payment webhook arrives. */
export function POST(request: Request) {
  return handle(async () => {
    const body = await readBody(request, schema);
    if (body.response) return body.response;
    const payment = await subscribe(body.data.providerId);
    if (!payment) return errorResponse(404, "No such provider.");
    return NextResponse.json(
      {
        paymentId: payment.id,
        providerId: payment.provider_id,
        amountPaise: payment.amount_paise,
        currency: payment.currency,
        status: payment.status,
      },
      { status: 201 },
    );
  });
}
