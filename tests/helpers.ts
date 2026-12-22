import { pool } from "@/lib/db";
import { createLead } from "@/lib/leads";

let next = 9_000_000_000;
export const newMobile = () => String(next++);

export const send = (serviceId: number, mobile = newMobile()) =>
  createLead({ customerName: "Asha", mobile, city: "Madurai", serviceId, description: "Need some help" });

export const sendMany = (count: number, serviceId: (i: number) => number) =>
  Promise.all(Array.from({ length: count }, (_, i) => send(serviceId(i))));

export async function used(): Promise<Record<number, number>> {
  const { rows } = await pool.query("SELECT provider_id, used FROM provider_quota WHERE month = current_month()");
  return Object.fromEntries(rows.map((r) => [r.provider_id, r.used]));
}

/** Rules that must hold in the database no matter what happened. Returns the number of violations. */
export async function violations(): Promise<number> {
  const { rows } = await pool.query(`
    SELECT (SELECT count(*) FROM (
              SELECT l.id FROM leads l LEFT JOIN lead_assignments a ON a.lead_id = l.id GROUP BY l.id
              HAVING count(a.id) <> CASE l.status WHEN 'allocated' THEN 3 ELSE 0 END
                  OR count(DISTINCT a.provider_id) <> count(a.id)) x)
         + (SELECT count(*) FROM (SELECT 1 FROM leads GROUP BY mobile, service_id HAVING count(*) > 1) x)
         + (SELECT count(*) FROM provider_quota WHERE used > quota)
         + (SELECT count(*) FROM lead_assignments a LEFT JOIN notifications n ON n.assignment_id = a.id WHERE n.id IS NULL)
         + (SELECT count(*) FROM leads WHERE status = 'pending' AND pending_reason IS NULL)
        AS total`);
  return Number(rows[0].total);
}
