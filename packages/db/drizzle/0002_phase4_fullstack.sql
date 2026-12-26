-- Phase 4: Encrypted per-environment variables and per-project PostgreSQL credentials

CREATE TABLE IF NOT EXISTS "env_vars" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "environment" text NOT NULL,
  "key" text NOT NULL,
  "encrypted_value" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "env_vars_project_env_key_uidx"
  ON "env_vars" ("project_id", "environment", "key");
CREATE INDEX IF NOT EXISTS "env_vars_project_id_idx" ON "env_vars" ("project_id");

CREATE TABLE IF NOT EXISTS "project_databases" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "environment" text NOT NULL,
  "db_name" text NOT NULL UNIQUE,
  "db_user" text NOT NULL UNIQUE,
  "encrypted_password" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "project_databases_project_env_uidx"
  ON "project_databases" ("project_id", "environment");
