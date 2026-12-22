// Creates the tables and seed data. Runs before every build and is safe to repeat.
import { readFile } from "node:fs/promises";
import pg from "pg";

try { process.loadEnvFile(".env.local"); } catch { /* hosted: variables are already set */ }

// Neon also gives a direct (unpooled) address, which is the right one for schema changes.
const connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set. See README.md > Run it locally.");
  process.exit(1);
}

const client = new pg.Client({ connectionString });
await client.connect();
try {
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(811)"); // two deploys at once take turns
  for (const file of ["schema.sql", "seed.sql"]) {
    await client.query(await readFile(new URL(`../db/${file}`, import.meta.url), "utf8"));
  }
  await client.query("COMMIT");
  console.log("Database is ready.");
} finally {
  await client.end();
}
