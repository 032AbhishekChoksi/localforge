-- Phase 6: Published app deployments & release history

CREATE TABLE IF NOT EXISTS "deployments" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "version_id" text REFERENCES "versions"("id") ON DELETE SET NULL,
  "slug" text NOT NULL,
  "commit_sha" text NOT NULL,
  "release_ref" text NOT NULL UNIQUE,
  "url" text NOT NULL,
  "status" text NOT NULL,
  "is_active" boolean NOT NULL DEFAULT false,
  "db_backup_ref" text,
  "error" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "deployments_project_id_idx" ON "deployments" ("project_id");
CREATE INDEX IF NOT EXISTS "deployments_project_active_idx" ON "deployments" ("project_id", "is_active");
