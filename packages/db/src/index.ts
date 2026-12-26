import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.js";

const { Pool } = pg;

export type PlatformPool = pg.Pool;
export type PlatformDb = ReturnType<typeof createPlatformDb>;

export function createPlatformPool(databaseUrl: string): PlatformPool {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required");
  }
  return new Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}

export function createPlatformDb(pool: PlatformPool) {
  return drizzle({ client: pool, schema });
}

export async function pingDatabase(
  pool: PlatformPool,
  timeoutMs = 3_000,
): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const start = Date.now();
  try {
    await Promise.race([
      pool.query("SELECT 1 AS ok"),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Database ping timed out")), timeoutMs),
      ),
    ]);
    return { ok: true, latencyMs: Date.now() - start };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : "Unknown database error",
    };
  }
}

export { schema };
export * from "./schema.js";
