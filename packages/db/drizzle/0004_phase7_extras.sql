-- Phase 7: Templates, Design Systems, and Optional GitHub Sync

ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "template_id" text;

CREATE TABLE IF NOT EXISTS "templates" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "definition" jsonb NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "templates_owner_id_idx" ON "templates" ("owner_id");

CREATE TABLE IF NOT EXISTS "design_systems" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "definition" jsonb NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "design_systems_owner_id_idx" ON "design_systems" ("owner_id");

CREATE TABLE IF NOT EXISTS "github_connections" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL UNIQUE REFERENCES "projects"("id") ON DELETE CASCADE,
  "repo_owner" text NOT NULL,
  "repo_name" text NOT NULL,
  "default_branch" text NOT NULL DEFAULT 'main',
  "encrypted_token" text,
  "last_branch" text,
  "last_pr_url" text,
  "last_synced_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
