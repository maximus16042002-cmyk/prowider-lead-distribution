import { execFileSync } from "node:child_process";
import pg from "pg";
import { testDbUrl } from "./test-db-url";

export default async function setup() {
  const url = new URL(testDbUrl);
  const name = url.pathname.slice(1);
  url.pathname = "/postgres";
  const admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
  if (exists.rowCount === 0) await admin.query(`CREATE DATABASE ${pg.escapeIdentifier(name)}`);
  await admin.end();
  execFileSync(process.execPath, ["scripts/setup-db.mjs"], {
    env: { ...process.env, DATABASE_URL: testDbUrl, DATABASE_URL_UNPOOLED: testDbUrl },
  });
}
