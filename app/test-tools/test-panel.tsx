"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { QuotaMeter } from "../quota-meter";

type Provider = { id: number; name: string; isActive: boolean; quota: number; used: number; subscription: string };
export type TestState = {
  providers: Provider[];
  pendingLeads: { id: string; customerName: string; mobile: string; service: string; reason: string }[];
  notifications: { id: string; leadId: string; provider: string; status: string; attempts: number; error: string | null }[];
  payments: { id: string; provider: string; amountPaise: number; status: string; reason: string | null; updatedAt: string }[];
  events: { eventId: string; provider: string; type: string; outcome: string; receivedAt: string }[];
  webhookCalls: { id: string; eventId: string | null; result: string; httpStatus: number; receivedAt: string }[];
  totals: { leads: number; pending: number; assignments: number; unsentNotifications: number; emailDown: boolean };
};
type Result = { title: string; ok: boolean; lines: string[] };
type LeadReply = { httpStatus: number; status?: string; providerIds?: number[]; reason?: string; error?: string };

const time = new Intl.DateTimeFormat("en-IN", { timeStyle: "medium", timeZone: "Asia/Kolkata" });

async function api(path: string, body?: object, method = "POST") {
  const response = await fetch(path, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const data = await response.json();
  if (response.status === 401) throw new Error("Your session ended. Reload the page and sign in again.");
  return { httpStatus: response.status, ...data };
}

const randomMobile = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;

/** Sends real requests to the same public API the customer form uses. */
function sendLead(serviceId: number, mobile = randomMobile()): Promise<LeadReply> {
  return api("/api/leads", {
    customerName: `Test Customer ${mobile.slice(-4)}`,
    mobile,
    city: ["Bengaluru", "Madurai", "Hyderabad", "Chennai"][Math.floor(Math.random() * 4)],
    serviceId,
    description: "Test enquiry created from the testing panel",
  });
}

function summarise(replies: LeadReply[]): string[] {
  const allocated = replies.filter((r) => r.status === "allocated");
  const pending = replies.filter((r) => r.status === "pending");
  const duplicates = replies.filter((r) => r.httpStatus === 409);
  const errors = replies.filter((r) => r.httpStatus >= 400 && r.httpStatus !== 409);
  const perProvider = new Map<number, number>();
  for (const id of allocated.flatMap((r) => r.providerIds ?? [])) perProvider.set(id, (perProvider.get(id) ?? 0) + 1);
  const reasons = new Map<string, number>();
  for (const r of pending) reasons.set(r.reason!, (reasons.get(r.reason!) ?? 0) + 1);
  return [
    `${replies.length} sent: ${allocated.length} given to 3 providers, ${pending.length} pending, ${duplicates.length} refused as duplicates, ${errors.length} errors`,
    ...(perProvider.size > 0
      ? [`Received: ${[...perProvider].sort(([a], [b]) => a - b).map(([id, n]) => `Provider ${id} +${n}`).join(", ")}`]
      : []),
    ...[...reasons].map(([reason, n]) => `Pending (${n}): ${reason}`),
    ...errors.slice(0, 3).map((r) => `Error ${r.httpStatus}: ${r.error}`),
  ];
}

export function TestPanel({ initial }: { initial: TestState }) {
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [results, setResults] = useState<Result[]>([]);
  const [busy, setBusy] = useState(false);
  const [service, setService] = useState("mix");
  const [providerId, setProviderId] = useState(1);

  /** Runs one action, shows its result, then reloads the tables below. */
  async function run(title: string, action: () => Promise<string[]>) {
    setBusy(true);
    let result: Result;
    try {
      result = { title, ok: true, lines: await action() };
    } catch (error) {
      result = { title, ok: false, lines: [error instanceof Error ? error.message : "Something went wrong."] };
    }
    setResults((r) => [result, ...r].slice(0, 8));
    try {
      const fresh = await api("/api/test/state", undefined, "GET");
      if (fresh.providers) setState(fresh);
    } catch { /* the action's own result already says what went wrong */ }
    setBusy(false);
  }

  const serviceFor = (i: number) => (service === "mix" ? (i % 3) + 1 : Number(service));
  const generate = (count: number) => () =>
    Promise.all(Array.from({ length: count }, (_, i) => sendLead(serviceFor(i)))).then(summarise);

  const pay = (scenario: string) => async () => {
    const r = await api("/api/test/payment", { providerId, scenario });
    if (!r.calls) throw new Error(r.error);
    type Snapshot = { used: number; quota: number; subscription: string };
    const show = (s: Snapshot) => `${s.used} of ${s.quota} used, subscription ${s.subscription}`;
    return [
      ...r.calls.map((c: { httpStatus: number; result: string; message: string }, i: number) =>
        `${r.calls.length > 1 ? `Call ${i + 1}: ` : ""}HTTP ${c.httpStatus} ${c.result}. ${c.message}`),
      `Before: ${show(r.before)}`,
      `After: ${show(r.after)}`,
    ];
  };

  const { totals } = state;

  return (
    <>
      <div className="page-head">
        <h1>Test tools</h1>
        <button onClick={async () => { await api("/api/test/login", undefined, "DELETE"); router.refresh(); }}>Sign out</button>
      </div>

      <div className="tools">
        <div className="controls">
          <fieldset disabled={busy}>
            <legend>Leads</legend>
            <label className="inline">
              Service
              <select value={service} onChange={(e) => setService(e.target.value)}>
                <option value="mix">Mix of all three</option>
                <option value="1">Service 1</option>
                <option value="2">Service 2</option>
                <option value="3">Service 3</option>
              </select>
            </label>
            <div className="buttons">
              <button onClick={() => run("Generate 1 lead", generate(1))}>Generate a test lead</button>
              <button onClick={() => run("Generate 10 leads at once", generate(10))}>Generate 10 at once</button>
              <button onClick={() => run("Generate 20 leads at once", generate(20))}>Generate 20 at once</button>
              <button
                onClick={() => run("Same enquiry 10 times at once", async () => {
                  const mobile = randomMobile();
                  return summarise(await Promise.all(Array.from({ length: 10 }, () => sendLead(serviceFor(0), mobile))));
                })}
              >
                Same enquiry 10 times at once
              </button>
            </div>
          </fieldset>

          <fieldset disabled={busy}>
            <legend>Payments</legend>
            <label className="inline">
              Provider
              <select value={providerId} onChange={(e) => setProviderId(Number(e.target.value))}>
                {state.providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <div className="buttons">
              <button onClick={() => run(`Successful payment, Provider ${providerId}`, pay("success"))}>Successful payment</button>
              <button onClick={() => run(`Failed payment, Provider ${providerId}`, pay("failed"))}>Failed payment</button>
              <button onClick={() => run(`Same webhook 3 times, Provider ${providerId}`, pay("duplicate"))}>Duplicate webhook</button>
              <button onClick={() => run(`Invalid signature, Provider ${providerId}`, pay("invalid_signature"))}>Invalid signature</button>
            </div>
          </fieldset>

          <fieldset disabled={busy}>
            <legend>Failures and retries</legend>
            <label className="check">
              <input
                type="checkbox"
                checked={totals.emailDown}
                onChange={(e) => {
                  const emailDown = e.target.checked;
                  run(emailDown ? "Email service down" : "Email service back", async () => {
                    await api("/api/test/email-failure", { emailDown });
                    return [emailDown ? "New notifications will fail until you untick this." : "Notifications will be sent normally."];
                  });
                }}
              />
              Email service is down
            </label>
            <div className="buttons">
              <button
                onClick={() => run("Retry pending allocations", async () => {
                  const r = await api("/api/test/retry", { what: "allocations" });
                  return [`${r.tried} tried, ${r.allocated} allocated, ${r.stillPending} still pending`];
                })}
              >
                Retry pending allocations
              </button>
              <button
                onClick={() => run("Retry notifications", async () => {
                  const r = await api("/api/test/retry", { what: "notifications" });
                  return [`${r.sent} sent, ${r.failed} failed`];
                })}
              >
                Retry notifications
              </button>
            </div>
          </fieldset>

          <fieldset disabled={busy}>
            <legend>Start again</legend>
            <button
              className="danger"
              onClick={() => {
                if (!window.confirm("Delete all leads and payments and reset every provider?")) return;
                run("Reset demo data", async () => {
                  const r = await api("/api/test/reset");
                  if (!r.ok) throw new Error(r.error);
                  return ["All leads and payments deleted. Providers are back to 0 of 10."];
                });
              }}
            >
              Reset demo data
            </button>
          </fieldset>
        </div>

        <section className="results" aria-labelledby="results-title">
          <h2 id="results-title">Results</h2>
          <div role="status" aria-busy={busy}>
            {busy && <p className="muted">Working…</p>}
            {!busy && results.length === 0 && <p className="muted">Press a button and its result shows here.</p>}
            {results.map((r, i) => (
              <div key={results.length - i} className={r.ok ? "result" : "result bad"}>
                <h3>{r.title}</h3>
                {r.lines.map((line, j) => <p key={j}>{line}</p>)}
              </div>
            ))}
          </div>
        </section>
      </div>

      <p className="totals">
        {totals.leads} leads, {totals.assignments} assignments, {totals.pending} pending, {totals.unsentNotifications} unsent notifications
      </p>

      <Table title="Provider quotas" head={["Provider", "This month", "Remaining", "Subscription", "Status"]} empty="">
        {state.providers.map((p) => (
          <tr key={p.id}>
            <td>{p.name}</td>
            <td><QuotaMeter used={p.used} quota={p.quota} /> {p.used} of {p.quota}</td>
            <td>{p.quota - p.used}</td>
            <td>{p.subscription}</td>
            <td>
              <label className="check">
                <input
                  type="checkbox"
                  checked={p.isActive}
                  disabled={busy}
                  onChange={() => run(`${p.name} ${p.isActive ? "off" : "on"}`, async () => {
                    await api("/api/test/provider", { providerId: p.id, isActive: !p.isActive });
                    return [p.isActive ? "It will not receive new leads." : "It can receive leads again."];
                  })}
                />
                Active
              </label>
            </td>
          </tr>
        ))}
      </Table>

      <Table title="Pending lead allocations" head={["Lead", "Customer", "Service", "Reason"]} empty="No pending leads.">
        {state.pendingLeads.map((l) => (
          <tr key={l.id}><td>#{l.id}</td><td>{l.customerName}, {l.mobile}</td><td>{l.service}</td><td>{l.reason}</td></tr>
        ))}
      </Table>

      <Table title="Unsent notifications" head={["Lead", "Provider", "Status", "Attempts", "Error"]} empty="Every notification has been sent.">
        {state.notifications.map((n) => (
          <tr key={n.id}><td>#{n.leadId}</td><td>{n.provider}</td><td>{n.status}</td><td>{n.attempts}</td><td>{n.error}</td></tr>
        ))}
      </Table>

      <Table title="Payments" head={["Updated", "Provider", "Amount", "Status", "Reason"]} empty="No payments yet.">
        {state.payments.map((p) => (
          <tr key={p.id}><td>{time.format(new Date(p.updatedAt))}</td><td>{p.provider}</td><td>₹{p.amountPaise / 100}</td><td>{p.status}</td><td>{p.reason}</td></tr>
        ))}
      </Table>

      <Table title="Payment event history" head={["Received", "Provider", "Event", "Outcome"]} empty="No events yet.">
        {state.events.map((e) => (
          <tr key={e.eventId}><td>{time.format(new Date(e.receivedAt))}</td><td>{e.provider}</td><td>{e.type}</td><td>{e.outcome}</td></tr>
        ))}
      </Table>

      <Table title="All webhook calls" head={["Received", "HTTP", "Result", "Event id"]} empty="No calls yet.">
        {state.webhookCalls.map((c) => (
          <tr key={c.id}><td>{time.format(new Date(c.receivedAt))}</td><td>{c.httpStatus}</td><td>{c.result}</td><td className="mono">{c.eventId ?? "not trusted, so not read"}</td></tr>
        ))}
      </Table>
    </>
  );
}

function Table({ title, head, empty, children }: { title: string; head: string[]; empty: string; children: React.ReactNode[] }) {
  return (
    <section className="table-section">
      <h2>{title}</h2>
      {children.length === 0 ? <p className="muted">{empty}</p> : (
        <div className="scroll">
          <table>
            <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody>{children}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
