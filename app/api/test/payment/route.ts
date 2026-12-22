import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { POST as webhook } from "@/app/api/webhook/payment-success/route";
import { pool } from "@/lib/db";
import { errorResponse, handleTest, readBody } from "@/lib/http";
import { subscribe, type PaymentEvent } from "@/lib/payments";
import { requireEnv, SIGNATURE_HEADER, signPayload } from "@/lib/signature";

export const maxDuration = 60;

const schema = z.object({
  providerId: z.number().int().min(1).max(32767),
  scenario: z.enum(["success", "failed", "duplicate", "invalid_signature"]),
});

async function providerState(providerId: number) {
  const { rows } = await pool.query(
    `SELECT s.status AS subscription, COALESCE(q.used, 0) AS used, COALESCE(q.quota, p.monthly_quota) AS quota
       FROM providers p LEFT JOIN subscriptions s ON s.provider_id = p.id
       LEFT JOIN provider_quota q ON q.provider_id = p.id AND q.month = current_month() WHERE p.id = $1`,
    [providerId],
  );
  return rows[0];
}

/**
 * Plays the part of the payment gateway: opens a payment, signs an event and passes it to the
 * real webhook handler. The secret stays on the server and is never sent to the browser.
 */
export function POST(request: Request) {
  return handleTest(async () => {
    const body = await readBody(request, schema);
    if (body.response) return body.response;
    const { providerId, scenario } = body.data;

    const payment = await subscribe(providerId);
    if (!payment) return errorResponse(404, "No such provider.");
    const before = await providerState(providerId);

    const event: PaymentEvent = {
      id: `evt_${randomUUID()}`,
      type: scenario === "failed" ? "payment.failed" : "payment.succeeded",
      data: {
        paymentId: payment.id,
        amountPaise: payment.amount_paise,
        currency: payment.currency,
        ...(scenario === "failed" ? { failureReason: "Card declined (simulated)" } : {}),
      },
    };
    const rawBody = JSON.stringify(event);
    const secret = scenario === "invalid_signature" ? "not-the-real-secret" : requireEnv("WEBHOOK_SECRET");
    const call = async () => {
      const response = await webhook(
        new Request(new URL("/api/webhook/payment-success", request.url), {
          method: "POST",
          headers: { "content-type": "application/json", [SIGNATURE_HEADER]: signPayload(rawBody, secret) },
          body: rawBody,
        }),
      );
      return { httpStatus: response.status, ...(await response.json()) };
    };

    // "duplicate" delivers the same event three times at the same moment.
    const calls = await Promise.all(Array.from({ length: scenario === "duplicate" ? 3 : 1 }, call));
    return NextResponse.json({ paymentId: payment.id, eventId: event.id, before, calls, after: await providerState(providerId) });
  });
}
