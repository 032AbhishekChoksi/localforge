import { describe, expect, it } from "vitest";
import { analyzeSqlDestructiveness } from "./sql-safety.js";

describe("analyzeSqlDestructiveness", () => {
  it("allows safe additive migrations", () => {
    const sql = `
      -- Add tasks table
      CREATE TABLE IF NOT EXISTS "tasks" (
        "id" text PRIMARY KEY,
        "title" text NOT NULL
      );
      ALTER TABLE "tasks" ADD COLUMN "priority" text DEFAULT 'normal';
    `;
    const res = analyzeSqlDestructiveness(sql);
    expect(res.destructive).toBe(false);
    expect(res.findings).toHaveLength(0);
  });

  it("flags drop, rename, truncate, column type change, and unfiltered delete", () => {
    expect(analyzeSqlDestructiveness("DROP TABLE tasks;").destructive).toBe(true);
    expect(analyzeSqlDestructiveness("ALTER TABLE tasks DROP COLUMN title;").destructive).toBe(true);
    expect(analyzeSqlDestructiveness("ALTER TABLE tasks RENAME COLUMN title TO name;").destructive).toBe(true);
    expect(analyzeSqlDestructiveness("ALTER TABLE tasks ALTER COLUMN count TYPE integer;").destructive).toBe(true);
    expect(analyzeSqlDestructiveness("TRUNCATE tasks;").destructive).toBe(true);
    expect(analyzeSqlDestructiveness("DELETE FROM tasks;").destructive).toBe(true);
    expect(analyzeSqlDestructiveness("DELETE FROM tasks WHERE id = '1';").destructive).toBe(false);
  });

  it("ignores destructive keywords inside SQL comments", () => {
    const sql = `
      -- Note: never DROP TABLE here
      /* TRUNCATE users; */
      CREATE TABLE "notes" ("id" text PRIMARY KEY);
    `;
    expect(analyzeSqlDestructiveness(sql).destructive).toBe(false);
  });
});
