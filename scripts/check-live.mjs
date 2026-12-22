// Checks a running copy of the app over HTTP, the way a tester would.
//   node scripts/check-live.mjs https://your-app.vercel.app
// It clears the demo data before and after. The password comes from TEST_TOOLS_PASSWORD.
import assert from "node:assert/strict";

try { process.loadEnvFile(".env.local"); } catch { /* use the real environment */ }
const base = process.argv[2] ?? "http://localhost:3100";
let cookie = "";

async function call(path, body, method = body ? "POST" : "GET", headers = {}) {
  const response = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", cookie, ...headers },
    body: body && JSON.stringify(body),
  });
  const setCookie = response.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0];
  return { http: response.status, ...(await response.json().catch(() => ({}))) };
}
let serial = Math.floor(Math.random() * 1e8) * 10;
const mobile = () => String(9_000_000_000 + serial++);
const lead = (serviceId, number = mobile()) =>
  call("/api/leads", { customerName: "Live Check", mobile: number, city: "Bengaluru", serviceId, description: "Automatic check" });
const together = (n, make) => Promise.all(Array.from({ length: n }, (_, i) => make(i)));
const dashboard = async (query = "") => (await call(`/api/dashboard${query}`)).providers;

async function step(name, work) {
  const start = Date.now();
  await work();
  console.log(`ok  ${name} (${Date.now() - start} ms)`);
}

await step("pages open", async () => {
  for (const path of ["/", "/request-service", "/dashboard", "/test-tools"]) assert.equal((await fetch(base + path)).status, 200, path);
});
await step("test tools are locked without the password", async () => {
  for (const [path, body] of [["/api/test/state"], ["/api/test/payment", { providerId: 1, scenario: "success" }], ["/api/test/reset", {}]]) {
    assert.equal((await call(path, body)).http, 401, path);
  }
  assert.equal((await call("/api/test/login", { password: "wrong" })).http, 401);
});
assert.ok(process.env.TEST_TOOLS_PASSWORD, "Set TEST_TOOLS_PASSWORD");
assert.equal((await call("/api/test/login", { password: process.env.TEST_TOOLS_PASSWORD })).http, 200, "login failed");
await call("/api/test/reset", {});

await step("duplicate rule", async () => {
  const number = mobile();
  assert.equal((await lead(1, number)).http, 201);
  assert.equal((await lead(2, number)).http, 201);
  assert.equal((await lead(1, number)).http, 409);
  const same = mobile();
  const results = await together(10, () => lead(2, same));
  assert.deepEqual(results.map((r) => r.http).sort(), [201, ...Array(9).fill(409)]);
});
await call("/api/test/reset", {});
await step("20 leads at once: exactly 3 providers each, nobody over quota", async () => {
  const results = await together(20, (i) => lead((i % 3) + 1));
  assert.ok(results.every((r) => r.http === 201), JSON.stringify(results.find((r) => r.http !== 201)));
  const allocated = results.filter((r) => r.status === "allocated");
  for (const r of allocated) assert.equal(new Set(r.providerIds).size, 3);
  const providers = await dashboard();
  assert.equal(providers.reduce((n, p) => n + p.used, 0), allocated.length * 3);
  assert.ok(providers.every((p) => p.used <= 10));
  console.log(`    ${allocated.length} allocated, ${20 - allocated.length} pending; used: ${providers.map((p) => p.used).join(" ")}`);
});
await step("payments: invalid, failed, duplicate, successful", async () => {
  const pay = (scenario) => call("/api/test/payment", { providerId: 1, scenario });
  const invalid = await pay("invalid_signature");
  assert.equal(invalid.calls[0].httpStatus, 401);
  assert.deepEqual(invalid.after, invalid.before);
  const failed = await pay("failed");
  assert.equal(failed.calls[0].result, "payment_failed");
  assert.equal(failed.after.subscription, "inactive");
  const duplicate = await pay("duplicate");
  assert.deepEqual(duplicate.calls.map((c) => c.result).sort(), ["activated", "duplicate", "duplicate"]);
  assert.equal(duplicate.after.subscription, "active");
});
await step("webhook called directly without a signature", async () => {
  assert.equal((await call("/api/webhook/payment-success", { id: "x" })).http, 401);
});
await step("failed email keeps the lead and can be retried", async () => {
  await call("/api/test/reset", {});
  await call("/api/test/email-failure", { emailDown: true });
  assert.equal((await lead(2)).status, "allocated");
  let state;
  for (let i = 0; i < 20; i++) {
    state = await call("/api/test/state");
    if (state.notifications.filter((n) => n.status === "failed").length === 3) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.equal(state.notifications.filter((n) => n.status === "failed").length, 3);
  await call("/api/test/email-failure", { emailDown: false });
  assert.equal((await call("/api/test/retry", { what: "notifications" })).sent, 3);
  assert.equal((await call("/api/test/state")).totals.assignments, 3);
});
await step("search, filter and paging", async () => {
  await together(7, () => lead(2));
  const five = (await dashboard("?pages=5:2")).find((p) => p.id === 5);
  assert.deepEqual([five.page, five.pages, five.leads.length], [2, 2, 3]);
  assert.equal((await dashboard("?service=1")).find((p) => p.id === 5).matching, 0);
  assert.equal((await dashboard("?search=%25")).find((p) => p.id === 5).matching, 0);
  assert.equal((await dashboard("?search=live%20check")).find((p) => p.id === 5).matching, 8);
});
await call("/api/test/reset", {});
console.log("All checks passed.");
