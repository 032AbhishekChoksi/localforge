# LocalForge Security Model

LocalForge treats all generated and imported application code as hostile.

## Implemented Controls

- **Container & sandbox hardening**: Preview sandboxes, build sandboxes, and published app containers run as unprivileged user `10001:10001` with `cap_drop: [ALL]`, `no-new-privileges:true`, `read_only: true` root filesystems, explicit `tmpfs` mounts, `pids_limit: 512`, CPU/RAM limits, and 15-minute idle reaping for previews. Published apps mount `/app` **read-only** from an immutable release volume.
- **No dynamic host image builds**: Generated `Dockerfile`s are included in ZIP exports only and are **never** built on the host Docker daemon. Published apps always run inside the fixed `localforge-app-runtime:latest` image.
- **Network isolation**:
  - `platform`, `apps_db`, and `egress_proxy` are `internal: true`.
  - Only `caddy` publishes a host port (`HTTP_PORT`, default `8080`).
  - Each preview sandbox receives a private `internal: true` `/24` in `10.200.1–254.0/24`; each published app receives a private `internal: true` `/24` in `10.201.1–254.0/24`.
  - Caddy rejects requests from `10.200.0.0/16` and `10.201.0.0/16` targeting `app.localhost`, preview hosts, or cross-app hosts with HTTP `403`.
- **Database isolation**: Each project gets distinct `preview` and `production` databases with separate limited roles (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION`). `PUBLIC` connect privileges on project databases and default `postgres` are revoked. The preview table browser connects as the project's limited `preview` role.
- **Authentication, RBAC & web hardening**:
  - Better Auth public signup is permanently disabled (`disableSignUp: true`). First-user admin bootstrap runs under `pg_advisory_xact_lock(71001)`. Subsequent accounts require single-use invite tokens stored only as SHA-256 hashes.
  - Every project, chat, run, file, DB, env, deployment, GitHub, and export endpoint enforces server-side ownership checks (`404` on cross-user access) and admin checks (`403`).
  - State-changing endpoints require strict `Origin`/`Referer` verification, double-submit CSRF tokens (`lf_csrf` + `x-csrf-token`), and sliding-window rate limiting.
- **Preview & Design Mode messaging**:
  - Preview access exchanges a 5-minute HMAC-SHA256 signed token (`localforge-preview-hmac-v1`) for a host-only `HttpOnly; SameSite=Lax` cookie verified by Caddy `forward_auth`.
  - Design Mode `postMessage` checks exact `event.origin` and `event.source` with zero `"*"` wildcards.
- **Secrets & Git isolation**:
  - Provider API keys, project env vars, project DB passwords, and GitHub tokens are encrypted at rest with AES-256-GCM (`v1:<iv>:<tag>:<ciphertext>`). Values are never returned after saving and are redacted from logs, events, and tool outputs.
  - Git metadata lives in `runner`'s `localforge_git` volume (never mounted inside sandboxes) with hooks disabled. GitHub tokens stay in `worker` only and never enter sandboxes.
  - GitHub pushes strictly target `localforge/<chat-id>` branches and open PRs — never pushing directly to default branches.
  - `zip` exports exclude `.env*` secrets (keeping `.env.example` keys only), `.git`, `node_modules`, and `.next`.
- **Supply-chain controls**: `pnpm-workspace.yaml` enforces `minimumReleaseAge: 10080` (7 days), `minimumReleaseAgeStrict: true`, and `ignoreScripts: true`.
- **Destructive SQL gate**: `analyzeSqlDestructiveness` blocks `DROP`, `TRUNCATE`, `RENAME`, `ALTER COLUMN ... TYPE`, and unfiltered `DELETE FROM` until explicitly approved (`409` / `awaiting_approval`).
- **Internal service auth**: `runner` requires constant-time `RUNNER_TOKEN`; `worker` requires HKDF-derived `localforge-worker-v1` bearer token.

## Residual Risks & Host Requirements

- **gVisor (`runsc`)**: Strongly recommended on Linux hosts. When `runsc` is missing and `ALLOW_UNSAFE_RUNC=false`, `runner` refuses sandbox/build/publish operations with HTTP `503` (`GVISOR_REQUIRED`). Only enable `ALLOW_UNSAFE_RUNC=true` for trusted single-user development environments.
- **Linux Docker socket ownership**: Configure `group_add` matching the host `docker` GID or rootless Docker.
- **External access**: Require TLS termination in front of Caddy and serve previews and published apps from a **different registrable domain** than the builder UI.
- **In-memory rate limiting**: Suitable for single-instance (1–10 users); resets on `web` container restart.
- **Playwright screenshot tool**: Returns honest HTTP `501` until Chromium/Playwright is installed in an isolated runner/browser container.
