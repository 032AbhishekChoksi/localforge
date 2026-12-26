# LocalForge Operations Guide

## 1. Prerequisites

- Docker Engine / Docker Compose v2 (Linux Ubuntu 24.04+ recommended; 4+ CPU, 16 GB RAM, 60 GB disk).
- For concurrent sandboxes and release builds, allocate at least **6–8 GB RAM** to Docker Desktop on Windows/macOS.
- Install **gVisor (`runsc`)** on Linux hosts before running untrusted code.

## 2. First-Time Setup & Startup

```bash
bash scripts/setup.sh
docker build -f infra/sandbox-image/Dockerfile -t localforge-sandbox:latest .
docker build -f infra/app-runtime/Dockerfile -t localforge-app-runtime:latest .
docker compose --env-file .env -f infra/compose.yaml up --build -d
docker compose --env-file .env -f infra/compose.yaml ps
```

Open `http://app.localhost:8080` to create the first admin account (public signup closes automatically afterward). Configure and test your AI provider (`planner`, `coder`, `small`) in **Admin Settings**.

## 3. Linux gVisor (`runsc`) Configuration

1. Install `runsc` following the official gVisor docs and register the `runsc` runtime in `/etc/docker/daemon.json`.
2. Restart Docker and confirm `docker info --format '{{json .Runtimes}}'` lists `"runsc"`.
3. Keep `SANDBOX_RUNTIME=runsc` and `ALLOW_UNSAFE_RUNC=false` in `.env`.

## 4. Backup & Restore

Back up all databases, Git repositories, and per-release DB backups (store `.env` separately in a vault — `APP_ENCRYPTION_KEY` is required to decrypt stored secrets):

```bash
bash scripts/backup.sh ./backups/2026-12-26
```

Restore onto a clean machine (after placing the original `.env` in the repo root):

```bash
bash scripts/restore.sh ./backups/2026-12-26
```

`restore.sh` validates every SHA-256 checksum in `manifest.json` before overwriting any database or volume.

## 5. External Access & TLS

When serving beyond localhost:
- Terminate TLS (e.g., Caddy automatic HTTPS or upstream reverse proxy).
- Configure separate registrable domains for the builder (`APP_URL`), previews (`PREVIEW_DOMAIN`), and published apps (`APPS_DOMAIN`) so browser cookies and origins stay isolated.

## 6. Maintenance & Troubleshooting

- **View logs**: `docker compose --env-file .env -f infra/compose.yaml logs -f worker runner web caddy`
- **Database migrations**: Automatically run by `worker` on startup under `pg_advisory_lock(71000)`.
- **Health endpoint**: `GET http://app.localhost:8080/api/health`
- **`503 GVISOR_REQUIRED`**: Host lacks `runsc` while `ALLOW_UNSAFE_RUNC=false`. Install `runsc` on Linux, or opt in manually only for trusted users.
- **Design Mode `postMessage` ignored**: Open the builder strictly at `APP_URL` (`http://app.localhost:8080`, not `http://localhost:8080`) to satisfy exact-origin checks.
- **Stop stack**: `docker compose --env-file .env -f infra/compose.yaml down` (add `-v` only to wipe all data).
