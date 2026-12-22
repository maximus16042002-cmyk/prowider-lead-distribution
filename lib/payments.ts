import { z } from "zod";
import { pool, transaction } from "./db";
import { verifySignature } from "./signature";

export const SUBSCRIPTION_AMOUNT_PAISE = 99900; // Rs 999, a made-up price for the demo
export const CURRENCY = "INR";

export type Payment = { id: string; provider_id: number; amount_paise: number; currency: string; status: string };

/** Creates a pending payment. Returns the open one if the provider already has it. Activates nothing. */
export async function subscribe(providerId: number): Promise<Payment | null> {
  return transaction(async (db) => {
    const provider = await db.query("SELECT 1 FROM providers WHERE id = $1", [providerId]);
    if (provider.rowCount === 0) return null;
    // DO UPDATE (instead of DO NOTHING) so the existing row is returned.
    const { rows } = await db.query<Payment>(
      `INSERT INTO payments (provider_id, amount_paise, currency) VALUES ($1, $2, $3)
       ON CONFLICT (provider_id) WHERE status = 'pending' DO UPDATE SET updated_at = now()
       RETURNING id, provider_id, amount_paise, currency, status`,
      [providerId, SUBSCRIPTION_AMOUNT_PAISE, CURRENCY],
    );
    return rows[0];
  });
}

const eventSchema = z.object({
  id: z.string().min(1).max(100),
  type: z.enum(["payment.succeeded", "payment.failed"]),
  data: z.object({
    paymentId: z.uuid(),
    amountPaise: z.number().int(),
    currency: z.string().max(10),
    failureReason: z.string().max(200).optional(),
  }),
});
export type PaymentEvent = z.infer<typeof eventSchema>;

export type WebhookResult = { httpStatus: number; result: string; message: string };

/** Handles one webhook call. `rawBody` must be the exact text received, because that is what was signed. */
export async function handleWebhook(rawBody: string, signature: string | null, secret: string): Promise<WebhookResult> {
  if (rawBody.length > 10_000 || !verifySignature(rawBody, signature, secret)) {
    return log(null, { httpStatus: 401, result: "invalid_signature", message: "Signature check failed. Nothing was changed." });
  }
  let json: unknown;
  try { json = JSON.parse(rawBody); } catch { json = null; }
  const parsed = eventSchema.safeParse(json);
  if (!parsed.success) {
    return log(null, { httpStatus: 400, result: "invalid_event", message: "The event is missing required fields." });
  }
  return log(parsed.data.id, await applyEvent(parsed.data));
}

async function log(eventId: string | null, outcome: WebhookResult): Promise<WebhookResult> {
  await pool.query("INSERT INTO webhook_log (event_id, result, http_status) VALUES ($1, $2, $3)", [
    eventId,
    outcome.result,
    outcome.httpStatus,
  ]);
  return outcome;
}

function applyEvent(event: PaymentEvent): Promise<WebhookResult> {
  return transaction(async (db) => {
    const { paymentId, amountPaise, currency, failureReason } = event.data;

    // Lock the payment first: events about the same payment are handled one at a time.
    const found = await db.query<Payment>("SELECT * FROM payments WHERE id = $1 FOR UPDATE", [paymentId]);
    const payment = found.rows[0];
    if (!payment) return { httpStatus: 404, result: "unknown_payment", message: "No such payment." };

    // Decide what the event means for the payment as it is now.
    let outcome: string;
    if (payment.amount_paise !== amountPaise || payment.currency !== currency) outcome = "amount_mismatch";
    else if (payment.status === "succeeded") outcome = "already_paid";
    else outcome = event.type === "payment.succeeded" ? "activated" : "payment_failed";

    // The event id is the primary key, so it is recorded once. This insert and the quota
    // reset below are saved together: a crash in between undoes both and the gateway's
    // next retry works normally.
    const recorded = await db.query(
      `INSERT INTO payment_events (event_id, payment_id, type, outcome, payload)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (event_id) DO NOTHING`,
      [event.id, paymentId, event.type, outcome, JSON.stringify(event)],
    );
    if (recorded.rowCount === 0) {
      // 200, because an error would make a real gateway keep sending it.
      return { httpStatus: 200, result: "duplicate", message: "Event already processed. Ignored, quota not reset again." };
    }

    if (outcome === "amount_mismatch") {
      return { httpStatus: 422, result: outcome, message: "Amount or currency does not match the payment. Not activated." };
    }
    if (outcome === "already_paid") {
      return { httpStatus: 200, result: outcome, message: "This payment was already completed. Quota not reset again." };
    }
    if (outcome === "payment_failed") {
      await db.query("UPDATE payments SET status = 'failed', failure_reason = $2, updated_at = now() WHERE id = $1", [
        paymentId,
        failureReason ?? "Payment failed",
      ]);
      return { httpStatus: 200, result: outcome, message: "Payment marked as failed. Subscription and quota unchanged." };
    }

    await db.query("UPDATE payments SET status = 'succeeded', failure_reason = NULL, updated_at = now() WHERE id = $1", [
      paymentId,
    ]);
    await db.query(
      `INSERT INTO subscriptions (provider_id, status, activated_at) VALUES ($1, 'active', now())
       ON CONFLICT (provider_id) DO UPDATE SET status = 'active', activated_at = now()`,
      [payment.provider_id],
    );
    // Same provider lock as lead allocation, so the reset cannot collide with a lead being assigned.
    await db.query("SELECT 1 FROM providers WHERE id = $1 FOR NO KEY UPDATE", [payment.provider_id]);
    await db.query(
      `INSERT INTO provider_quota (provider_id, month, quota)
       SELECT id, current_month(), monthly_quota FROM providers WHERE id = $1
       ON CONFLICT (provider_id, month) DO UPDATE SET used = 0, quota = EXCLUDED.quota`,
      [payment.provider_id],
    );
    return { httpStatus: 200, result: outcome, message: "Subscription active. Monthly quota reset." };
  });
}
