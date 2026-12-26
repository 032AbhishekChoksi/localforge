# LocalForge Architecture

LocalForge is a self-hosted AI builder for **full-stack web applications only** (Next.js App Router, strict TypeScript, Tailwind CSS 4, Drizzle ORM, PostgreSQL 18, Better Auth, Zod).

## System Overview

```mermaid
flowchart LR
  Browser["Browser"]
  Caddy["caddy (edge:8080)"]
  Web["web (Next.js 16.5.3)"]
  Worker["worker (pg-boss + AI agent + GitHub)"]
  Runner["runner (Docker socket, Git, DBs, releases)"]
  PgPlatform["postgres-platform (PG 18.7)"]
  PgApps["postgres-apps (PG 18.7)"]
  Preview["lf-preview-<projectId> (10.200.x.0/24)"]
  App["lf-app-<slug> (10.201.x.0/24)"]
  Verdaccio["verdaccio (package cache)"]
  Squid["squid (allow-list proxy)"]

  Browser --> Caddy
  Caddy -->|"app.localhost"| Web
  Caddy -->|"*.preview.localhost (forward_auth)"| Preview
  Caddy -->|"*.apps.localhost"| App
  Web <--> PgPlatform
  Worker <--> PgPlatform
  Web -->|"HKDF Bearer token"| Worker
  Web -->|"RUNNER_TOKEN"| Runner
  Worker -->|"RUNNER_TOKEN"| Runner
  Runner --> Preview
  Runner --> App
  Runner <--> PgApps
  Preview -.->|"isolated per-project net"| PgApps
  App -.->|"isolated per-app net"| PgApps
  Verdaccio --> Squid
```

## Services & Network Boundaries

| Service | Networks | Responsibility |
| --- | --- | --- |
| `caddy` | `edge` (+ dynamic per-project/app nets) | Routes `app.localhost`, `*.preview.localhost` (`forward_auth`), and `*.apps.localhost`. Rejects `10.200.0.0/16` and `10.201.0.0/16` accessing builder or cross-tenant hosts with HTTP `403`. Only host-published port (`HTTP_PORT`, default `8080`). |
| `web` | `edge`, `platform` | Next.js 16.5.3 App Router UI & REST API, Better Auth sessions, CSRF/Origin checks, SSE streaming (`Last-Event-ID`), self-hosted Monaco Editor (`/monaco/vs`), ZIP export (`fflate`). No external internet egress. |
| `worker` | `platform`, `llm_egress` | Runs automated SQL migrations under `pg_advisory_lock(71000)`, consumes `pg-boss` v12 jobs (`agent.run`, `singletonKey: projectId`), executes the AI agent loop outside sandboxes, tests AI providers (`POST /v1/providers/test`), and performs GitHub REST import/branch-PR push (keeps GitHub tokens out of sandboxes). |
| `runner` | `platform`, `apps_db` | Sole service mounting `/var/run/docker.sock`. Publishes no host port. Manages sandboxes, workspace tools, SHA-256 optimistic concurrency, external bare Git repos (`localforge_git`), per-project PostgreSQL provisioning & table browsing, PG 18 `pg_dump` backups (`localforge_backups`), offline standalone release builds, and immutable runtime swaps. |
| `postgres-platform` | `platform` | Platform state (`user`, `session`, `account`, `verification`, `invites`, `projects`, `providers`, `audit_log`, `chats`, `messages`, `runs`, `run_events`, `versions`, `env_vars`, `project_databases`, `deployments`, `templates`, `design_systems`, `github_connections`). |
| `postgres-apps` | `apps_db` | Separate PostgreSQL 18.7 server hosting isolated `preview` and `production` databases for generated apps. |
| `verdaccio` / `squid` | `egress_proxy`, `egress_internet` | Local package cache and deny-by-default outbound HTTP allow-list proxy blocking RFC1918, loopback, link-local, and cloud metadata ranges. |

## Core Runtime Flows

1. **Agent loop (`packages/agent/src/loop.ts`)**: `queued → planning → awaiting_approval → building → verifying → fixing (max 3) → succeeded | failed | cancelled`. Runs outside the sandbox and invokes typed Zod tools via `runner`. Tracks file SHA-256 hashes so external user edits trigger conflict notices instead of silent overwrites. Supports design systems (`DESIGN.md` + prompt injection) and multimodal image attachments.
2. **Design mode**: A dev-only Turbopack loader (`templates/nextjs-fullstack/scripts/lf-source-loader.cjs`) injects `data-lf-source="file:line:col"` only when `NODE_ENV === "development"`. `<LocalForgeInspector />` communicates with the builder strictly via exact-origin `postMessage`. Simple edits update JSX/Tailwind directly without an AI call (`packages/shared/src/design-mode.ts`).
3. **Publish & rollback**: Verified commits are built inside an offline hardened build container (`--network none`, `NODE_ENV=production`), backed up via PG 18 `pg_dump` before production migrations, stored in an immutable release volume (`lf-rel-<releaseRef>`), mounted **read-only** into the fixed `localforge-app-runtime:latest` container, health-checked, and swapped into `lf-app-<slug>`. Last 3 non-failed releases are retained for code-only rollback.
4. **Git versioning**: Bare repositories live strictly in `runner`'s `localforge_git` volume with Git hooks disabled (`-c core.hooksPath=/dev/null`). Restore always creates a **new** commit and never rewrites history.
