import { transaction } from "./db";

/** Clears leads and payments and puts providers back to their starting state. */
export const resetDemo = () =>
  transaction(async (db) => {
    await db.query("TRUNCATE leads, lead_assignments, notifications, provider_quota, payments, payment_events, webhook_log RESTART IDENTITY");
    await db.query("UPDATE rotation_state SET last_position = 0");
    await db.query("UPDATE providers SET is_active = true");
    await db.query("UPDATE subscriptions SET status = 'inactive', activated_at = NULL");
    await db.query("UPDATE app_settings SET fail_notifications = false");
  });
