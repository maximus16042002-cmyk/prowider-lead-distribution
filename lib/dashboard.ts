import { pool } from "./db";

export const PAGE_SIZE = 5;

export type DashboardLead = {
  leadId: string;
  customerName: string;
  mobile: string;
  city: string;
  serviceName: string;
  description: string;
  receivedAt: string;
};
export type DashboardProvider = {
  id: number;
  name: string;
  isActive: boolean;
  subscribed: boolean;
  services: string[];
  quota: number;
  used: number;
  totalLeads: number;
  matching: number;
  page: number;
  pages: number;
  leads: DashboardLead[];
};

/** All eight providers, each with one page of the leads that match the search and service filter. */
export async function getDashboard(options: {
  search: string;
  serviceId: number | null;
  pages: Map<number, number>;
}): Promise<DashboardProvider[]> {
  // % and _ typed by the user are ordinary characters, not wildcards.
  const pattern = options.search ? `%${options.search.replace(/[\\%_]/g, "\\$&")}%` : null;

  const providers = await pool.query<Omit<DashboardProvider, "page" | "pages" | "leads">>(
    `SELECT p.id, p.name, p.is_active AS "isActive",
            COALESCE(s.status = 'active', false) AS subscribed,
            ARRAY(SELECT sv.name FROM provider_services ps JOIN services sv ON sv.id = ps.service_id
                   WHERE ps.provider_id = p.id ORDER BY sv.id) AS services,
            COALESCE(q.quota, p.monthly_quota) AS quota,
            COALESCE(q.used, 0) AS used,
            (SELECT count(*)::int FROM lead_assignments a WHERE a.provider_id = p.id) AS "totalLeads",
            (SELECT count(*)::int FROM lead_assignments a JOIN leads l ON l.id = a.lead_id
              WHERE a.provider_id = p.id AND ($1::int IS NULL OR l.service_id = $1)
                AND ($2::text IS NULL OR concat_ws(' ', l.customer_name, l.mobile, l.city, l.description) ILIKE $2)
            ) AS matching
       FROM providers p
       LEFT JOIN provider_quota q ON q.provider_id = p.id AND q.month = current_month()
       LEFT JOIN subscriptions s ON s.provider_id = p.id
      ORDER BY p.id`,
    [options.serviceId, pattern],
  );

  const result = providers.rows.map((p) => {
    const pages = Math.max(1, Math.ceil(p.matching / PAGE_SIZE));
    return { ...p, pages, page: Math.min(options.pages.get(p.id) ?? 1, pages), leads: [] as DashboardLead[] };
  });

  const leads = await pool.query<DashboardLead & { providerId: number }>(
    `SELECT wanted.provider_id AS "providerId", found.*
       FROM unnest($3::int[], $4::int[]) AS wanted(provider_id, page)
      CROSS JOIN LATERAL (
        SELECT l.id AS "leadId", l.customer_name AS "customerName", l.mobile, l.city,
               sv.name AS "serviceName", l.description, a.created_at AS "receivedAt"
          FROM lead_assignments a
          JOIN leads l ON l.id = a.lead_id
          JOIN services sv ON sv.id = l.service_id
         WHERE a.provider_id = wanted.provider_id AND ($1::int IS NULL OR l.service_id = $1)
           AND ($2::text IS NULL OR concat_ws(' ', l.customer_name, l.mobile, l.city, l.description) ILIKE $2)
         ORDER BY a.id DESC
         LIMIT ${PAGE_SIZE} OFFSET (wanted.page - 1) * ${PAGE_SIZE}
      ) AS found`,
    [options.serviceId, pattern, result.map((p) => p.id), result.map((p) => p.page)],
  );
  for (const { providerId, ...lead } of leads.rows) {
    result.find((p) => p.id === providerId)?.leads.push(lead);
  }
  return result;
}
