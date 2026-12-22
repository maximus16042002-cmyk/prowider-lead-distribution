import { z } from "zod";
import { allocateLead, type Allocation } from "./allocation";
import { pool, transaction } from "./db";

/** "+91 99999 99999" and "09999999999" are the same number as "9999999999". */
export function normaliseMobile(input: string): string {
  const digits = input.replace(/[\s()\-.]/g, "").replace(/^\+/, "");
  if (/^91\d{10}$/.test(digits)) return digits.slice(2);
  if (/^0\d{10}$/.test(digits)) return digits.slice(1);
  return digits;
}

const text = (label: string, max: number, min = 2) =>
  z
    .string({ error: `Enter ${label}.` })
    .trim()
    .min(min, `Enter ${label}.`)
    .max(max, `Use ${max} characters or fewer.`)
    // PostgreSQL text cannot hold a NUL character.
    .refine((v) => !v.includes("\u0000"), "Remove the invalid character.");

export const leadSchema = z.object({
  customerName: text("your name", 80),
  mobile: z
    .string({ error: "Enter your mobile number." })
    .transform(normaliseMobile)
    .pipe(z.string().regex(/^[6-9]\d{9}$/, "Enter a 10-digit Indian mobile number.")),
  city: text("your city", 60),
  serviceId: z.coerce.number({ error: "Choose a service." }).int().min(1, "Choose a service.").max(3, "Choose a service."),
  description: text("a short description of what you need", 1000, 5),
});
export type LeadInput = z.infer<typeof leadSchema>;

export type CreateLeadResult = { duplicate: true } | ({ duplicate: false; leadId: string } & Allocation);

/** Saves the enquiry and gives it to three providers in a single transaction. */
export function createLead(input: LeadInput): Promise<CreateLeadResult> {
  return transaction(async (db) => {
    // If the same number and service is being saved right now by another request, this waits
    // for it and then inserts nothing. The unique constraint decides, not a check beforehand.
    const inserted = await db.query<{ id: string }>(
      `INSERT INTO leads (customer_name, mobile, city, service_id, description)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT ON CONSTRAINT leads_mobile_service_unique DO NOTHING
       RETURNING id`,
      [input.customerName, input.mobile, input.city, input.serviceId, input.description],
    );
    if (inserted.rowCount === 0) return { duplicate: true };
    const leadId = inserted.rows[0].id;
    return { duplicate: false, leadId, ...(await allocateLead(db, leadId, input.serviceId)) };
  });
}

/** Tries every pending lead again, oldest first, each in its own transaction. */
export async function retryPendingLeads(): Promise<{ tried: number; allocated: number }> {
  const { rows } = await pool.query<{ id: string }>(
    "SELECT id FROM leads WHERE status = 'pending' ORDER BY id LIMIT 200",
  );
  let allocated = 0;
  for (const { id } of rows) {
    const done = await transaction(async (db) => {
      // Skip a lead another retry is already working on or has finished.
      const lead = await db.query<{ service_id: number }>(
        "SELECT service_id FROM leads WHERE id = $1 AND status = 'pending' FOR UPDATE SKIP LOCKED",
        [id],
      );
      if (lead.rowCount === 0) return false;
      return (await allocateLead(db, id, lead.rows[0].service_id)).status === "allocated";
    });
    if (done) allocated++;
  }
  return { tried: rows.length, allocated };
}
