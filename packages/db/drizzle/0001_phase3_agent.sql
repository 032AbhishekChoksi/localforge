-- Phase 3: Agent orchestration, resumable SSE run events, and Git version metadata

CREATE TABLE IF NOT EXISTS "chats" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "title" text NOT NULL DEFAULT 'New chat',
  "mode" text NOT NULL DEFAULT 'build',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "chats_project_id_idx" ON "chats" ("project_id");

CREATE TABLE IF NOT EXISTS "messages" (
  "id" text PRIMARY KEY NOT NULL,
  "chat_id" text NOT NULL REFERENCES "chats"("id") ON DELETE CASCADE,
  "role" text NOT NULL,
  "content_json" jsonb NOT NULL,
  "attachments" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "messages_chat_id_idx" ON "messages" ("chat_id");

CREATE TABLE IF NOT EXISTS "runs" (
  "id" text PRIMARY KEY NOT NULL,
  "chat_id" text NOT NULL REFERENCES "chats"("id") ON DELETE CASCADE,
  "project_id" text NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "status" text NOT NULL DEFAULT 'queued',
  "limits" jsonb NOT NULL,
  "token_usage" jsonb NOT NULL DEFAULT '{"inputTokens":0,"outputTokens":0,"totalTokens":0}'::jsonb,
  "pending_question" text,
  "pending_plan" text,
  "error" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "runs_project_id_idx" ON "runs" ("project_id");
CREATE INDEX IF NOT EXISTS "runs_chat_id_idx" ON "runs" ("chat_id");
CREATE INDEX IF NOT EXISTS "runs_status_idx" ON "runs" ("status");

CREATE TABLE IF NOT EXISTS "run_events" (
  "id" text PRIMARY KEY NOT NULL,
  "run_id" text NOT NULL REFERENCES "runs"("id") ON DELETE CASCADE,
  "seq" integer NOT NULL,
  "type" text NOT NULL,
  "payload" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "run_events_run_id_seq_uidx" ON "run_events" ("run_id", "seq");
CREATE INDEX IF NOT EXISTS "run_events_run_id_idx" ON "run_events" ("run_id");

CREATE TABLE IF NOT EXISTS "versions" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "run_id" text REFERENCES "runs"("id") ON DELETE SET NULL,
  "commit_sha" text NOT NULL,
  "verified" boolean NOT NULL DEFAULT false,
  "summary" text NOT NULL DEFAULT '',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "versions_project_id_idx" ON "versions" ("project_id");
