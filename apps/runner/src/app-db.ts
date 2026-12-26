import crypto from "node:crypto";
import pg from "pg";
import {
  analyzeSqlDestructiveness,
  sqlIdentifierSchema,
  type AppEnvironment,
  type DestructiveSqlFinding,
} from "@localforge/shared";

const { Client } = pg;

function safeSlugForDb(projectId: string): string {
  return projectId.toLowerCase().replace(/[^a-z0-9]/g, "_").slice(0, 32);
}

export function deriveDbIdentifiers(projectId: string, environment: AppEnvironment): {
  dbName: string;
  dbUser: string;
} {
  const envPrefix = environment === "preview" ? "prv" : "prd";
  const slug = safeSlugForDb(projectId);
  return {
    dbName: sqlIdentifierSchema.parse(`lf_${envPrefix}_${slug}`),
    dbUser: sqlIdentifierSchema.parse(`lf_${envPrefix}_u_${slug}`),
  };
}

function quoteIdent(name: string): string {
  const validated = sqlIdentifierSchema.parse(name);
  return `"${validated}"`;
}

function quoteLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export async function provisionProjectDatabase(options: {
  adminUrl: string;
  projectId: string;
  environment: AppEnvironment;
  dbHost?: string;
}): Promise<{
  dbName: string;
  dbUser: string;
  password: string;
  connectionUrl: string;
}> {
  const { adminUrl, projectId, environment, dbHost = "postgres-apps" } = options;
  const { dbName, dbUser } = deriveDbIdentifiers(projectId, environment);
  const password = crypto.randomBytes(24).toString("hex");

  const admin = new Client({ connectionString: adminUrl, connectionTimeoutMillis: 5_000 });
  await admin.connect();
  try {
    const roleCheck = await admin.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [dbUser]);
    if (roleCheck.rowCount && roleCheck.rowCount > 0) {
      await admin.query(`ALTER ROLE ${quoteIdent(dbUser)} WITH PASSWORD ${quoteLiteral(password)}`);
    } else {
      await admin.query(
        `CREATE ROLE ${quoteIdent(dbUser)} WITH LOGIN PASSWORD ${quoteLiteral(password)} NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION`,
      );
    }

    const dbCheck = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (!dbCheck.rowCount || dbCheck.rowCount === 0) {
      await admin.query(`CREATE DATABASE ${quoteIdent(dbName)} OWNER ${quoteIdent(dbUser)}`);
    }

    // Strict isolation: revoke PUBLIC access on target DB AND on default postgres DB
    await admin.query(`REVOKE ALL ON DATABASE ${quoteIdent(dbName)} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT, TEMP ON DATABASE ${quoteIdent(dbName)} TO ${quoteIdent(dbUser)}`);
    await admin.query(`REVOKE ALL ON DATABASE postgres FROM PUBLIC`);
    await admin.query(`REVOKE CONNECT ON DATABASE postgres FROM ${quoteIdent(dbUser)}`);
  } finally {
    await admin.end();
  }

  // Ensure the limited user owns schema public inside its own database (PG 15+)
  const targetUrl = new URL(adminUrl);
  targetUrl.pathname = `/${dbName}`;
  const targetAdmin = new Client({ connectionString: targetUrl.toString(), connectionTimeoutMillis: 5_000 });
  await targetAdmin.connect();
  try {
    await targetAdmin.query(`ALTER SCHEMA public OWNER TO ${quoteIdent(dbUser)}`);
    await targetAdmin.query(`REVOKE ALL ON SCHEMA public FROM PUBLIC`);
    await targetAdmin.query(`GRANT ALL ON SCHEMA public TO ${quoteIdent(dbUser)}`);
  } finally {
    await targetAdmin.end();
  }

  const connectionUrl = `postgresql://${encodeURIComponent(dbUser)}:${encodeURIComponent(password)}@${dbHost}:5432/${dbName}`;
  return { dbName, dbUser, password, connectionUrl };
}

export async function listDatabaseTables(connectionUrl: string): Promise<Array<{ name: string; rowCount: number }>> {
  const client = new Client({ connectionString: connectionUrl, connectionTimeoutMillis: 5_000 });
  await client.connect();
  try {
    const res = await client.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
       ORDER BY table_name`,
    );
    const tables: Array<{ name: string; rowCount: number }> = [];
    for (const row of res.rows) {
      const safeName = sqlIdentifierSchema.safeParse(row.table_name);
      if (!safeName.success) continue;
      const countRes = await client.query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM public.${quoteIdent(safeName.data)}`,
      );
      tables.push({ name: safeName.data, rowCount: Number(countRes.rows[0]?.c ?? 0) });
    }
    return tables;
  } finally {
    await client.end();
  }
}

export async function readDatabaseTableRows(
  connectionUrl: string,
  tableName: string,
  limit = 50,
  offset = 0,
): Promise<{ table: string; columns: string[]; rows: Array<Record<string, unknown>>; totalRows: number }> {
  const safeTable = sqlIdentifierSchema.parse(tableName);
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const safeOffset = Math.max(0, Math.floor(offset));

  const client = new Client({ connectionString: connectionUrl, connectionTimeoutMillis: 5_000 });
  await client.connect();
  try {
    // Verify table exists in public schema
    const exists = await client.query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1`,
      [safeTable],
    );
    if (!exists.rowCount || exists.rowCount === 0) {
      throw new Error(`Table '${safeTable}' not found`);
    }

    const colRes = await client.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = $1
       ORDER BY ordinal_position`,
      [safeTable],
    );
    const columns = colRes.rows.map((r) => r.column_name);

    const countRes = await client.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM public.${quoteIdent(safeTable)}`,
    );
    const dataRes = await client.query<Record<string, unknown>>(
      `SELECT * FROM public.${quoteIdent(safeTable)} LIMIT $1 OFFSET $2`,
      [safeLimit, safeOffset],
    );

    return {
      table: safeTable,
      columns,
      rows: dataRes.rows,
      totalRows: Number(countRes.rows[0]?.c ?? 0),
    };
  } finally {
    await client.end();
  }
}

export async function applyProjectMigration(options: {
  connectionUrl: string;
  name: string;
  sql: string;
  approvedDestructive?: boolean;
}): Promise<{
  applied: boolean;
  alreadyApplied?: boolean;
  requiresApproval?: boolean;
  findings?: DestructiveSqlFinding[];
}> {
  const safety = analyzeSqlDestructiveness(options.sql);
  if (safety.destructive && !options.approvedDestructive) {
    return {
      applied: false,
      requiresApproval: true,
      findings: safety.findings,
    };
  }

  const client = new Client({ connectionString: options.connectionUrl, connectionTimeoutMillis: 5_000 });
  await client.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS _app_migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    const existing = await client.query("SELECT 1 FROM _app_migrations WHERE name = $1", [options.name]);
    if (existing.rowCount && existing.rowCount > 0) {
      return { applied: false, alreadyApplied: true };
    }
    await client.query("BEGIN");
    try {
      await client.query(options.sql);
      await client.query("INSERT INTO _app_migrations (name) VALUES ($1)", [options.name]);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
    return { applied: true };
  } finally {
    await client.end();
  }
}
