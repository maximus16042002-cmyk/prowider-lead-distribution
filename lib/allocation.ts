import type { PoolClient } from "pg";

export const PROVIDERS_PER_LEAD = 3;

type Candidate = {
  provider_id: number;
  name: string;
  kind: "mandatory" | "rotation";
  position: number;
  is_active: boolean;
  remaining: number;
};

export type Allocation =
  | { status: "allocated"; providerIds: number[] }
  | { status: "pending"; reason: string };

/** Puts the rotation in order, starting just after the provider who was served last. */
export function rotationOrder<T extends { position: number }>(pool: T[], lastPosition: number): T[] {
  const sorted = [...pool].sort((a, b) => a.position - b.position);
  return [
    ...sorted.filter((p) => p.position > lastPosition),
    ...sorted.filter((p) => p.position <= lastPosition),
  ];
}

const problemWith = (p: Candidate) =>
  !p.is_active ? "is inactive" : p.remaining < 1 ? "has used its monthly quota" : null;

/**
 * Gives one lead to exactly three providers, or marks it pending with a reason.
 * Must be called inside a transaction that already holds the lead's row.
 *
 * Locks are always taken in the same order, so two leads can never wait on each other:
 *   1. the service's rotation row (leads of one service take turns)
 *   2. the candidate providers, lowest id first (services share providers)
 */
export async function allocateLead(db: PoolClient, leadId: string, serviceId: number): Promise<Allocation> {
  const rotation = await db.query<{ last_position: number }>(
    "SELECT last_position FROM rotation_state WHERE service_id = $1 FOR UPDATE",
    [serviceId],
  );
  await db.query(
    `SELECT p.id FROM providers p
      WHERE p.id IN (SELECT provider_id FROM allocation_rules WHERE service_id = $1)
      ORDER BY p.id FOR NO KEY UPDATE`,
    [serviceId],
  );

  // First lead of a new month: start a fresh quota row.
  await db.query(
    `INSERT INTO provider_quota (provider_id, month, quota)
     SELECT p.id, current_month(), p.monthly_quota
       FROM providers p JOIN allocation_rules r ON r.provider_id = p.id
      WHERE r.service_id = $1
     ON CONFLICT DO NOTHING`,
    [serviceId],
  );

  // Read only after the locks are held, so these numbers cannot change under us.
  const { rows: candidates } = await db.query<Candidate>(
    `SELECT r.provider_id, p.name, r.kind, r.position, p.is_active, q.quota - q.used AS remaining
       FROM allocation_rules r
       JOIN providers p ON p.id = r.provider_id
       JOIN provider_quota q ON q.provider_id = p.id AND q.month = current_month()
      WHERE r.service_id = $1
      ORDER BY r.kind, r.position`,
    [serviceId],
  );

  const mandatory = candidates.filter((c) => c.kind === "mandatory");
  const blocked = mandatory.filter((c) => problemWith(c));
  if (blocked.length > 0) {
    return markPending(db, leadId, blocked.map((c) => `Mandatory ${c.name} ${problemWith(c)}`).join("; "));
  }

  const needed = PROVIDERS_PER_LEAD - mandatory.length;
  const eligible = rotationOrder(
    candidates.filter((c) => c.kind === "rotation" && !problemWith(c)),
    rotation.rows[0].last_position,
  );
  if (eligible.length < needed) {
    return markPending(
      db,
      leadId,
      `Needs ${needed} rotation provider${needed > 1 ? "s" : ""}, only ${eligible.length} available (others are inactive or out of quota)`,
    );
  }

  const rotated = eligible.slice(0, needed);
  const providerIds = [...mandatory, ...rotated].map((c) => c.provider_id);

  await db.query(
    "UPDATE provider_quota SET used = used + 1 WHERE month = current_month() AND provider_id = ANY($1::smallint[])",
    [providerIds],
  );
  await db.query(
    `WITH assigned AS (
       INSERT INTO lead_assignments (lead_id, provider_id, slot)
       SELECT $1, provider_id, slot FROM unnest($2::smallint[]) WITH ORDINALITY AS t(provider_id, slot)
       RETURNING id
     )
     INSERT INTO notifications (assignment_id) SELECT id FROM assigned`,
    [leadId, providerIds],
  );
  if (rotated.length > 0) {
    await db.query("UPDATE rotation_state SET last_position = $2 WHERE service_id = $1", [
      serviceId,
      rotated[rotated.length - 1].position,
    ]);
  }
  await db.query(
    "UPDATE leads SET status = 'allocated', pending_reason = NULL, allocated_at = now() WHERE id = $1",
    [leadId],
  );
  return { status: "allocated", providerIds };
}

async function markPending(db: PoolClient, leadId: string, reason: string): Promise<Allocation> {
  await db.query("UPDATE leads SET status = 'pending', pending_reason = $2 WHERE id = $1", [leadId, reason]);
  return { status: "pending", reason };
}
