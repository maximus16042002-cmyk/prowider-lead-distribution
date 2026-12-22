import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, expect, test } from "vitest";
import { pool } from "@/lib/db";
import { sendNotifications } from "@/lib/notifications";
import { handleWebhook, subscribe, type PaymentEvent } from "@/lib/payments";
import { resetDemo } from "@/lib/reset";
import { signPayload, verifySignature } from "@/lib/signature";
import { send, sendMany, used, violations } from "./helpers";

const SECRET = "test-secret";
beforeEach(resetDemo);
afterAll(() => pool.end());

async function open(providerId: number, change: Partial<PaymentEvent["data"]> = {}, type: PaymentEvent["type"] = "payment.succeeded") {
  const payment = (await subscribe(providerId))!;
  return {
    id: `evt_${randomUUID()}`,
    type,
    data: { paymentId: payment.id, amountPaise: payment.amount_paise, currency: payment.currency, ...change },
  } satisfies PaymentEvent;
}
const deliver = (event: object, secret = SECRET) => {
  const body = JSON.stringify(event);
  return handleWebhook(body, signPayload(body, secret), SECRET);
};
const subscription = async (id: number) =>
  (await pool.query("SELECT status FROM subscriptions WHERE provider_id = $1", [id])).rows[0].status;

test("subscribing only creates one pending payment and activates nothing", async () => {
  const [a, b] = await Promise.all([subscribe(1), subscribe(1)]);
  expect(a).toMatchObject({ status: "pending" });
  expect(b!.id).toBe(a!.id);
  expect(await subscription(1)).toBe("inactive");
  expect(await subscribe(99)).toBeNull();
});

test("a valid webhook activates the subscription and resets the quota", async () => {
  await sendMany(4, () => 1);
  expect((await used())[1]).toBe(4);
  expect(await deliver(await open(1))).toMatchObject({ httpStatus: 200, result: "activated" });
  expect(await subscription(1)).toBe("active");
  expect((await used())[1]).toBe(0);
});

test("the same event delivered again, together or later, resets the quota once", async () => {
  const event = await open(1);
  const results = await Promise.all(Array.from({ length: 5 }, () => deliver(event)));
  expect(results.map((r) => r.result).sort()).toEqual(["activated", "duplicate", "duplicate", "duplicate", "duplicate"]);
  await send(1);
  expect((await deliver(event)).result).toBe("duplicate");
  expect((await used())[1]).toBe(1);
});

test("a second event for a payment that is already paid does not reset the quota", async () => {
  const event = await open(1);
  await deliver(event);
  await send(1);
  expect((await deliver({ ...event, id: "evt_other" })).result).toBe("already_paid");
  expect((await deliver({ ...event, id: "evt_late_failure", type: "payment.failed" })).result).toBe("already_paid");
  expect((await used())[1]).toBe(1);
  expect(await subscription(1)).toBe("active");
});

test("wrong, missing, tampered and old signatures are refused and change nothing", async () => {
  const event = await open(1);
  const body = JSON.stringify(event);
  const good = signPayload(body, SECRET);
  expect((await deliver(event, "wrong")).httpStatus).toBe(401);
  expect((await handleWebhook(body, null, SECRET)).httpStatus).toBe(401);
  expect((await handleWebhook(body.replace("99900", "1"), good, SECRET)).httpStatus).toBe(401);
  expect(verifySignature(body, good, SECRET, Date.now() + 6 * 60_000)).toBe(false);
  expect(await subscription(1)).toBe("inactive");
  // The event was never accepted, so the genuine delivery still works.
  expect((await deliver(event)).result).toBe("activated");
});

test("a failed payment is recorded and activates nothing; a new payment can follow", async () => {
  await send(1);
  const event = await open(1, { failureReason: "Card declined" }, "payment.failed");
  expect((await deliver(event)).result).toBe("payment_failed");
  expect(await subscription(1)).toBe("inactive");
  expect((await used())[1]).toBe(1);
  expect((await subscribe(1))!.id).not.toBe(event.data.paymentId);
});

test("wrong amount, unknown payment and broken events are refused", async () => {
  expect((await deliver(await open(1, { amountPaise: 100 }))).httpStatus).toBe(422);
  expect((await deliver(await open(1, { paymentId: randomUUID() }))).httpStatus).toBe(404);
  expect((await deliver({ hello: "world" })).httpStatus).toBe(400);
  expect(await subscription(1)).toBe("inactive");
});

test("quota resets and new leads at the same moment keep the records consistent", async () => {
  const events = await Promise.all([1, 4, 5].map((id) => open(id)));
  await Promise.all([sendMany(30, (i) => (i % 3) + 1), ...events.map((e) => deliver(e))]);
  expect(await violations()).toBe(0);
});

test("a failed email keeps the lead, and retrying sends it without new assignments", async () => {
  await pool.query("UPDATE app_settings SET fail_notifications = true");
  const lead = await send(1);
  if (lead.duplicate) throw new Error("unexpected duplicate");
  expect(await sendNotifications(lead.leadId)).toEqual({ sent: 0, failed: 3 });
  const { rows } = await pool.query("SELECT DISTINCT status, last_error, attempts FROM notifications");
  expect(rows).toEqual([{ status: "failed", last_error: "Simulated failure: email service is down", attempts: 1 }]);

  await pool.query("UPDATE app_settings SET fail_notifications = false");
  const both = await Promise.all([sendNotifications(), sendNotifications()]); // two retries at once
  expect(both[0].sent + both[1].sent).toBe(3);
  expect(await sendNotifications()).toEqual({ sent: 0, failed: 0 });
  expect((await pool.query("SELECT 1 FROM lead_assignments")).rowCount).toBe(3);
  expect(await violations()).toBe(0);
});
