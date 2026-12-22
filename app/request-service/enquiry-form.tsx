"use client";

import { useRef, useState } from "react";

type Outcome =
  | { kind: "saved"; leadId: string; providerIds: number[] | null }
  | { kind: "error"; message: string };

export function EnquiryForm({ services }: { services: { id: number; name: string }[] }) {
  const form = useRef<HTMLFormElement>(null);
  const [sending, setSending] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setFields({});
    setOutcome(null);
    try {
      const response = await fetch("/api/leads", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))),
      });
      const data = await response.json();
      if (response.ok) {
        form.current?.reset();
        setOutcome({ kind: "saved", leadId: data.leadId, providerIds: data.providerIds ?? null });
      } else {
        setFields(data.fields ?? {});
        setOutcome({ kind: "error", message: data.error });
        const first = Object.keys(data.fields ?? {})[0];
        form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      }
    } catch {
      setOutcome({ kind: "error", message: "Could not reach the server. Check your connection and try again." });
    } finally {
      setSending(false);
    }
  }

  const props = (name: string) => ({
    id: name,
    name,
    "aria-invalid": fields[name] ? true : undefined,
    "aria-describedby": fields[name] ? `${name}-error` : undefined,
  });
  const error = (name: string) =>
    fields[name] && <p className="field-error" id={`${name}-error`}>{fields[name]}</p>;

  return (
    <form ref={form} onSubmit={submit} noValidate className="form">
      <div className="field">
        <label htmlFor="customerName">Name</label>
        <input {...props("customerName")} autoComplete="name" maxLength={80} />
        {error("customerName")}
      </div>
      <div className="row">
        <div className="field">
          <label htmlFor="mobile">Mobile number</label>
          <input {...props("mobile")} type="tel" inputMode="tel" autoComplete="tel" placeholder="9876543210" maxLength={20} />
          {error("mobile")}
        </div>
        <div className="field">
          <label htmlFor="city">City</label>
          <input {...props("city")} autoComplete="address-level2" maxLength={60} />
          {error("city")}
        </div>
      </div>
      <div className="field">
        <label htmlFor="serviceId">Service type</label>
        <select {...props("serviceId")} defaultValue="">
          <option value="" disabled>Choose a service</option>
          {services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        {error("serviceId")}
      </div>
      <div className="field">
        <label htmlFor="description">What do you need?</label>
        <textarea {...props("description")} rows={4} maxLength={1000} />
        {error("description")}
      </div>
      <button className="primary" disabled={sending}>{sending ? "Sending…" : "Send enquiry"}</button>

      <div role="status">
        {outcome?.kind === "error" && <p className="note bad">{outcome.message}</p>}
        {outcome?.kind === "saved" && (
          <p className="note good">
            <strong>Enquiry #{outcome.leadId} received.</strong>{" "}
            {outcome.providerIds
              ? `Shared with ${outcome.providerIds.map((id) => `Provider ${id}`).join(", ")}.`
              : "It is saved. A provider for this service is not available right now, so we will pass it on as soon as one is."}
          </p>
        )}
      </div>
    </form>
  );
}
