import { and, eq } from "drizzle-orm";
import { envVars, projectDatabases } from "@localforge/db";
import { decryptSecret } from "@localforge/shared/crypto";
import { getDb } from "./db";

export async function loadPreviewEnvAndSecrets(
  projectId: string,
  encryptionKey: string,
): Promise<{ env: Record<string, string>; secrets: string[]; hasDatabase: boolean }> {
  const db = getDb();
  const [envRows, dbRows] = await Promise.all([
    db
      .select()
      .from(envVars)
      .where(and(eq(envVars.projectId, projectId), eq(envVars.environment, "preview"))),
    db
      .select()
      .from(projectDatabases)
      .where(and(eq(projectDatabases.projectId, projectId), eq(projectDatabases.environment, "preview")))
      .limit(1),
  ]);

  const env: Record<string, string> = {};
  const secrets: string[] = [];

  for (const row of envRows) {
    try {
      const value = decryptSecret(row.encryptedValue, encryptionKey);
      env[row.key] = value;
      secrets.push(value);
    } catch {
      // ignore corrupted entry
    }
  }

  let hasDatabase = false;
  const prvDb = dbRows[0];
  if (prvDb) {
    hasDatabase = true;
    try {
      const password = decryptSecret(prvDb.encryptedPassword, encryptionKey);
      const url = `postgresql://${encodeURIComponent(prvDb.dbUser)}:${encodeURIComponent(password)}@postgres-apps:5432/${prvDb.dbName}`;
      env.DATABASE_URL = url;
      secrets.push(password, url);
    } catch {
      // ignore
    }
  }

  return { env, secrets, hasDatabase };
}

export async function getPreviewDatabaseUrl(
  projectId: string,
  encryptionKey: string,
): Promise<string | null> {
  const [prvDb] = await getDb()
    .select()
    .from(projectDatabases)
    .where(and(eq(projectDatabases.projectId, projectId), eq(projectDatabases.environment, "preview")))
    .limit(1);
  if (!prvDb) return null;
  const password = decryptSecret(prvDb.encryptedPassword, encryptionKey);
  return `postgresql://${encodeURIComponent(prvDb.dbUser)}:${encodeURIComponent(password)}@postgres-apps:5432/${prvDb.dbName}`;
}

export async function loadProductionEnvAndSecrets(
  projectId: string,
  encryptionKey: string,
): Promise<{ env: Record<string, string>; secrets: string[]; prodDbUrl: string | undefined; hasDatabase: boolean }> {
  const db = getDb();
  const [envRows, dbRows] = await Promise.all([
    db
      .select()
      .from(envVars)
      .where(and(eq(envVars.projectId, projectId), eq(envVars.environment, "production"))),
    db
      .select()
      .from(projectDatabases)
      .where(and(eq(projectDatabases.projectId, projectId), eq(projectDatabases.environment, "production")))
      .limit(1),
  ]);

  const env: Record<string, string> = {};
  const secrets: string[] = [];

  for (const row of envRows) {
    try {
      const value = decryptSecret(row.encryptedValue, encryptionKey);
      env[row.key] = value;
      secrets.push(value);
    } catch {
      // ignore corrupted entry
    }
  }

  let prodDbUrl: string | undefined;
  let hasDatabase = false;
  const prdDb = dbRows[0];
  if (prdDb) {
    hasDatabase = true;
    try {
      const password = decryptSecret(prdDb.encryptedPassword, encryptionKey);
      prodDbUrl = `postgresql://${encodeURIComponent(prdDb.dbUser)}:${encodeURIComponent(password)}@postgres-apps:5432/${prdDb.dbName}`;
      env.DATABASE_URL = prodDbUrl;
      secrets.push(password, prodDbUrl);
    } catch {
      // ignore
    }
  }

  return { env, secrets, prodDbUrl, hasDatabase };
}
