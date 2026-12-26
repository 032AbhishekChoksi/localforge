import { createPlatformPool, pingDatabase } from "@localforge/db";
import { serviceHealthSchema, type ServiceHealth } from "@localforge/shared";
import Link from "next/link";

export const dynamic = "force-dynamic";

async function probe(name: string, url: string): Promise<ServiceHealth> {
  try {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(2_500) });
    const parsed = serviceHealthSchema.safeParse(await res.json());
    if (parsed.success) return parsed.data;
    return { service: name, status: res.ok ? "ok" : "error", timestamp: new Date().toISOString() };
  } catch (err) {
    return {
      service: name,
      status: "error",
      timestamp: new Date().toISOString(),
      details: { error: err instanceof Error ? err.message : "Unreachable" },
    };
  }
}

function StatusBadge({ status }: { status: "ok" | "degraded" | "error" }) {
  const styles =
    status === "ok"
      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
      : status === "degraded"
        ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
        : "border-rose-500/30 bg-rose-500/10 text-rose-300";
  const label = status === "ok" ? "Healthy" : status === "degraded" ? "Degraded" : "Unavailable";
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${styles}`}>
      {label}
    </span>
  );
}

export default async function StatusPage() {
  const dbUrl = process.env.DATABASE_URL;
  let dbStatus: "ok" | "error" = "error";
  let dbDetail = "DATABASE_URL not configured";

  if (dbUrl) {
    const pool = createPlatformPool(dbUrl);
    try {
      const result = await pingDatabase(pool);
      dbStatus = result.ok ? "ok" : "error";
      dbDetail = result.ok ? `PostgreSQL reachable (${result.latencyMs} ms)` : (result.error ?? "Connection failed");
    } finally {
      await pool.end();
    }
  }

  const [worker, runner] = await Promise.all([
    probe("worker", process.env.WORKER_HEALTH_URL ?? "http://worker:4200/health"),
    probe("runner", process.env.RUNNER_HEALTH_URL ?? "http://runner:4100/health"),
  ]);

  const runnerWarning = typeof runner.details?.warning === "string" ? runner.details.warning : null;

  return (
    <main className="mx-auto max-w-4xl px-6 py-12">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-[var(--surface-border)] pb-5">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-sky-400">
            LocalForge · System Status
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-[var(--text-primary)]">Service Health</h1>
        </div>
        <div className="flex items-center gap-3 text-xs">
          <Link href="/projects" className="rounded-md border border-[var(--surface-border)] px-3 py-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]">
            Projects
          </Link>
          <a href="/api/health" className="rounded-md border border-[var(--surface-border)] px-3 py-1.5 font-mono text-[var(--text-muted)] hover:text-[var(--text-primary)]">
            GET /api/health
          </a>
        </div>
      </header>

      {runnerWarning ? (
        <aside className="mb-6 rounded-lg border border-amber-500/35 bg-amber-500/10 p-4 text-sm text-amber-200">
          <strong className="font-semibold">Sandbox runtime notice:</strong> {runnerWarning}
        </aside>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-3">
        {[
          { name: "postgres-platform", role: "Platform database (PostgreSQL 18)", status: dbStatus, detail: dbDetail },
          {
            name: "worker",
            role: "pg-boss queue & provider verifier",
            status: worker.status,
            detail: typeof worker.details?.queue === "string" ? `Queue: ${worker.details.queue}` : "Checking...",
          },
          {
            name: "runner",
            role: "Isolated Docker sandbox manager",
            status: runner.status,
            detail:
              runner.details?.dockerAvailable === true
                ? `Runtime: ${String(runner.details.configuredRuntime ?? "runsc")} · gVisor: ${runner.details.gvisorAvailable === true ? "yes" : "no"}`
                : "Docker engine unreachable",
          },
        ].map((svc) => (
          <article key={svc.name} className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] p-4">
            <div className="flex items-start justify-between gap-2">
              <h2 className="font-mono text-sm font-semibold text-[var(--text-primary)]">{svc.name}</h2>
              <StatusBadge status={svc.status} />
            </div>
            <p className="mt-2 text-xs text-[var(--text-muted)]">{svc.role}</p>
            <p className="mt-3 font-mono text-xs text-slate-300">{svc.detail}</p>
          </article>
        ))}
      </div>
    </main>
  );
}
