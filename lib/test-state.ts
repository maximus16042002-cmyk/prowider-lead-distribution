import { pool } from "./db";

/** Everything the testing panel shows. */
export async function getTestState() {
  const [providers, pending, notifications, payments, events, calls, totals] = await Promise.all([
    pool.query(
      `SELECT p.id, p.name, p.is_active AS "isActive", COALESCE(q.quota, p.monthly_quota) AS quota,
              COALESCE(q.used, 0) AS used, s.status AS subscription
         FROM providers p
         LEFT JOIN provider_quota q ON q.provider_id = p.id AND q.month = current_month()
         LEFT JOIN subscriptions s ON s.provider_id = p.id ORDER BY p.id`,
    ),
    pool.query(
      `SELECT l.id, l.customer_name AS "customerName", l.mobile, s.name AS service, l.pending_reason AS reason,
              l.created_at AS "createdAt"
         FROM leads l JOIN services s ON s.id = l.service_id
        WHERE l.status = 'pending' ORDER BY l.id LIMIT 50`,
    ),
    pool.query(
      `SELECT n.id, a.lead_id AS "leadId", p.name AS provider, n.status, n.attempts, n.last_error AS error
         FROM notifications n JOIN lead_assignments a ON a.id = n.assignment_id JOIN providers p ON p.id = a.provider_id
        WHERE n.status <> 'sent' ORDER BY n.id LIMIT 50`,
    ),
    pool.query(
      `SELECT y.id, p.name AS provider, y.amount_paise AS "amountPaise", y.status, y.failure_reason AS reason,
              y.updated_at AS "updatedAt"
         FROM payments y JOIN providers p ON p.id = y.provider_id ORDER BY y.updated_at DESC LIMIT 15`,
    ),
    pool.query(
      `SELECT e.event_id AS "eventId", p.name AS provider, e.type, e.outcome, e.received_at AS "receivedAt"
         FROM payment_events e JOIN payments y ON y.id = e.payment_id JOIN providers p ON p.id = y.provider_id
        ORDER BY e.received_at DESC LIMIT 15`,
    ),
    pool.query(
      `SELECT id, event_id AS "eventId", result, http_status AS "httpStatus", received_at AS "receivedAt"
         FROM webhook_log ORDER BY id DESC LIMIT 15`,
    ),
    pool.query(
      `SELECT (SELECT count(*)::int FROM leads) AS leads,
              (SELECT count(*)::int FROM leads WHERE status = 'pending') AS pending,
              (SELECT count(*)::int FROM lead_assignments) AS assignments,
              (SELECT count(*)::int FROM notifications WHERE status <> 'sent') AS "unsentNotifications",
              (SELECT fail_notifications FROM app_settings) AS "emailDown"`,
    ),
  ]);
  return {
    providers: providers.rows,
    pendingLeads: pending.rows,
    notifications: notifications.rows,
    payments: payments.rows,
    events: events.rows,
    webhookCalls: calls.rows,
    totals: totals.rows[0],
  };
}
