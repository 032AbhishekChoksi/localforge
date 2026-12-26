#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ROOT_DIR}/.env"
EXAMPLE_FILE="${ROOT_DIR}/.env.example"

echo "==> LocalForge host checks"
echo "OS: $(uname -s) $(uname -r) ($(uname -m))"

if command -v docker >/dev/null 2>&1; then
  echo "Docker: $(docker --version)"
  if docker compose version >/dev/null 2>&1; then
    echo "Compose: $(docker compose version)"
  else
    echo "WARNING: docker compose plugin not found" >&2
  fi
  if docker info >/dev/null 2>&1; then
    RUNTIMES="$(docker info --format '{{json .Runtimes}}' 2>/dev/null || echo '{}')"
    echo "Docker runtimes: ${RUNTIMES}"
    if echo "${RUNTIMES}" | grep -q '"runsc"'; then
      echo "gVisor (runsc): AVAILABLE"
    else
      echo "WARNING: gVisor (runsc) is NOT available on this host."
      echo "         Untrusted generated code MUST run under gVisor on Linux."
      echo "         Keeping SANDBOX_RUNTIME=runsc and ALLOW_UNSAFE_RUNC=false."
      echo "         Only set ALLOW_UNSAFE_RUNC=true manually if this instance is for trusted users only."
    fi
    MEM_BYTES="$(docker info --format '{{.MemTotal}}' 2>/dev/null || echo '0')"
    if [ "${MEM_BYTES}" -gt 0 ] 2>/dev/null; then
      MEM_GB="$((MEM_BYTES / 1024 / 1024 / 1024))"
      echo "Docker Engine RAM: ~${MEM_GB} GiB"
      if [ "${MEM_GB}" -lt 6 ]; then
        echo "WARNING: Docker Engine has <6 GiB RAM. Raise Docker memory to 6-8+ GiB before Phase 2 sandboxes."
      fi
    fi
  else
    echo "WARNING: Docker daemon is not reachable." >&2
  fi
else
  echo "ERROR: docker is required." >&2
  exit 1
fi

rand_hex() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 32
  elif command -v node >/dev/null 2>&1; then
    node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
  else
    echo "ERROR: need openssl or node to generate secrets." >&2
    exit 1
  fi
}

rand_b64() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -base64 32 | tr -d '\n'
  elif command -v node >/dev/null 2>&1; then
    node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
  else
    echo "ERROR: need openssl or node to generate secrets." >&2
    exit 1
  fi
}

if [ -f "${ENV_FILE}" ]; then
  echo "==> ${ENV_FILE} already exists; leaving it untouched."
else
  if [ ! -f "${EXAMPLE_FILE}" ]; then
    echo "ERROR: missing ${EXAMPLE_FILE}" >&2
    exit 1
  fi
  PG_PASS="$(rand_hex)"
  APPS_PASS="$(rand_hex)"
  AUTH_SECRET="$(rand_b64)"
  ENC_KEY="$(rand_hex)"
  RUNNER_TOK="$(rand_hex)"

  umask 077
  sed \
    -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=${PG_PASS}|" \
    -e "s|^DATABASE_URL=.*|DATABASE_URL=postgresql://localforge:${PG_PASS}@postgres-platform:5432/localforge|" \
    -e "s|^APPS_DB_PASSWORD=.*|APPS_DB_PASSWORD=${APPS_PASS}|" \
    -e "s|^APPS_DB_ADMIN_URL=.*|APPS_DB_ADMIN_URL=postgresql://apps_admin:${APPS_PASS}@postgres-apps:5432/postgres|" \
    -e "s|^BETTER_AUTH_SECRET=.*|BETTER_AUTH_SECRET=${AUTH_SECRET}|" \
    -e "s|^APP_ENCRYPTION_KEY=.*|APP_ENCRYPTION_KEY=${ENC_KEY}|" \
    -e "s|^RUNNER_TOKEN=.*|RUNNER_TOKEN=${RUNNER_TOK}|" \
    "${EXAMPLE_FILE}" > "${ENV_FILE}"
  chmod 600 "${ENV_FILE}"
  echo "==> Created ${ENV_FILE} with generated secrets."
fi

echo "==> Next: docker compose --env-file .env -f infra/compose.yaml up --build -d"
