import { Pool, type PoolClient } from "pg";

// Keep one pool across hot reloads in development.
const globalForPool = globalThis as unknown as { pool?: Pool };

export const pool = (globalForPool.pool ??= new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 10_000,
}));

// The database may close idle connections (Neon does). The pool replaces them by itself, but
// without a listener Node would treat the event as a crash.
if (pool.listenerCount("error") === 0) {
  pool.on("error", (error) => console.warn("Idle database connection closed:", error.message));
}

// Deadlock, serialization failure, lock timeout: safe to run the whole transaction again.
const RETRYABLE = new Set(["40P01", "40001", "55P03"]);

/** Runs `work` in one transaction. Everything is saved, or nothing is. */
export async function transaction<T>(work: (db: PoolClient) => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const db = await pool.connect();
    let broken: Error | undefined;
    try {
      await db.query("BEGIN");
      await db.query("SET LOCAL lock_timeout = '15s'");
      const result = await work(db);
      await db.query("COMMIT");
      return result;
    } catch (error) {
      await db.query("ROLLBACK").catch((e: Error) => { broken = e; });
      const code = (error as { code?: string }).code ?? "";
      if (attempt >= attempts || !RETRYABLE.has(code)) throw error;
    } finally {
      db.release(broken);
    }
  }
}
