# LocalForge

**Self-hosted AI builder for full-stack web applications.** Describe an app in plain language, watch it plan, write code, run inside an isolated sandbox, verify builds, preview live with hot reload, visually edit with Design Mode, version in Git, publish with rollback, or export a standalone Next.js ZIP.

> **100% self-hosted & local-first.** No Vercel or hosted builder services required. Only optional external calls go to your chosen AI provider, package registries, and GitHub.

---

## Features

- **Accounts & Security** — Email/password login via Better Auth, atomic first-user admin bootstrap, invite-only registration, per-user project isolation, strict `Origin`/CSRF guards, rate limiting, and audit logs.
- **Bring Your Own AI Model** — Anthropic, OpenAI, Google, or any OpenAI-compatible endpoint (Ollama, vLLM, LM Studio) with `planner`, `coder`, and `small` model roles, automated connection/streaming/tool-calling verification, token limits, and secret redaction.
- **AI Agent Loop (Outside Sandboxes)** — `queued → planning → awaiting_approval → building → verifying → fixing (max 3) → succeeded | failed | cancelled`. Resumable SSE streaming (`Last-Event-ID`), Plan/Build mode toggle, multimodal image reference attachments, and typed Zod tools.
- **Hardened Sandboxes & Live Preview** — Private per-project `internal: true` bridge networks (`10.200.x.0/24`), non-root `10001:10001`, `cap_drop: [ALL]`, `no-new-privileges`, read-only rootfs, gVisor (`runsc`) enforcement, Caddy `forward_auth` host-only preview cookies, responsive viewports, and live server logs.
- **Code Editor, Diff & Visual Design Mode** — Self-hosted Monaco Editor (zero external CDN), file tree, search, create/rename/delete, SHA-256 optimistic concurrency (`409 FILE_CONFLICT`), external bare Git diffs & non-destructive restore, and a dev-only Turbopack source-location loader with exact-origin `postMessage` Design Mode (direct JSX/Tailwind updates without AI calls).
- **Full-Stack Databases & Secrets** — Isolated per-project `preview` and `production` PostgreSQL 18 databases with separate limited roles, preview table browser, AES-256-GCM encrypted env vars, secret redaction, and destructive-SQL approval gates.
- **Publish, Rollback & Export** — Offline sandbox standalone builds, PostgreSQL 18 `pg_dump` backups before production migrations, fixed immutable runtime container (`localforge-app-runtime:latest`) at `*.apps.localhost`, health-checked traffic swap, last 3 releases with code-only rollback, and secret-free ZIP export (`fflate`).
- **Starter Templates, Design Systems & GitHub Sync** — 4 original Next.js App Router templates, reusable design systems (`DESIGN.md` + agent prompt injection), optional GitHub Next.js-only repo import, and PR-only pushes to `localforge/<chat-id>` (tokens never enter sandboxes).

---

## Architecture

```mermaid
flowchart LR
  Browser["Browser"]
  Caddy["caddy (:8080)"]
  Web["web (Next.js 16.5.3)"]
  Worker["worker (pg-boss + AI Agent + GitHub)"]
  Runner["runner (Docker, Git, DBs, Releases)"]
  PgPlatform["postgres-platform (PG 18.7)"]
  PgApps["postgres-apps (PG 18.7)"]
  Preview["lf-preview-<id> (10.200.x.0/24)"]
  App["lf-app-<slug> (10.201.x.0/24)"]

  Browser --> Caddy
  Caddy -->|"app.localhost"| Web
  Caddy -->|"*.preview.localhost"| Preview
  Caddy -->|"*.apps.localhost"| App
  Web <--> PgPlatform
  Worker <--> PgPlatform
  Web -->|"HKDF Bearer"| Worker
  Web -->|"RUNNER_TOKEN"| Runner
  Worker -->|"RUNNER_TOKEN"| Runner
  Runner --> Preview
  Runner --> App
  Runner <--> PgApps
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for full network boundaries, runtime flows, and data model details.

---

## Quickstart

**Prerequisites:** Docker Engine / Docker Compose v2 (4+ CPU, 16 GB RAM, 60 GB disk recommended; allocate 6–8 GB RAM to Docker Desktop on Windows/macOS). For untrusted multi-user hosting on Linux, install [gVisor (`runsc`)](docs/OPERATIONS.md#3-linux-gvisor-runsc-configuration).

```bash
bash scripts/setup.sh
docker build -f infra/sandbox-image/Dockerfile -t localforge-sandbox:latest .
docker build -f infra/app-runtime/Dockerfile -t localforge-app-runtime:latest .
docker compose --env-file .env -f infra/compose.yaml up --build -d
docker compose --env-file .env -f infra/compose.yaml ps
```

1. Open `http://app.localhost:8080`
2. Create the first account — it automatically becomes **admin** and closes public signup.
3. Configure and test your AI provider in **Admin Settings**.
4. Create a project from a starter template and start building.

---

## Development & Tests

```bash
pnpm install
pnpm run build
pnpm run typecheck
pnpm run test
```

Playwright E2E tests live in [tests/e2e](tests/e2e/README.md).

---

## Backup & Restore

```bash
bash scripts/backup.sh ./backups/my-backup
bash scripts/restore.sh ./backups/my-backup
```

`restore.sh` verifies every SHA-256 checksum in `manifest.json` before touching databases or volumes. Always store `.env` (`APP_ENCRYPTION_KEY`) separately in a secure vault.

---

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — System design, services, networks, and data model
- [docs/SECURITY.md](docs/SECURITY.md) — Sandbox hardening, isolation guarantees, secret handling, and residual risks
- [docs/OPERATIONS.md](docs/OPERATIONS.md) — Setup, Linux gVisor, TLS domains, backup/restore, and troubleshooting
- [DECISIONS.md](DECISIONS.md) — Architectural and supply-chain decision log

---

## License

MIT — see [LICENSE](LICENSE).
