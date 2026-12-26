import http from "node:http";
import { PgBoss } from "pg-boss";
import { z } from "zod";
import { testProviderConfiguration } from "@localforge/agent";
import { createPlatformDb, createPlatformPool, pingDatabase } from "@localforge/db";
import { runMigrations } from "@localforge/db/migrate";
import { providerTestRequestSchema, serviceHealthSchema } from "@localforge/shared";
import { deriveInternalToken, timingSafeEqualStrings } from "@localforge/shared/crypto";
import { executeAgentRun, type AgentJobPayload } from "./agent-worker.js";
import { importGithubRepository, pushGithubBranchAndOpenPr } from "./github.js";

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4200),
  HOST: z.string().default("0.0.0.0"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  APP_ENCRYPTION_KEY: z.string().min(32, "APP_ENCRYPTION_KEY is required"),
  RUNNER_URL: z.string().url().default("http://runner:4100"),
  RUNNER_TOKEN: z.string().min(16, "RUNNER_TOKEN is required"),
});

const env = envSchema.parse(process.env);
const internalToken = deriveInternalToken(env.APP_ENCRYPTION_KEY, "localforge-worker-v1");
const pool = createPlatformPool(env.DATABASE_URL);
const db = createPlatformDb(pool);
const boss = new PgBoss(env.DATABASE_URL);

let queueReady = false;
let lastQueueError: string | null = null;

boss.on("error", (err) => {
  lastQueueError = err instanceof Error ? err.message : String(err);
  console.error("[worker] pg-boss error:", lastQueueError);
});

async function startQueueWithRetry(): Promise<void> {
  const maxAttempts = 10;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const applied = await runMigrations(pool);
      if (applied.length > 0) {
        console.log(`[worker] applied migrations: ${applied.join(", ")}`);
      }
      await boss.start();
      await boss.createQueue("system.heartbeat");
      await boss.createQueue("agent.run");
      await boss.work<AgentJobPayload>("agent.run", async (jobs) => {
        for (const job of jobs) {
          if (!job.data?.runId) continue;
          try {
            await executeAgentRun({
              db,
              runId: job.data.runId,
              runnerUrl: env.RUNNER_URL,
              runnerToken: env.RUNNER_TOKEN,
              encryptionKey: env.APP_ENCRYPTION_KEY,
            });
          } catch (err) {
            console.error("[worker] agent.run failed:", err instanceof Error ? err.message : err);
          }
        }
      });
      queueReady = true;
      lastQueueError = null;
      console.log("[worker] pg-boss started; system.heartbeat and agent.run queues ready");
      return;
    } catch (err) {
      lastQueueError = err instanceof Error ? err.message : String(err);
      console.warn(`[worker] queue start attempt ${attempt}/${maxAttempts} failed: ${lastQueueError}`);
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
  }
}

function isAuthorized(req: http.IncomingMessage): boolean {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith("Bearer ")) {
    return false;
  }
  return timingSafeEqualStrings(auth.slice("Bearer ".length), internalToken);
}

function readJsonBody(req: http.IncomingMessage, maxBytes = 64 * 1024): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        req.destroy(new Error("Request body too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    const db = await pingDatabase(pool);
    const status = db.ok && queueReady ? "ok" : db.ok ? "degraded" : "error";
    const payload = serviceHealthSchema.parse({
      service: "worker",
      status,
      timestamp: new Date().toISOString(),
      details: {
        database: db.ok ? "ok" : "error",
        dbLatencyMs: db.latencyMs,
        queue: queueReady ? "ready" : "starting",
        ...(lastQueueError ? { queueError: lastQueueError } : {}),
      },
    });
    sendJson(res, status === "error" ? 503 : 200, payload);
    return;
  }

  if (req.method === "POST" && req.url === "/v1/providers/test") {
    if (!isAuthorized(req)) {
      sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    try {
      const raw = await readJsonBody(req);
      const parsed = providerTestRequestSchema.safeParse(raw);
      if (!parsed.success) {
        sendJson(res, 400, { error: "Invalid request", issues: parsed.error.issues });
        return;
      }
      const result = await testProviderConfiguration(parsed.data);
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : "Provider test failed",
      });
    }
    return;
  }

  if (req.method === "POST" && req.url === "/v1/github/import") {
    if (!isAuthorized(req)) {
      sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    try {
      const parsed = z
        .object({
          repoOwner: z.string().min(1).max(100),
          repoName: z.string().min(1).max(100),
          defaultBranch: z.string().min(1).max(100).optional(),
          token: z.string().optional(),
        })
        .safeParse(await readJsonBody(req));
      if (!parsed.success) {
        sendJson(res, 400, { error: "Invalid GitHub import payload" });
        return;
      }
      const result = await importGithubRepository(parsed.data);
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 502, {
        error: err instanceof Error ? err.message : "GitHub import failed",
      });
    }
    return;
  }

  if (req.method === "POST" && req.url === "/v1/github/push") {
    if (!isAuthorized(req)) {
      sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    try {
      const parsed = z
        .object({
          repoOwner: z.string().min(1).max(100),
          repoName: z.string().min(1).max(100),
          defaultBranch: z.string().min(1).max(100),
          chatId: z.string().min(1).max(120),
          token: z.string().min(1),
          title: z.string().min(1).max(160),
          body: z.string().max(4000),
          files: z.array(z.object({ path: z.string(), contentBase64: z.string() })).max(300),
        })
        .safeParse(await readJsonBody(req, 12 * 1024 * 1024));
      if (!parsed.success) {
        sendJson(res, 400, { error: "Invalid GitHub push payload" });
        return;
      }
      const result = await pushGithubBranchAndOpenPr(parsed.data);
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 502, {
        error: err instanceof Error ? err.message : "GitHub push failed",
      });
    }
    return;
  }

  sendJson(res, 404, { error: "Not found" });
});

server.listen(env.PORT, env.HOST, () => {
  console.log(`[worker] health server listening on ${env.HOST}:${env.PORT}`);
  void startQueueWithRetry();
});

async function shutdown(signal: string): Promise<void> {
  console.log(`[worker] received ${signal}, shutting down`);
  server.close();
  try {
    await boss.stop();
  } catch {
    // ignore during shutdown
  }
  await pool.end();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
