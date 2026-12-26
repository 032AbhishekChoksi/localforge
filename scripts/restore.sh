#!/usr/bin/env bash
set -euo pipefail

# LocalForge Restore Script
# Usage: bash scripts/restore.sh <backup-directory>
# Verifies SHA-256 checksums in manifest.json before restoring:
#   - postgres-platform
#   - postgres-apps
#   - localforge_git volume
#   - localforge_backups volume

BACKUP_DIR="${1:-}"
COMPOSE_FILE="infra/compose.yaml"
ENV_FILE=".env"

if [[ -z "$BACKUP_DIR" || ! -d "$BACKUP_DIR" ]]; then
  echo "Usage: bash scripts/restore.sh <backup-directory>" >&2
  exit 1
fi
if [[ ! -f "$ENV_FILE" ]]; then
  echo "ERROR: .env not found. Restore your original .env (especially APP_ENCRYPTION_KEY) before running restore." >&2
  exit 1
fi

ABS_IN="$(cd "$BACKUP_DIR" && (pwd -W 2>/dev/null || pwd))"
export MSYS_NO_PATHCONV=1

if [[ ! -f "$ABS_IN/manifest.json" ]]; then
  echo "ERROR: manifest.json missing from $ABS_IN" >&2
  exit 1
fi

echo "[restore] Verifying SHA-256 checksums..."
node -e '
  const fs = require("node:fs");
  const path = require("node:path");
  const crypto = require("node:crypto");
  const dir = process.argv[1];
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  for (const [name, meta] of Object.entries(manifest.files)) {
    const full = path.join(dir, name);
    if (!fs.existsSync(full)) {
      throw new Error("Missing backup artifact: " + name);
    }
    const buf = fs.readFileSync(full);
    const actual = crypto.createHash("sha256").update(buf).digest("hex");
    if (actual !== meta.sha256) {
      throw new Error("Checksum mismatch for " + name + ": expected " + meta.sha256 + " got " + actual);
    }
  }
  console.log("[restore] All checksums verified.");
' "$ABS_IN"

echo "[restore] Ensuring database containers are running (pausing app services during restore)..."
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" up -d postgres-platform postgres-apps
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" stop web worker runner 2>/dev/null || true

echo "[restore] 1/4 Restoring postgres-platform..."
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T postgres-platform \
  sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "DROP SCHEMA IF EXISTS pgboss CASCADE; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;"'
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T postgres-platform \
  sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  < "$ABS_IN/postgres-platform.sql"

echo "[restore] 2/4 Restoring postgres-apps..."
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T postgres-apps \
  sh -c 'psql -U "$POSTGRES_USER" -d postgres' \
  < "$ABS_IN/postgres-apps.sql"

echo "[restore] 3/4 Restoring localforge_git volume..."
docker run --rm \
  -v localforge_localforge_git:/dst \
  -v "$ABS_IN:/src:ro" \
  node:26.15.1-bookworm-slim \
  sh -c 'rm -rf /dst/* && tar -xzf /src/localforge-git.tar.gz -C /dst'

echo "[restore] 4/4 Restoring localforge_backups volume..."
docker run --rm \
  -v localforge_localforge_backups:/dst \
  -v "$ABS_IN:/src:ro" \
  node:26.15.1-bookworm-slim \
  sh -c 'rm -rf /dst/* && tar -xzf /src/localforge-app-backups.tar.gz -C /dst'

echo "[restore] Restarting runner, worker, web, and caddy..."
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" up -d runner worker web caddy
echo "[restore] Restore complete."
