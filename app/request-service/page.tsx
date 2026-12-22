import type { Metadata } from "next";
import { pool } from "@/lib/db";
import { EnquiryForm } from "./enquiry-form";

export const metadata: Metadata = { title: "Request a service" };
export const dynamic = "force-dynamic";

export default async function RequestServicePage() {
  const { rows: services } = await pool.query<{ id: number; name: string }>("SELECT id, name FROM services ORDER BY id");
  return (
    <div className="narrow">
      <h1>Request a service</h1>
      <p className="lead">Tell us what you need and we will share it with three providers. No account needed.</p>
      <EnquiryForm services={services} />
    </div>
  );
}
