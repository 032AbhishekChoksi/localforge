import http from "node:http";
import { z } from "zod";
import {
  addDependencyInputSchema,
  deleteFileInputSchema,
  dnsLabelSchema,
  editFileInputSchema,
  environmentSchema,
  gitCommitRequestSchema,
  gitRestoreRequestSchema,
  readFileInputSchema,
  renameFileInputSchema,
  runCommandInputSchema,
  runnerRuntimeSchema,
  sandboxLogsSchema,
  sandboxStatusSchema,
  saveFileWithHashInputSchema,
  searchCodeInputSchema,
  serviceHealthSchema,
  sqlIdentifierSchema,
} from "@localforge/shared";
import {
  applyProjectMigration,
  listDatabaseTables,
  provisionProjectDatabase,
  readDatabaseTableRows,
} from "./app-db.js";
import { verifyBearerToken } from "./auth.js";
import { inspectDockerRuntime } from "./docker.js";
import { seedRepoFromFiles } from "./git.js";
import {
  collectProjectExportFiles,
  getPublishedAppStatus,
  listProjectBackups,
  publishProjectRelease,
  rollbackProjectRelease,
  type ReleaseManagerConfig,
} from "./release.js";
import { SandboxManager, SandboxRuntimeBlockedError } from "./sandbox.js";
import {
  commitSandboxWorkspace,
  deleteWorkspaceFile,
  editWorkspaceFile,
  FileConflictError,
  getCommitDiff,
  listCommits,
  listWorkspaceFiles,
  readWorkspaceFile,
  renameWorkspaceFile,
  restoreSandboxWorkspace,
  runSandboxCommand,
  searchWorkspaceCode,
  writeWorkspaceFile,
} from "./workspace.js";

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4100),
  HOST: z.string().default("0.0.0.0"),
  RUNNER_TOKEN: z.string().min(16, "RUNNER_TOKEN must be at least 16 characters"),
  DOCKER_SOCKET_PATH: z.string().default("/var/run/docker.sock"),
  SANDBOX_RUNTIME: z.string().default("runsc"),
  SANDBOX_IMAGE: z.string().default("localforge-sandbox:latest"),
  APP_RUNTIME_IMAGE: z.string().default("localforge-app-runtime:latest"),
  CADDY_CONTAINER_NAME: z.string().default("localforge-caddy-1"),
  POSTGRES_APPS_CONTAINER_NAME: z.string().default("localforge-postgres-apps-1"),
  APPS_DB_ADMIN_URL: z.string().optional(),
  SANDBOX_MEMORY_MB: z.coerce.number().int().min(512).max(16384).default(2048),
  SANDBOX_CPUS: z.coerce.number().positive().max(16).default(2),
  SANDBOX_PIDS_LIMIT: z.coerce.number().int().min(64).max(4096).default(512),
  SANDBOX_IDLE_MINUTES: z.coerce.number().int().min(1).max(240).default(15),
  GIT_BASE_DIR: z.string().default("/var/lib/localforge/git"),
  BACKUPS_DIR: z.string().default("/var/lib/localforge/backups"),
  ALLOW_UNSAFE_RUNC: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});

const env = envSchema.parse(process.env);
const sandboxManager = new SandboxManager({
  socketPath: env.DOCKER_SOCKET_PATH,
  sandboxImage: env.SANDBOX_IMAGE,
  configuredRuntime: env.SANDBOX_RUNTIME,
  unsafeRuncAllowed: env.ALLOW_UNSAFE_RUNC,
  caddyContainerName: env.CADDY_CONTAINER_NAME,
  postgresAppsContainerName: env.POSTGRES_APPS_CONTAINER_NAME,
  memoryMb: env.SANDBOX_MEMORY_MB,
  cpus: env.SANDBOX_CPUS,
  pidsLimit: env.SANDBOX_PIDS_LIMIT,
  idleMinutes: env.SANDBOX_IDLE_MINUTES,
});
sandboxManager.startIdleReaper();

const releaseConfig: ReleaseManagerConfig = {
  socketPath: env.DOCKER_SOCKET_PATH,
  sandboxImage: env.SANDBOX_IMAGE,
  appRuntimeImage: env.APP_RUNTIME_IMAGE,
  configuredRuntime: env.SANDBOX_RUNTIME,
  unsafeRuncAllowed: env.ALLOW_UNSAFE_RUNC,
  caddyContainerName: env.CADDY_CONTAINER_NAME,
  postgresAppsContainerName: env.POSTGRES_APPS_CONTAINER_NAME,
  appsDbAdminUrl: env.APPS_DB_ADMIN_URL,
  gitBaseDir: env.GIT_BASE_DIR,
  backupsDir: env.BACKUPS_DIR,
  memoryMb: env.SANDBOX_MEMORY_MB,
  cpus: env.SANDBOX_CPUS,
  pidsLimit: env.SANDBOX_PIDS_LIMIT,
};

function sendJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
}

const sandboxRouteRegex =
  /^\/v1\/sandboxes\/([^/]+)\/(start|stop|status|logs|touch|files|file|file\/rename|search|command|dependency|git\/commit|git\/restore|git\/log|git\/diff|git\/export|git\/seed|screenshot|browser-errors|db\/provision|db\/tables|db\/table-rows|db\/migrate|release\/publish|release\/rollback|release\/status|release\/backups)$/;

const browserErrors = new Map<string, string[]>();

async function readJsonBody(req: http.IncomingMessage, maxBytes = 1024 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > maxBytes) throw new Error("Request body too large");
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text.trim() ? JSON.parse(text) : {};
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);

  if (req.method === "GET" && url.pathname === "/health") {
    const runtime = await inspectDockerRuntime({
      socketPath: env.DOCKER_SOCKET_PATH,
      configuredRuntime: env.SANDBOX_RUNTIME,
      unsafeRuncAllowed: env.ALLOW_UNSAFE_RUNC,
    });
    const status = runtime.dockerAvailable
      ? runtime.gvisorAvailable || runtime.unsafeRuncAllowed
        ? "ok"
        : "degraded"
      : "error";

    const payload = serviceHealthSchema.parse({
      service: "runner",
      status,
      timestamp: new Date().toISOString(),
      details: {
        dockerAvailable: runtime.dockerAvailable,
        gvisorAvailable: runtime.gvisorAvailable,
        configuredRuntime: runtime.configuredRuntime,
        warning: runtime.warning,
      },
    });
    sendJson(res, status === "error" ? 503 : 200, payload);
    return;
  }

  if (!verifyBearerToken(req.headers.authorization, env.RUNNER_TOKEN)) {
    sendJson(res, 401, { error: "Unauthorized" });
    return;
  }

  if (req.method === "GET" && url.pathname === "/v1/runtime") {
    const runtime = await inspectDockerRuntime({
      socketPath: env.DOCKER_SOCKET_PATH,
      configuredRuntime: env.SANDBOX_RUNTIME,
      unsafeRuncAllowed: env.ALLOW_UNSAFE_RUNC,
    });
    sendJson(res, 200, runnerRuntimeSchema.parse(runtime));
    return;
  }

  const match = sandboxRouteRegex.exec(url.pathname);
  if (match) {
    const rawId = match[1] ?? "";
    const action = match[2];
    const parsedId = dnsLabelSchema.safeParse(rawId);
    if (!parsedId.success) {
      sendJson(res, 400, { error: "Invalid project ID" });
      return;
    }
    const projectId = parsedId.data;

    try {
      if (action === "start" && req.method === "POST") {
        const body = (await readJsonBody(req)) as { env?: Record<string, string>; attachAppsDb?: boolean };
        const status = await sandboxManager.startSandbox(projectId, {
          env: body.env,
          attachAppsDb: body.attachAppsDb === true,
        });
        sendJson(res, 200, sandboxStatusSchema.parse(status));
        return;
      }
      if (action === "stop" && req.method === "POST") {
        const status = await sandboxManager.stopSandbox(projectId);
        sendJson(res, 200, sandboxStatusSchema.parse(status));
        return;
      }
      if (action === "status" && req.method === "GET") {
        const status = await sandboxManager.getStatus(projectId);
        sendJson(res, 200, sandboxStatusSchema.parse(status));
        return;
      }
      if (action === "logs" && req.method === "GET") {
        const tailParam = Number(url.searchParams.get("tail") ?? "200");
        const logs = await sandboxManager.getLogs(projectId, Number.isFinite(tailParam) ? tailParam : 200);
        sendJson(res, 200, sandboxLogsSchema.parse(logs));
        return;
      }
      if (action === "touch" && req.method === "POST") {
        sandboxManager.touch(projectId);
        sendJson(res, 200, { ok: true });
        return;
      }
      if (action === "files" && req.method === "GET") {
        sandboxManager.touch(projectId);
        const files = await listWorkspaceFiles(env.DOCKER_SOCKET_PATH, projectId);
        sendJson(res, 200, { files });
        return;
      }
      if (action === "file" && req.method === "GET") {
        const parsed = readFileInputSchema.safeParse({ path: url.searchParams.get("path") ?? "" });
        if (!parsed.success) { sendJson(res, 400, { error: "Invalid path" }); return; }
        sandboxManager.touch(projectId);
        const file = await readWorkspaceFile(env.DOCKER_SOCKET_PATH, projectId, parsed.data.path);
        sendJson(res, 200, file);
        return;
      }
      if (action === "file" && req.method === "PUT") {
        const parsed = saveFileWithHashInputSchema.safeParse(await readJsonBody(req));
        if (!parsed.success) { sendJson(res, 400, { error: "Invalid file payload", issues: parsed.error.issues }); return; }
        sandboxManager.touch(projectId);
        const result = await writeWorkspaceFile(
          env.DOCKER_SOCKET_PATH,
          projectId,
          parsed.data.path,
          parsed.data.content,
          parsed.data.expectedHash,
        );
        sendJson(res, 200, result);
        return;
      }
      if (action === "file/rename" && req.method === "POST") {
        const parsed = renameFileInputSchema.safeParse(await readJsonBody(req));
        if (!parsed.success) { sendJson(res, 400, { error: "Invalid rename payload", issues: parsed.error.issues }); return; }
        sandboxManager.touch(projectId);
        const result = await renameWorkspaceFile(
          env.DOCKER_SOCKET_PATH,
          projectId,
          parsed.data.from,
          parsed.data.to,
        );
        sendJson(res, 200, result);
        return;
      }
      if (action === "file" && req.method === "PATCH") {
        const body = (await readJsonBody(req)) as { expectedHash?: string };
        const parsed = editFileInputSchema.safeParse(body);
        if (!parsed.success) { sendJson(res, 400, { error: "Invalid edit payload", issues: parsed.error.issues }); return; }
        sandboxManager.touch(projectId);
        const expectedHash =
          typeof body.expectedHash === "string" && /^[0-9a-f]{64}$/.test(body.expectedHash)
            ? body.expectedHash
            : undefined;
        const result = await editWorkspaceFile(
          env.DOCKER_SOCKET_PATH,
          projectId,
          parsed.data.path,
          parsed.data.target,
          parsed.data.replacement,
          expectedHash,
        );
        sendJson(res, 200, result);
        return;
      }
      if (action === "file" && req.method === "DELETE") {
        const parsed = deleteFileInputSchema.safeParse({ path: url.searchParams.get("path") ?? "" });
        if (!parsed.success) { sendJson(res, 400, { error: "Invalid path" }); return; }
        sandboxManager.touch(projectId);
        const result = await deleteWorkspaceFile(env.DOCKER_SOCKET_PATH, projectId, parsed.data.path);
        sendJson(res, 200, result);
        return;
      }
      if (action === "search" && req.method === "POST") {
        const parsed = searchCodeInputSchema.safeParse(await readJsonBody(req));
        if (!parsed.success) { sendJson(res, 400, { error: "Invalid search payload" }); return; }
        sandboxManager.touch(projectId);
        const hits = await searchWorkspaceCode(env.DOCKER_SOCKET_PATH, projectId, parsed.data.query, parsed.data.maxResults);
        sendJson(res, 200, { hits });
        return;
      }
      if (action === "command" && req.method === "POST") {
        const parsed = runCommandInputSchema.safeParse(await readJsonBody(req));
        if (!parsed.success) { sendJson(res, 400, { error: "Invalid command payload", issues: parsed.error.issues }); return; }
        sandboxManager.touch(projectId);
        const result = await runSandboxCommand(
          env.DOCKER_SOCKET_PATH,
          projectId,
          parsed.data.program,
          parsed.data.args,
          parsed.data.timeoutMs,
        );
        sendJson(res, 200, result);
        return;
      }
      if (action === "dependency" && req.method === "POST") {
        const parsed = addDependencyInputSchema.safeParse(await readJsonBody(req));
        if (!parsed.success) { sendJson(res, 400, { error: "Invalid dependency payload", issues: parsed.error.issues }); return; }
        sandboxManager.touch(projectId);
        const args = ["add", ...(parsed.data.dev ? ["-D"] : []), `${parsed.data.name}@${parsed.data.version}`];
        const result = await runSandboxCommand(env.DOCKER_SOCKET_PATH, projectId, "pnpm", args, 180_000);
        sendJson(res, 200, result);
        return;
      }
      if (action === "git/commit" && req.method === "POST") {
        const parsed = gitCommitRequestSchema.safeParse(await readJsonBody(req));
        if (!parsed.success) { sendJson(res, 400, { error: "Invalid commit payload" }); return; }
        const result = await commitSandboxWorkspace(
          env.DOCKER_SOCKET_PATH,
          env.GIT_BASE_DIR,
          projectId,
          parsed.data.message,
        );
        sendJson(res, 200, result);
        return;
      }
      if (action === "git/restore" && req.method === "POST") {
        const parsed = gitRestoreRequestSchema.safeParse(await readJsonBody(req));
        if (!parsed.success) { sendJson(res, 400, { error: "Invalid restore payload" }); return; }
        const result = await restoreSandboxWorkspace(
          env.DOCKER_SOCKET_PATH,
          env.GIT_BASE_DIR,
          projectId,
          parsed.data.commitSha,
          parsed.data.message,
        );
        sendJson(res, 200, result);
        return;
      }
      if (action === "git/log" && req.method === "GET") {
        const commits = await listCommits(env.GIT_BASE_DIR, projectId);
        sendJson(res, 200, { commits });
        return;
      }
      if (action === "git/diff" && req.method === "GET") {
        const commitSha = url.searchParams.get("commitSha") ?? "";
        const baseSha = url.searchParams.get("baseSha") ?? undefined;
        if (!/^[0-9a-f]{7,40}$/.test(commitSha)) {
          sendJson(res, 400, { error: "Invalid commitSha" });
          return;
        }
        const diff = await getCommitDiff(env.GIT_BASE_DIR, projectId, commitSha, baseSha);
        sendJson(res, 200, diff);
        return;
      }
      if (action === "git/export" && req.method === "GET") {
        const commitSha = url.searchParams.get("commitSha") ?? undefined;
        const exported = await collectProjectExportFiles(releaseConfig, projectId, commitSha);
        sendJson(res, 200, exported);
        return;
      }
      if (action === "git/seed" && req.method === "POST") {
        const parsed = z
          .object({
            files: z.record(z.string(), z.string()),
            message: z.string().trim().min(1).max(200),
            preserveExisting: z.boolean().default(true),
          })
          .safeParse(await readJsonBody(req, 8 * 1024 * 1024));
        if (!parsed.success) {
          sendJson(res, 400, { error: "Invalid seed payload" });
          return;
        }
        const result = await seedRepoFromFiles(
          env.GIT_BASE_DIR,
          projectId,
          parsed.data.files,
          parsed.data.message,
          { preserveExisting: parsed.data.preserveExisting },
        );
        sendJson(res, 200, result);
        return;
      }
      if (action === "screenshot" && req.method === "POST") {
        sendJson(res, 501, {
          error:
            "Headless Chromium / Playwright is not installed in the runner container yet. Open the preview tab to inspect visually.",
          code: "PLAYWRIGHT_NOT_INSTALLED",
        });
        return;
      }
      if (action === "release/publish" && req.method === "POST") {
        const parsed = z
          .object({
            slug: dnsLabelSchema,
            commitSha: z.string().regex(/^[0-9a-f]{7,40}$/),
            releaseRef: dnsLabelSchema,
            env: z.record(z.string(), z.string()).default({}),
            prodDbUrl: z.string().min(1).optional(),
            approvedDestructive: z.boolean().default(false),
            retainReleaseRefs: z.array(dnsLabelSchema).max(10).default([]),
          })
          .safeParse(await readJsonBody(req));
        if (!parsed.success) {
          sendJson(res, 400, { error: "Invalid publish payload", issues: parsed.error.issues });
          return;
        }
        const result = await publishProjectRelease(releaseConfig, {
          projectId,
          ...parsed.data,
        });
        if (result.requiresApproval) {
          sendJson(res, 409, result);
          return;
        }
        sendJson(res, 201, result);
        return;
      }
      if (action === "release/rollback" && req.method === "POST") {
        const parsed = z
          .object({
            slug: dnsLabelSchema,
            releaseRef: dnsLabelSchema,
            env: z.record(z.string(), z.string()).default({}),
            attachAppsDb: z.boolean().default(false),
          })
          .safeParse(await readJsonBody(req));
        if (!parsed.success) {
          sendJson(res, 400, { error: "Invalid rollback payload", issues: parsed.error.issues });
          return;
        }
        const result = await rollbackProjectRelease(releaseConfig, {
          projectId,
          ...parsed.data,
        });
        sendJson(res, 200, result);
        return;
      }
      if (action === "release/status" && req.method === "GET") {
        const rawSlug = url.searchParams.get("slug") ?? "";
        const parsedSlug = dnsLabelSchema.safeParse(rawSlug);
        if (!parsedSlug.success) {
          sendJson(res, 400, { error: "Invalid slug" });
          return;
        }
        const status = await getPublishedAppStatus(env.DOCKER_SOCKET_PATH, parsedSlug.data);
        sendJson(res, 200, status);
        return;
      }
      if (action === "release/backups" && req.method === "GET") {
        const backups = await listProjectBackups(env.BACKUPS_DIR, projectId);
        sendJson(res, 200, { backups });
        return;
      }
      if (action === "browser-errors" && req.method === "GET") {
        sendJson(res, 200, { errors: browserErrors.get(projectId) ?? [] });
        return;
      }
      if (action === "browser-errors" && req.method === "POST") {
        const body = (await readJsonBody(req)) as { message?: string };
        const msg = typeof body.message === "string" ? body.message.slice(0, 1000) : "";
        if (msg) {
          const list = browserErrors.get(projectId) ?? [];
          list.push(msg);
          if (list.length > 50) list.shift();
          browserErrors.set(projectId, list);
        }
        sendJson(res, 200, { ok: true });
        return;
      }
      if (action === "db/provision" && req.method === "POST") {
        if (!env.APPS_DB_ADMIN_URL) {
          sendJson(res, 503, { error: "APPS_DB_ADMIN_URL is not configured on runner" });
          return;
        }
        const body = z.object({ environment: environmentSchema }).safeParse(await readJsonBody(req));
        if (!body.success) { sendJson(res, 400, { error: "Invalid environment" }); return; }
        const dbInfo = await provisionProjectDatabase({
          adminUrl: env.APPS_DB_ADMIN_URL,
          projectId,
          environment: body.data.environment,
        });
        sendJson(res, 201, dbInfo);
        return;
      }
      if (action === "db/tables" && req.method === "POST") {
        const body = z.object({ connectionUrl: z.string().min(1) }).safeParse(await readJsonBody(req));
        if (!body.success) { sendJson(res, 400, { error: "Missing connectionUrl" }); return; }
        const tables = await listDatabaseTables(body.data.connectionUrl);
        sendJson(res, 200, { tables });
        return;
      }
      if (action === "db/table-rows" && req.method === "POST") {
        const body = z.object({
          connectionUrl: z.string().min(1),
          table: sqlIdentifierSchema,
          limit: z.number().int().min(1).max(100).default(50),
          offset: z.number().int().min(0).default(0),
        }).safeParse(await readJsonBody(req));
        if (!body.success) { sendJson(res, 400, { error: "Invalid table query" }); return; }
        const data = await readDatabaseTableRows(
          body.data.connectionUrl,
          body.data.table,
          body.data.limit,
          body.data.offset,
        );
        sendJson(res, 200, data);
        return;
      }
      if (action === "db/migrate" && req.method === "POST") {
        const body = z.object({
          connectionUrl: z.string().min(1),
          name: z.string().min(1).max(128),
          sql: z.string().min(1).max(200_000),
          approvedDestructive: z.boolean().default(false),
        }).safeParse(await readJsonBody(req));
        if (!body.success) { sendJson(res, 400, { error: "Invalid migration payload" }); return; }
        const result = await applyProjectMigration(body.data);
        if (result.requiresApproval) {
          sendJson(res, 409, result);
          return;
        }
        sendJson(res, 200, result);
        return;
      }
    } catch (err) {
      if (err instanceof SandboxRuntimeBlockedError) {
        sendJson(res, 503, { error: err.message, code: "GVISOR_REQUIRED" });
        return;
      }
      if (err instanceof FileConflictError) {
        sendJson(res, 409, {
          error: err.message,
          code: "FILE_CONFLICT",
          path: err.path,
          currentHash: err.currentHash,
        });
        return;
      }
      const message = err instanceof Error ? err.message : "Sandbox operation failed";
      console.error(`[runner] sandbox ${projectId}/${action} failed:`, message);
      sendJson(res, 500, { error: message });
      return;
    }
  }

  sendJson(res, 404, { error: "Not found" });
});

server.listen(env.PORT, env.HOST, () => {
  console.log(`[runner] listening on ${env.HOST}:${env.PORT}`);
});

function shutdown(signal: string): void {
  console.log(`[runner] received ${signal}, shutting down`);
  sandboxManager.stopIdleReaper();
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5_000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
