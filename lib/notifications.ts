import { pool } from "./db";

type Claimed = { id: string; email: string; lead_id: string };

/**
 * Stand-in for a real email service: it accepts the message, or fails when the
 * "email service down" switch on /test-tools is on.
 */
async function sendEmail(to: string, leadId: string): Promise<void> {
  const { rows } = await pool.query<{ fail_notifications: boolean }>("SELECT fail_notifications FROM app_settings");
  if (rows[0]?.fail_notifications) throw new Error("Simulated failure: email service is down");
  if (process.env.NODE_ENV === "development") console.log(`[email] lead ${leadId} -> ${to}`);
}

/**
 * Sends notifications that have not been sent. It only touches the notifications table,
 * so running it many times can never create another assignment.
 *
 * First delivery passes a lead id; a retry passes nothing and also picks up failed ones.
 */
export async function sendNotifications(leadId?: string): Promise<{ sent: number; failed: number }> {
  // Claim rows in one statement. SKIP LOCKED lets two retries run together without sending
  // twice. "sending" for over a minute means the server stopped halfway, so claim it again.
  const { rows } = await pool.query<Claimed>(
    `UPDATE notifications n SET status = 'sending', attempts = attempts + 1, updated_at = now()
       FROM lead_assignments a JOIN providers p ON p.id = a.provider_id
      WHERE a.id = n.assignment_id AND n.id IN (
        SELECT n2.id FROM notifications n2 JOIN lead_assignments a2 ON a2.id = n2.assignment_id
         WHERE (n2.status IN ('queued', 'failed')
                OR (n2.status = 'sending' AND n2.updated_at < now() - interval '1 minute'))
           AND ($1::bigint IS NULL OR a2.lead_id = $1)
         ORDER BY n2.id LIMIT 200 FOR UPDATE OF n2 SKIP LOCKED)
      RETURNING n.id, p.email, a.lead_id`,
    [leadId ?? null],
  );

  const failures = new Map<string, string[]>();
  const sent: string[] = [];
  await Promise.all(
    rows.map(async (row) => {
      try {
        await sendEmail(row.email, row.lead_id);
        sent.push(row.id);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown error";
        failures.set(message, [...(failures.get(message) ?? []), row.id]);
      }
    }),
  );

  if (sent.length > 0) {
    await pool.query(
      "UPDATE notifications SET status = 'sent', last_error = NULL, updated_at = now() WHERE id = ANY($1::bigint[])",
      [sent],
    );
  }
  for (const [message, ids] of failures) {
    await pool.query(
      "UPDATE notifications SET status = 'failed', last_error = $2, updated_at = now() WHERE id = ANY($1::bigint[])",
      [ids, message.slice(0, 300)],
    );
  }
  return { sent: sent.length, failed: rows.length - sent.length };
}
