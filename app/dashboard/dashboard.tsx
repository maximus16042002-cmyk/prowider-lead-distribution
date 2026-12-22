"use client";

import { useEffect, useRef, useState } from "react";
import type { DashboardProvider } from "@/lib/dashboard";
import { QuotaMeter } from "../quota-meter";

const REFRESH_MS = 2000;
const time = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

export function Dashboard({ initial }: { initial: DashboardProvider[] }) {
  const [providers, setProviders] = useState(initial);
  const [search, setSearch] = useState("");
  const [service, setService] = useState("");
  const [pages, setPages] = useState<Record<number, number>>({});
  const [online, setOnline] = useState(true);
  // Total per provider when the page opened: anything above that is new since then.
  const [firstTotals] = useState(() => new Map(initial.map((p) => [p.id, p.totalLeads])));
  const firstRun = useRef(true);

  const pageList = Object.entries(pages).map(([id, page]) => `${id}:${page}`).join(",");
  const url = `/api/dashboard?${new URLSearchParams({ search, service, pages: pageList })}`;

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();

    async function refresh() {
      clearTimeout(timer);
      try {
        const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error(String(response.status));
        const data = await response.json();
        if (controller.signal.aborted) return;
        setProviders(data.providers);
        setOnline(true);
      } catch {
        if (controller.signal.aborted) return;
        setOnline(false); // keep showing the last data and try again
      }
      // Next check starts only after this one ends. A hidden tab waits until it is visible again.
      if (!document.hidden) timer = setTimeout(refresh, REFRESH_MS);
    }
    const onVisible = () => { if (!document.hidden) refresh(); };

    document.addEventListener("visibilitychange", onVisible);
    // Small delay so typing in the search box does not send a request per key.
    timer = setTimeout(refresh, firstRun.current ? REFRESH_MS : 250);
    firstRun.current = false;
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [url]);

  const filtering = search.trim() !== "" || service !== "";

  return (
    <>
      <div className="page-head">
        <h1>Provider dashboard</h1>
        <p className={online ? "live" : "live off"} role="status">{online ? "Live" : "Connection lost, retrying"}</p>
      </div>
      <div className="filters">
        <input
          type="search"
          aria-label="Search leads"
          placeholder="Search name, mobile, city or description"
          value={search}
          maxLength={100}
          onChange={(e) => { setSearch(e.target.value); setPages({}); }}
        />
        <select aria-label="Filter by service" value={service} onChange={(e) => { setService(e.target.value); setPages({}); }}>
          <option value="">All services</option>
          <option value="1">Service 1</option>
          <option value="2">Service 2</option>
          <option value="3">Service 3</option>
        </select>
      </div>

      <div className="providers">
        {providers.map((p) => {
          const newLeads = p.totalLeads - (firstTotals.get(p.id) ?? 0);
          return (
            <section key={p.id} className="provider" aria-labelledby={`provider-${p.id}`}>
              <header>
                <div>
                  <h2 id={`provider-${p.id}`}>
                    {p.name}
                    {!p.isActive && <span className="tag bad">Inactive</span>}
                    {p.subscribed && <span className="tag good">Subscribed</span>}
                  </h2>
                  <p className="muted">{p.services.join(", ")}</p>
                </div>
                <QuotaMeter used={p.used} quota={p.quota} />
              </header>
              <dl className="stats">
                <div><dt>Monthly quota</dt><dd>{p.quota}</dd></div>
                <div><dt>Total received</dt><dd>{p.totalLeads}</dd></div>
                <div><dt>Remaining</dt><dd>{p.quota - p.used}</dd></div>
              </dl>

              {p.leads.length === 0 ? (
                <p className="empty">{filtering ? "No leads match your search." : "No leads yet."}</p>
              ) : (
                <ul className="leads">
                  {p.leads.map((lead, i) => (
                    <li key={lead.leadId} className={!filtering && (p.page - 1) * 5 + i < newLeads ? "new" : undefined}>
                      <div className="lead-top">
                        <strong>{lead.customerName}</strong>
                        <span className="tag">{lead.serviceName}</span>
                      </div>
                      <p className="lead-meta">
                        <a href={`tel:+91${lead.mobile}`}>{lead.mobile}</a> · {lead.city} ·{" "}
                        <time dateTime={lead.receivedAt}>{time.format(new Date(lead.receivedAt))}</time>
                      </p>
                      <p>{lead.description}</p>
                    </li>
                  ))}
                </ul>
              )}

              {p.pages > 1 && (
                <nav className="pager" aria-label={`${p.name} leads pages`}>
                  <button disabled={p.page <= 1} onClick={() => setPages({ ...pages, [p.id]: p.page - 1 })}>Newer</button>
                  <span>Page {p.page} of {p.pages}</span>
                  <button disabled={p.page >= p.pages} onClick={() => setPages({ ...pages, [p.id]: p.page + 1 })}>Older</button>
                </nav>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
