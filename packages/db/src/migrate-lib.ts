import fs from "node:fs";
import path from "node:path";
import type { PlatformPool } from "./index.js";

export async function runMigrations(
  pool: PlatformPool,
  migrationsDir = path.join(import.meta.dirname, "..", "drizzle"),
): Promise<string[]> {
  const applied: string[] = [];
  const lockClient = await pool.connect();
  try {
    await lockClient.query("SELECT pg_advisory_lock(71000)");
    await lockClient.query(`
      CREATE TABLE IF NOT EXISTS _localforge_migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    for (const file of files) {
      const existing = await lockClient.query(
        "SELECT 1 FROM _localforge_migrations WHERE name = $1",
        [file],
      );
      if (existing.rowCount && existing.rowCount > 0) continue;
      const sqlText = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      await lockClient.query("BEGIN");
      try {
        await lockClient.query(sqlText);
        await lockClient.query("INSERT INTO _localforge_migrations (name) VALUES ($1)", [file]);
        await lockClient.query("COMMIT");
        applied.push(file);
      } catch (err) {
        await lockClient.query("ROLLBACK");
        throw err;
      }
    }
    return applied;
  } finally {
    await lockClient.query("SELECT pg_advisory_unlock(71000)").catch(() => undefined);
    lockClient.release();
  }
}
