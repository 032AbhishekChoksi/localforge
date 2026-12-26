import { createPlatformPool } from "./index.js";
import { runMigrations } from "./migrate-lib.js";

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required to run migrations");
  }
  const pool = createPlatformPool(databaseUrl);
  try {
    const applied = await runMigrations(pool);
    console.log(
      applied.length > 0
        ? `[db:migrate] applied: ${applied.join(", ")}`
        : "[db:migrate] database is up to date",
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("[db:migrate] failed:", err);
  process.exit(1);
});
