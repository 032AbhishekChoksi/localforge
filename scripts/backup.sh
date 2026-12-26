#!/usr/bin/env bash
set -euo pipefail

# LocalForge Backup Script
# Usage: bash scripts/backup.sh [output-directory]
# Backs up:
#   - postgres-platform (pg_dump)
#   - postgres-apps (pg_dumpall: includes all generated-app databases, roles, and grants)
#   - localforge_git volume (external bare Git repositories)
#   - localforge_backups volume (per-release production DB backups)
# Note: .env is NOT included inside the backup bundle; store .env separately in a password manager / vault.

OUT_DIR="${1:-./backups/$(date -u +%Y%m%dT%H%M%SZ)}"
COMPOSE_FILE="infra/compose.yaml"
ENV_FILE=".env"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "ERROR: .env not found in current directory." >&2
  exit 1
fi

mkdir -p "$OUT_DIR"
ABS_OUT="$(cd "$OUT_DIR" && (pwd -W 2>/dev/null || pwd))"
export MSYS_NO_PATHCONV=1

echo "[backup] Writing LocalForge backup to $ABS_OUT"

echo "[backup] 1/4 Dumping postgres-platform..."
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T postgres-platform \
  sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  > "$ABS_OUT/postgres-platform.sql"

echo "[backup] 2/4 Dumping postgres-apps (all databases & roles)..."
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T postgres-apps \
  sh -c 'pg_dumpall --clean --if-exists -U "$POSTGRES_USER"' \
  > "$ABS_OUT/postgres-apps.sql"

echo "[backup] 3/4 Archiving localforge_git volume..."
docker run --rm \
  -v localforge_localforge_git:/src:ro \
  -v "$ABS_OUT:/dst" \
  node:26.15.1-bookworm-slim \
  tar -czf /dst/localforge-git.tar.gz -C /src .

echo "[backup] 4/4 Archiving localforge_backups volume..."
docker run --rm \
  -v localforge_localforge_backups:/src:ro \
  -v "$ABS_OUT:/dst" \
  node:26.15.1-bookworm-slim \
  tar -czf /dst/localforge-app-backups.tar.gz -C /src .

echo "[backup] Computing SHA-256 manifest..."
node -e '
  const fs = require("node:fs");
  const path = require("node:path");
  const crypto = require("node:crypto");
  const dir = process.argv[1];
  const files = [
    "postgres-platform.sql",
    "postgres-apps.sql",
    "localforge-git.tar.gz",
    "localforge-app-backups.tar.gz",
  ];
  const checksums = {};
  for (const f of files) {
    const buf = fs.readFileSync(path.join(dir, f));
    checksums[f] = {
      sha256: crypto.createHash("sha256").update(buf).digest("hex"),
      bytes: buf.length,
    };
  }
  fs.writeFileSync(
    path.join(dir, "manifest.json"),
    JSON.stringify({ version: 1, createdAt: new Date().toISOString(), files: checksums }, null, 2) + "\n",
  );
' "$ABS_OUT"

echo "[backup] Complete! Reminder: back up .env separately (APP_ENCRYPTION_KEY is required to decrypt stored secrets)."
