# Architecture & Implementation Decisions

## 2026-12-25 — Phase 0: Foundation

1. **Docker image pinning**: Pinned exact official tags verified against Docker Hub API on 2026-12-25:
   - `node:26.15.1-bookworm-slim` (Node 26 LTS)
   - `postgres:18.7-alpine` (PostgreSQL 18 stable)
   - `caddy:2.11.9-alpine` (Caddy 2)
   - `verdaccio/verdaccio:6.11.5` (Verdaccio 6 stable)
   - `ubuntu/squid:7.2-26.04_stable` (Canonical Squid on Ubuntu 26.04)

2. **Package manager and supply-chain controls**: Pinned `pnpm@12.30.1` in `packageManager` and Dockerfiles. Enabled `minimumReleaseAge: 10080` (7 days), `minimumReleaseAgeStrict: true`, and `ignoreScripts: true` in `pnpm-workspace.yaml` to match section 13.

3. **TypeScript version**: Pinned `typescript@7.1.2` as specified in section 5. Will verify full compatibility across `next@16.5.3`, `drizzle-orm@0.45.4`, `vitest@5.1.2`, and all workspace packages.

4. **Network isolation in Compose**:
   - `edge`: `caddy` ↔ `web` only (Caddy publishes `${HTTP_PORT:-8080}`).
   - `platform` (`internal: true`): `web`, `worker`, `runner`, `postgres-platform`.
   - `apps_db` (`internal: true`): `runner`, `postgres-apps`.
   - `egress_proxy` (`internal: true`): `verdaccio`, `squid`.
   - `egress_internet`: `squid` only (outbound allow-list).
   - `llm_egress`: `worker` only (for optional cloud AI providers and `host.docker.internal`).
   - Neither `postgres-platform`, `postgres-apps`, `runner`, `worker`, `verdaccio`, nor `squid` publish host ports.

5. **Docker Desktop / gVisor (`runsc`) host check**:
   - Development host runs Windows 11 Home (build 26200) with Docker Desktop 4.103.0 / Engine 29.10.2 (`OSType=linux`), default runtime `runc`. gVisor (`runsc`) is NOT installed.
   - `.env.example` keeps `SANDBOX_RUNTIME=runsc` and `ALLOW_UNSAFE_RUNC=false`. `scripts/setup.sh` and `runner` explicitly detect whether `runsc` is available and emit a clear warning rather than silently downgrading.

6. **Docker Desktop memory allocation**:
   - Host has 15.77 GB RAM, but Docker Desktop VM is currently configured to ~1.92 GiB (`MemBytes=2058280960`).
   - PostgreSQL instances in Phase 0 use conservative `shared_buffers=64MB` and `max_connections=50` so the foundation stack boots inside 2 GiB. Raise Docker Desktop RAM to at least 6–8 GB before Phase 2+ sandbox workloads.

7. **Runner Docker socket permissions**:
   - `runner` is the only container mounting `/var/run/docker.sock` and publishes no host port. All non-health endpoints require `Authorization: Bearer <RUNNER_TOKEN>` (validated with constant-time comparison).
   - On Linux hosts using Docker Engine, socket ownership may require matching the host `docker` GID (`group_add`) or rootless Docker; documented in `docs/SECURITY.md`.

8. **Next.js `16.5.3` over `16.5.2`**:
   - Section 5 calls for Next.js `16.5.2` or newer patched release. `16.5.3` is the latest patched release on npm on 2026-12-25.

9. **PowerShell execution policy on Windows host**:
   - `npm.ps1` is blocked by execution policy; use `npm.cmd` and Git Bash (`scripts/setup.sh`) for local commands. WSL2 has no Linux distro installed.

10. **PostgreSQL 18 volume layout**:
    - Official `postgres:18.7-alpine` images expect a mount at `/var/lib/postgresql` (not `/var/lib/postgresql/data`) to support major-version-specific subdirectories (`pg_upgrade --link`).

11. **Squid rock image healthcheck**:
    - `ubuntu/squid:7.2-26.04_stable` omits `ss`, `netstat`, and `bash`, so the healthcheck reads `/proc/net/tcp` and `/proc/net/tcp6` directly for TCP port `3128` (`0x0C38`) in `LISTEN` (`0A`) state.

## 2026-12-25 — Phase 1: Platform

12. **Mature package pinning for `minimumReleaseAge: 10080`**:
    - On 2026-12-25, the newest patches of `better-auth` (`1.7.32`), `ai` (`7.1.20`), `@ai-sdk/*`, and `lucide-react` (`1.96.0`) were published on 2026-12-23 (< 7 days old). Rather than weakening the 7-day supply-chain policy, pinned the latest mature releases published on or before 2026-12-18: `better-auth@1.7.30`, `@better-auth/drizzle-adapter@1.7.30`, `ai@7.1.14`, `@ai-sdk/anthropic@4.0.125`, `@ai-sdk/google@4.0.145`, `@ai-sdk/openai@4.0.140`, `@ai-sdk/openai-compatible@3.0.109`, and `lucide-react@1.94.0`.

13. **Auth bootstrap and invite-only registration**:
    - Better Auth `emailAndPassword.disableSignUp: true` permanently closes public `/api/auth/sign-up/email`.
    - Registration goes through `POST /api/auth/register` inside a PostgreSQL transaction guarded by `pg_advisory_xact_lock(71001)` so concurrent first-run requests cannot race to create two admins.
    - Invite tokens are generated with 32 random bytes; only SHA-256 `token_hash` is persisted.

14. **CSRF, Origin checks, and rate limiting**:
    - Mutating custom API routes verify `Origin` (or `Referer` origin) against allowed `APP_URL`/localhost origins and validate a double-submit `lf_csrf` cookie + `x-csrf-token` header via timing-safe comparison.
    - Rate limiting uses an in-memory sliding window appropriate for a single-instance deployment (1–10 users).

15. **Provider testing via `worker` and HKDF internal auth**:
    - `web` stays off external egress networks; provider verification (`connection`, `streaming`, and `tool calling` with refusal of non-tool-calling `coder` models) executes inside `worker` at `POST /v1/providers/test`.
    - `web` and `worker` authenticate this internal call with a purpose-bound token derived from `APP_ENCRYPTION_KEY` via HKDF-SHA256 (`localforge-worker-v1`), avoiding extra mandatory `.env` keys.

16. **Automated migrations and `@localforge/db/migrate` subpath**:
    - Idempotent SQL migrations live in `packages/db/drizzle/` and run automatically inside `worker` startup under `pg_advisory_lock(71000)` (also runnable manually via `@localforge/db` `migrate`).
    - Exported `runMigrations` from `@localforge/db/migrate` so Next.js/Turbopack does not trace `fs.readdirSync` inside `web`.

17. **`worker` Dockerfile copy strategy**:
    - `pnpm --filter @localforge/worker --prod deploy /out` hung after adding `ai@7.1.14` dependencies inside the BuildKit step; copied the compiled workspace runtime artifacts directly from the cached build stage instead.

## 2026-12-25 — Phase 2: Sandbox

18. **Named Docker volumes over host bind mounts**:
    - Each project workspace uses a dedicated Docker volume (`lf-ws-<projectId>`) mounted at `/workspace` inside its sandbox. This works identically on Linux, WSL2, macOS, and Docker Desktop with no host folder exposure and zero cross-project sharing.

19. **Dedicated sandbox subnet range (`10.200.0.0/16`)**:
    - `runner` creates an `internal: true` bridge network (`lf-net-<projectId>`) per project with an unused `/24` in `10.200.1–254.0/24` and connects `caddy` to it while running.
    - Caddy explicitly rejects requests with `remote_ip 10.200.0.0/16` targeting `app.localhost` or preview hosts with HTTP `403`, avoiding false positives against Docker Desktop's `172.x` host gateway.

20. **Host-only signed preview cookies via Caddy `forward_auth`**:
    - `POST /api/projects/:id/preview` returns a 5-minute HMAC-SHA256 `exchange` token bound to `{ projectId, userId }`.
    - `/__lf_auth` swaps it for a 1-hour host-only `HttpOnly; SameSite=Lax` cookie (`lf_preview_session`, no `Domain` attribute). Caddy runs `forward_auth` against `/api/preview/verify` and checks the exact first DNS label of `X-Forwarded-Host`.

21. **Strict gVisor enforcement**:
    - `runner` returns HTTP `503` (`GVISOR_REQUIRED`) when `SANDBOX_RUNTIME=runsc`, `runsc` is missing, and `ALLOW_UNSAFE_RUNC=false`. We did not flip `ALLOW_UNSAFE_RUNC=true` in `.env`.
    - Live isolation and hot-reload verification used a temporary container from `localforge-sandbox:latest` with the exact same hardening flags (`10001:10001`, `cap-drop ALL`, `no-new-privileges`, `read-only`, `pids-limit 512`, `internal` `10.200.250.0/24` network).

22. **Pre-warmed starter dependencies in sandbox image**:
    - `infra/sandbox-image/Dockerfile` pre-installs `templates/nextjs-fullstack` dependencies under `minimumReleaseAge: 10080` and `ignoreScripts: true` into `/opt/template` so new sandboxes boot fast and offline. Runtime `.npmrc` points at `http://verdaccio:4873/`.

## 2026-12-25 — Phase 3: Agent

23. **External Git via Docker Archive API (`localforge_git` volume)**:
    - Git metadata lives strictly inside `runner`'s `localforge_git` volume (`/var/lib/localforge/git/<projectId>.git`), never mounted into any sandbox.
    - All `git` calls pass `-c core.hooksPath=/dev/null -c protocol.file.allow=never -c core.autocrlf=false` so hooks cannot run and line endings stay LF across OSes.
    - Restore checks out the target tree and uses `write-tree` + `commit-tree` + `update-ref` to append a **new** commit on `main` without rewriting history.

24. **`tar` ownership flags under `cap_drop: [ALL]`**:
    - `runner` extracts workspace snapshots with `--no-same-owner --no-same-permissions` (since `CAP_CHOWN` is dropped) and uploads files with `--owner=10001 --group=10001` so the unprivileged sandbox user retains write ownership.

25. **One active run per project via `pg-boss` `singletonKey`**:
    - `POST /api/chats/:id/messages` enqueues `agent.run` with `{ singletonKey: chat.projectId }`, queueing subsequent prompts cleanly behind the active run.
    - `GET /api/runs/:id/events` replays sequential `run_events` rows as Server-Sent Events and respects `Last-Event-ID` for resumable streaming.

26. **Deferred Phase 4/7 tools**:
    - `generate_migration` and `apply_migration` land in Phase 4 alongside per-project PostgreSQL databases; `screenshot` lands in Phase 7 alongside Playwright integration.

## 2026-12-26 — Phase 4: Full stack

27. **Per-project PostgreSQL isolation on `postgres-apps`**:
    - Each project gets separate `preview` and `production` databases (`lf_prv_<id>`, `lf_prd_<id>`) owned by separate limited roles (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION`).
    - `REVOKE ALL ON DATABASE ... FROM PUBLIC` and `REVOKE ALL ON DATABASE postgres FROM PUBLIC` (caught during live verification: PostgreSQL grants `CONNECT` on default `postgres` to `PUBLIC` by default, so revoking from the role alone was insufficient) ensure Project A cannot read Project B's database, its own production DB, or default `postgres`.
    - `runner` connects `postgres-apps` directly to each project's private `lf-net-<projectId>` bridge network (alias `postgres-apps`) on sandbox start and disconnects it on stop, keeping sandboxes completely isolated from one another.

28. **Encrypted env vars and secret redaction**:
    - All values in `env_vars` and `project_databases.encrypted_password` use AES-256-GCM. `GET /api/projects/:id/env` returns key names and `hasValue: true` only — values are never returned after saving.
    - Preview env vars and DB credentials are injected into the container environment at runtime (never written into `/workspace` or Git) and redacted from `/logs` and agent tool/event outputs.

29. **Destructive migration approval gate**:
    - `analyzeSqlDestructiveness` flags `DROP TABLE/COLUMN/SCHEMA/DATABASE`, `TRUNCATE`, `RENAME`, `ALTER COLUMN ... TYPE`, and `DELETE FROM` without `WHERE` (ignoring comments).
    - `runner`'s `/db/migrate` returns HTTP `409` (`requiresApproval: true`) and the agent's `apply_migration` tool pauses in `awaiting_approval` until explicitly approved.

30. **Table browser runs as limited project user**:
    - `listDatabaseTables` and `readDatabaseTableRows` connect with the project's own limited `preview` role (not the admin role), validate identifiers with `sqlIdentifierSchema`, and cap page size at 100 rows.

## 2026-12-26 — Phase 5: Editing

31. **Self-hosted Monaco Editor (zero external CDN)**:
    - Pinned `@monaco-editor/react@4.7.0` and `monaco-editor@0.58.0` (both > 7 days old under `minimumReleaseAge: 10080`).
    - `apps/web/scripts/copy-monaco.mjs` copies `monaco-editor/min/vs` to `apps/web/public/monaco/vs` during `dev`/`build` (no `postinstall` script needed since `ignoreScripts: true` remains enabled). Client code configures `loader.config({ paths: { vs: "/monaco/vs" } })` so Monaco loads strictly from LocalForge's own origin and works offline.
    - Updated `apps/web/Dockerfile` to copy `apps/web/public` into the standalone runtime image.

32. **Development-only source-location transform**:
    - Added `templates/nextjs-fullstack/scripts/lf-source-loader.cjs` wired through Next.js 16.5.3 `turbopack.rules` with `condition: { all: ["development", { not: "foreign" }, { path: /^src\// }] }` and `as: "*.tsx"`. It injects `data-lf-source="src/...:line:col"` onto intrinsic HTML JSX opening tags in dev mode only and is completely bypassed in production builds.
    - Mounted `<LocalForgeInspector />` inside `templates/nextjs-fullstack/src/app/layout.tsx` gated behind `process.env.NODE_ENV === "development"`.

33. **Exact-origin `postMessage` & deterministic Design Mode updates**:
    - Preview start passes `NEXT_PUBLIC_LOCALFORGE_ORIGIN` (the exact origin of `APP_URL`). Both `<LocalForgeInspector />` and `ProjectWorkspaceClient` check `event.origin === exactOrigin` and `event.source` before processing any message; zero `"*"` wildcards are used.
    - `packages/shared/src/design-mode.ts` parses JSX opening tags and merges Tailwind classes / static text directly without an AI call. Dynamic template expressions or nested JSX elements produce honest warnings and can be routed to the agent via "Ask AI" with exact source file & line context.

34. **Optimistic concurrency (never silently overwrite edits)**:
    - `runner` computes SHA-256 hashes on `readWorkspaceFile` / `writeWorkspaceFile` and rejects stale writes with HTTP `409` (`FILE_CONFLICT`) when `expectedHash` mismatches. Both Monaco manual saves and the agent's `write_file`/`edit_file` tools track known file hashes so edits never silently clobber each other.

35. **External Git diffs & manual edit commits**:
    - Added `getCommitDiff` in `apps/runner/src/git.ts` (`--no-ext-diff -c core.hooksPath=/dev/null`) powering `GET /api/projects/:id/versions/:versionId/diff` and `ProjectDiffModal`.
    - Manual edit batches (`POST /api/projects/:id/files/commit`) and applied Design Mode edits create Git commits and `versions` rows directly outside the sandbox.

## 2026-12-26 — Phase 6: Release

36. **Fixed runtime image (never build generated Dockerfiles on host)**:
    - Added `infra/app-runtime/Dockerfile` (`localforge-app-runtime:latest`, non-root `10001:10001`, `node server.js`, no build tools).
    - Publishing builds a **verified commit** inside an ephemeral hardened offline build sandbox (`--network none`, `cap_drop: [ALL]`, `no-new-privileges`, `read-only` rootfs, `NODE_ENV=production` so dev-only Design Mode loader/inspector are excluded), extracts `.next/standalone` (+ `.next/static` + `public/`), stores it in an immutable volume `lf-rel-<releaseRef>`, and mounts it **read-only** at `/app` inside the fixed runtime container.

37. **Health-checked traffic swap & last-3-release retention**:
    - Published apps run on dedicated private `internal: true` bridge networks (`lf-app-net-<slug>`) allocated from `10.201.1–254.0/24`. Caddy rejects both `10.200.0.0/16` (sandboxes) and `10.201.0.0/16` (published apps) from hitting the builder or preview hosts (`403`).
    - Candidate containers (`lf-app-<slug>-cand-<nonce>`) are health-checked (`/api/health` fallback `/`) before replacing `lf-app-<slug>` via container stop/remove + rename. Failed health checks leave the previous live release untouched.
    - Release volumes are pruned beyond the 3 newest non-failed deployments. Rollback swaps code only and explicitly warns that the production database is NOT rolled back.

38. **Production DB backups with exact PostgreSQL 18 `pg_dump`**:
    - Before applying production migrations, `runner` runs `pg_dump --clean --if-exists --no-owner --no-privileges` via `docker exec` inside `localforge-postgres-apps-1` so `pg_dump` always matches PostgreSQL 18.7 (avoiding Debian Bookworm's older `postgresql-client` mismatch). Backups are persisted in `localforge_backups` (`/var/lib/localforge/backups/<projectId>/<releaseRef>.sql`), never mounted into sandboxes or apps.

39. **Self-contained ZIP export with `fflate`**:
    - Pinned zero-dependency `fflate@0.8.4` (published 2026-12-07, > 7 days old). `GET /api/projects/:id/export` streams `<slug>.zip` from the project's Git tree (excluding `node_modules`, `.next`, `.git`, and all `.env*` secret files while keeping/generating `.env.example`, `README.md`, `migrations/`, and standalone `Dockerfile`).

## 2026-12-26 — Phase 7: Extras

40. **Original starter templates & design systems**:
    - Added 4 original Next.js App Router templates (`tpl-blank`, `tpl-dashboard-auth`, `tpl-crud-admin`, `tpl-landing-contact`) in `packages/shared/src/templates.ts` and custom template persistence in `templates`.
    - Added 2 built-in design systems (`Slate Precision`, `Warm Editorial`) + custom user-owned records in `design_systems`. Applying a design system writes `DESIGN.md` to the project's external bare Git repo and injects tokens + style rules into the agent loop prompt.

41. **GitHub sync executed in `worker` only (tokens never enter sandboxes)**:
    - Because `web` has no external egress and sandboxes must never hold GitHub tokens, GitHub HTTPS REST calls execute inside `worker` (`apps/worker/src/github.ts`) behind HKDF-derived internal auth.
    - Imports validate repositories via `validateImportedRepo` (rejecting Flutter, Expo, React Native, Electron, Tauri, Capacitor, Ionic, and non-Next.js repos with explicit reasons) and seed into `runner`'s bare Git repo.
    - Pushes use the GitHub Git Data API to create/update `localforge/<chat-id>` and open a Pull Request against `defaultBranch` — never pushing directly to the default branch.

42. **Multimodal image attachments & honest `screenshot` tool status**:
    - Chat messages validate up to 3 PNG/JPEG/WebP base64 data URLs (≤ 2 MB each) and forward them as AI SDK 7 multimodal `image` parts to vision-capable models.
    - `runner` returns HTTP `501 PLAYWRIGHT_NOT_INSTALLED` for `POST /v1/sandboxes/:id/screenshot` until headless Chromium/Playwright is installed inside an isolated runner/browser image — never faking screenshots.

43. **Checksummed backup & restore scripts**:
    - `scripts/backup.sh` dumps `postgres-platform` (`pg_dump`), `postgres-apps` (`pg_dumpall` with all DBs/roles), `localforge_git`, and `localforge_backups` with a SHA-256 `manifest.json` (excluding `.env` with an explicit vault reminder). `scripts/restore.sh` verifies every SHA-256 checksum before restoring.





