import { afterAll, afterEach, beforeEach, expect, test } from "vitest";
import { rotationOrder } from "@/lib/allocation";
import { pool } from "@/lib/db";
import { leadSchema, retryPendingLeads } from "@/lib/leads";
import { resetDemo } from "@/lib/reset";
import { newMobile, send, sendMany, used, violations } from "./helpers";

beforeEach(resetDemo);
afterEach(async () => expect(await violations()).toBe(0));
afterAll(() => pool.end());

const providersOf = (r: Awaited<ReturnType<typeof send>>) =>
  !r.duplicate && r.status === "allocated" ? r.providerIds : [];

test("rotation starts after the last served provider and wraps around", () => {
  const pool = [{ position: 1 }, { position: 2 }, { position: 3 }];
  expect(rotationOrder(pool, 0).map((p) => p.position)).toEqual([1, 2, 3]);
  expect(rotationOrder(pool, 2).map((p) => p.position)).toEqual([3, 1, 2]);
  expect(rotationOrder(pool, 3).map((p) => p.position)).toEqual([1, 2, 3]);
});

test.each([
  [1, [1], [2, 3, 4]],
  [2, [5], [6, 7, 8]],
  [3, [1, 4], [2, 3, 5, 6, 7, 8]],
])("service %i uses its mandatory providers and shares the rest equally", async (service, mandatory, rotation) => {
  const counts = new Map<number, number>();
  for (let i = 0; i < 6; i++) {
    const providers = providersOf(await send(service));
    expect(new Set(providers).size).toBe(3);
    expect(providers).toEqual(expect.arrayContaining(mandatory));
    const others = providers.filter((p) => !mandatory.includes(p));
    for (const p of others) {
      expect(rotation).toContain(p);
      counts.set(p, (counts.get(p) ?? 0) + 1);
    }
  }
  // 6 leads: 12 places over 3 providers, or 6 places over 6 providers.
  expect([...counts.values()]).toEqual(rotation.map(() => (6 * (3 - mandatory.length)) / rotation.length));
});

test("the same mobile is refused for the same service and accepted for another", async () => {
  const mobile = newMobile();
  expect((await send(1, mobile)).duplicate).toBe(false);
  expect((await send(2, mobile)).duplicate).toBe(false);
  expect((await send(1, mobile)).duplicate).toBe(true);
});

test("20 identical enquiries at the same moment save one lead", async () => {
  const mobile = newMobile();
  const results = await Promise.all(Array.from({ length: 20 }, () => send(1, mobile)));
  expect(results.filter((r) => !r.duplicate)).toHaveLength(1);
  expect(await used()).toMatchObject({ 1: 1 });
});

test("20 leads at once for one service: 10 allocated, 10 pending, nobody over quota", async () => {
  const results = await sendMany(20, () => 1);
  expect(results.filter((r) => providersOf(r).length === 3)).toHaveLength(10);
  const pending = results.filter((r) => !r.duplicate && r.status === "pending");
  expect(pending).toHaveLength(10);
  expect(pending[0]).toMatchObject({ reason: "Mandatory Provider 1 has used its monthly quota" });
  const u = await used();
  expect(u[1]).toBe(10);
  expect([u[2], u[3], u[4]].sort()).toEqual([6, 7, 7]); // 20 places shared by three
});

test("60 mixed leads at once finish without deadlocks or broken records", async () => {
  await sendMany(60, (i) => (i % 3) + 1);
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM leads");
  expect(rows[0].n).toBe(60);
});

test("an inactive mandatory provider makes the lead pending, and a retry completes it", async () => {
  await pool.query("UPDATE providers SET is_active = false WHERE id = 4");
  expect(await send(3)).toMatchObject({ status: "pending", reason: "Mandatory Provider 4 is inactive" });
  expect(await retryPendingLeads()).toEqual({ tried: 1, allocated: 0 });
  await pool.query("UPDATE providers SET is_active = true WHERE id = 4");
  // Two retries at once must not assign it twice.
  const both = await Promise.all([retryPendingLeads(), retryPendingLeads()]);
  expect(both[0].allocated + both[1].allocated).toBe(1);
});

test("inactive rotation providers are skipped; too few of them makes the lead pending", async () => {
  await pool.query("UPDATE providers SET is_active = false WHERE id = 6");
  for (let i = 0; i < 3; i++) expect(providersOf(await send(2))).toEqual(expect.arrayContaining([5, 7, 8]));
  await pool.query("UPDATE providers SET is_active = false WHERE id = 7");
  expect(await send(2)).toMatchObject({ status: "pending", reason: expect.stringContaining("only 1 available") });
});

test("the database itself refuses a half-finished allocation and an exceeded quota", async () => {
  await send(1);
  await expect(pool.query("DELETE FROM lead_assignments WHERE slot = 3")).rejects.toThrow(/has 2 assignments/);
  await expect(pool.query("UPDATE provider_quota SET used = 11")).rejects.toThrow(/provider_quota_not_exceeded/);
});

test("form input is cleaned and checked", () => {
  const ok = { customerName: " Asha ", mobile: "+91 99999-99999", city: "Madurai", serviceId: "1", description: "Need help" };
  expect(leadSchema.parse(ok)).toMatchObject({ customerName: "Asha", mobile: "9999999999", serviceId: 1 });
  for (const bad of [{ mobile: "12345" }, { serviceId: "4" }, { serviceId: "" }, { customerName: " " }, { description: "" }]) {
    expect(leadSchema.safeParse({ ...ok, ...bad }).success).toBe(false);
  }
});
