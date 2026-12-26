import { NextResponse } from "next/server";
import { createPlatformPool, pingDatabase } from "@localforge/db";
import { serviceHealthSchema, type ServiceHealth } from "@localforge/shared";

export const dynamic = "force-dynamic";

let cachedPool: ReturnType<typeof createPlatformPool> | null = null;

function getPool() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    return null;
  }
  if (!cachedPool) {
    cachedPool = createPlatformPool(url);
  }
  return cachedPool;
}

async function probeService(name: string, url: string | undefined): Promise<ServiceHealth> {
  if (!url) {
    return {
      service: name,
      status: "error",
      timestamp: new Date().toISOString(),
      details: { error: "URL not configured" },
    };
  }
  try {
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(2_500),
    });
    const json: unknown = await res.json();
    const parsed = serviceHealthSchema.safeParse(json);
    if (parsed.success) {
      return parsed.data;
    }
    return {
      service: name,
      status: res.ok ? "ok" : "error",
      timestamp: new Date().toISOString(),
      details: { httpStatus: res.status },
    };
  } catch (err) {
    return {
      service: name,
      status: "error",
      timestamp: new Date().toISOString(),
      details: { error: err instanceof Error ? err.message : "Unreachable" },
    };
  }
}

export async function GET() {
  const pool = getPool();
  const dbCheck = pool
    ? await pingDatabase(pool)
    : { ok: false, latencyMs: 0, error: "DATABASE_URL is not configured" };

  const [worker, runner] = await Promise.all([
    probeService("worker", process.env.WORKER_HEALTH_URL ?? "http://worker:4200/health"),
    probeService("runner", process.env.RUNNER_HEALTH_URL ?? "http://runner:4100/health"),
  ]);

  const allOk = dbCheck.ok && worker.status === "ok" && runner.status === "ok";
  const status = !dbCheck.ok ? "error" : allOk ? "ok" : "degraded";

  const payload = serviceHealthSchema.parse({
    service: "web",
    status,
    timestamp: new Date().toISOString(),
    details: {
      phase: "0-foundation",
      database: dbCheck,
      worker,
      runner,
    },
  });

  return NextResponse.json(payload, { status: dbCheck.ok ? 200 : 503 });
}
