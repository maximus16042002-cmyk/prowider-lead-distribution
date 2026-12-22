"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function Login() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/test/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))),
      });
      if (response.ok) return router.refresh();
      const data = await response.json();
      setError(data.fields?.password ?? data.error);
    } catch {
      setError("Could not reach the server. Try again.");
    }
    setBusy(false);
  }

  return (
    <div className="narrow">
      <h1>Test tools</h1>
      <p className="lead">These tools can activate subscriptions and clear data, so they need a password.</p>
      <form onSubmit={submit} className="form">
        <div className="field">
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required />
          {error && <p className="field-error" role="alert">{error}</p>}
        </div>
        <button className="primary" disabled={busy}>{busy ? "Checking…" : "Open test tools"}</button>
      </form>
    </div>
  );
}
