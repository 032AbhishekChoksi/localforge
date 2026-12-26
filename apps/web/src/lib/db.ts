import { createPlatformDb, createPlatformPool, type PlatformDb, type PlatformPool } from "@localforge/db";

let pool: PlatformPool | null = null;
let db: PlatformDb | null = null;

export function getPool(): PlatformPool {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) {
      throw new Error("DATABASE_URL is not configured");
    }
    pool = createPlatformPool(url);
  }
  return pool;
}

export function getDb(): PlatformDb {
  if (!db) {
    db = createPlatformDb(getPool());
  }
  return db;
}
