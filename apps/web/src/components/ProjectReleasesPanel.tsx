"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Rocket,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import type { DeploymentStatus } from "@localforge/shared";
import { apiFetch } from "@/lib/csrf-client";

interface VersionOption {
  id: string;
  commitSha: string;
  verified: boolean;
  summary: string;
  createdAt: string;
}

interface DeploymentRow {
  id: string;
  versionId: string | null;
  slug: string;
  commitSha: string;
  releaseRef: string;
  url: string;
  status: DeploymentStatus;
  isActive: boolean;
  dbBackupRef: string | null;
  error: string | null;
  retained: boolean;
  createdAt: string;
}

interface LiveStatus {
  running: boolean;
  healthy: boolean;
  releaseRef: string | null;
}

export function ProjectReleasesPanel({
  projectId,
  projectSlug,
  versions,
}: {
  projectId: string;
  projectSlug: string;
  versions: VersionOption[];
}) {
  const [deployments, setDeployments] = useState<DeploymentRow[]>([]);
  const [liveStatus, setLiveStatus] = useState<LiveStatus | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string>("");
  const [approveDestructive, setApproveDestructive] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [destructivePrompt, setDestructivePrompt] = useState<{
    failedMigration?: string;
    findings?: Array<{ rule: string; snippet: string }>;
  } | null>(null);

  const verifiedVersions = versions.filter((v) => v.verified);

  const loadDeployments = useCallback(async () => {
    const res = await fetch(`/api/projects/${projectId}/deployments`, { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as {
      deployments?: DeploymentRow[];
      liveStatus?: LiveStatus;
    };
    if (Array.isArray(data.deployments)) setDeployments(data.deployments);
    if (data.liveStatus) setLiveStatus(data.liveStatus);
  }, [projectId]);

  useEffect(() => {
    void loadDeployments();
  }, [loadDeployments]);

  useEffect(() => {
    if (!selectedVersionId && verifiedVersions.length > 0) {
      setSelectedVersionId(verifiedVersions[0]!.id);
    }
  }, [selectedVersionId, verifiedVersions]);

  async function handlePublish(overrideApprove = false) {
    setPublishing(true);
    setError(null);
    setNotice(null);
    setDestructivePrompt(null);
    try {
      const res = await apiFetch(`/api/projects/${projectId}/publish`, {
        method: "POST",
        body: JSON.stringify({
          ...(selectedVersionId ? { versionId: selectedVersionId } : {}),
          approvedDestructive: overrideApprove || approveDestructive,
        }),
      });
      const data = (await res.json()) as {
        deployment?: DeploymentRow;
        migrationsApplied?: string[];
        requiresApproval?: boolean;
        failedMigration?: string;
        findings?: Array<{ rule: string; snippet: string }>;
        error?: string;
      };
      if (res.status === 409 && data.requiresApproval) {
        setDestructivePrompt({
          failedMigration: data.failedMigration,
          findings: data.findings,
        });
        setError("Production database backup completed, but a destructive migration requires your approval.");
        await loadDeployments();
        return;
      }
      if (!res.ok) {
        setError(data.error ?? "Publish failed");
        await loadDeployments();
        return;
      }
      const migMsg =
        data.migrationsApplied && data.migrationsApplied.length > 0
          ? ` Applied ${data.migrationsApplied.length} migration(s).`
          : "";
      setNotice(`Published release ${data.deployment?.releaseRef ?? ""} live.${migMsg}`);
      setApproveDestructive(false);
      await loadDeployments();
    } finally {
      setPublishing(false);
    }
  }

  async function handleRollback(dep: DeploymentRow) {
    const confirmed = window.confirm(
      `Roll back live code to ${dep.commitSha.slice(0, 7)} (${dep.releaseRef})?\n\nWARNING: Rollback changes application code ONLY. The production database is NOT rolled back.`,
    );
    if (!confirmed) return;

    setRollingBackId(dep.id);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/deployments/${dep.id}/rollback`, {
        method: "POST",
        body: JSON.stringify({ acknowledgeDbNotRolledBack: true }),
      });
      const data = (await res.json()) as { warning?: string; error?: string };
      if (!res.ok) {
        setError(data.error ?? "Rollback failed");
        return;
      }
      setNotice(data.warning ?? "Code rolled back. Production database was NOT rolled back.");
      await loadDeployments();
    } finally {
      setRollingBackId(null);
    }
  }

  const activeDep = deployments.find((d) => d.isActive);

  return (
    <div className="flex-1 space-y-5 overflow-auto p-5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Publish & Export</h2>
          <p className="mt-0.5 text-[var(--text-muted)]">
            Builds a verified commit inside a sandbox and serves its standalone bundle from the fixed runtime image.
          </p>
        </div>
        <a
          href={`/api/projects/${projectId}/export`}
          download={`${projectSlug}.zip`}
          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-slate-800"
        >
          <Download className="h-3.5 w-3.5" /> Export ZIP
        </a>
      </div>

      {/* Live status card */}
      <div className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              {liveStatus?.running && liveStatus.healthy ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              ) : (
                <XCircle className="h-4 w-4 text-slate-500" />
              )}
              <span className="font-medium text-[var(--text-primary)]">
                {liveStatus?.running
                  ? liveStatus.healthy
                    ? "Published app is live & healthy"
                    : "Published app is running (health check failing)"
                  : "Not currently published"}
              </span>
            </div>
            {activeDep ? (
              <p className="mt-1 font-mono text-[11px] text-sky-400">
                {activeDep.url} ({activeDep.commitSha.slice(0, 7)})
              </p>
            ) : null}
          </div>
          {activeDep ? (
            <a
              href={activeDep.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25"
            >
              Open live app <ExternalLink className="h-3 w-3" />
            </a>
          ) : null}
        </div>
      </div>

      {/* Publish form */}
      <div className="space-y-3 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] p-4">
        <h3 className="font-semibold text-[var(--text-primary)]">Publish a verified version</h3>
        {verifiedVersions.length === 0 ? (
          <p className="text-[var(--text-muted)]">
            No verified versions exist yet. Complete a verified agent run before publishing.
          </p>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <label className="min-w-[240px] flex-1">
              <span className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                Verified commit
              </span>
              <select
                value={selectedVersionId}
                onChange={(e) => setSelectedVersionId(e.target.value)}
                className="w-full rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              >
                {verifiedVersions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.commitSha.slice(0, 7)} — {v.summary.slice(0, 60) || "Verified snapshot"}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={publishing}
              onClick={() => void handlePublish(false)}
              className="inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-3.5 py-1.5 text-xs font-medium text-slate-950 hover:bg-sky-400 disabled:opacity-50"
            >
              <Rocket className="h-3.5 w-3.5" />
              {publishing ? "Building & publishing..." : "Publish"}
            </button>
          </div>
        )}

        <p className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
          Production database is backed up automatically before applying migrations; traffic switches only after health checks pass.
        </p>

        {destructivePrompt ? (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-amber-100">
            <p className="font-semibold">
              Destructive migration detected: {destructivePrompt.failedMigration}
            </p>
            <ul className="mt-1 list-disc pl-4 text-[11px]">
              {(destructivePrompt.findings ?? []).map((f, i) => (
                <li key={i}>
                  <span className="font-mono">{f.rule}</span>: {f.snippet}
                </li>
              ))}
            </ul>
            <button
              type="button"
              disabled={publishing}
              onClick={() => void handlePublish(true)}
              className="mt-2 rounded bg-amber-400 px-2.5 py-1 text-[11px] font-medium text-slate-950"
            >
              Approve destructive migration & publish
            </button>
          </div>
        ) : null}

        {error ? (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-2.5 text-rose-200">
            {error}
          </div>
        ) : null}

        {notice ? (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-emerald-200">
            {notice}
          </div>
        ) : null}
      </div>

      {/* Release history & rollback warning */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-[var(--text-primary)]">Release history (last 3 retained)</h3>
        </div>
        <div className="flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>Rollback switches application code only. The production database is NOT rolled back.</span>
        </div>

        {deployments.length === 0 ? (
          <p className="rounded-lg border border-dashed border-[var(--surface-border)] p-4 text-[var(--text-muted)]">
            No deployments yet.
          </p>
        ) : (
          <div className="divide-y divide-[var(--surface-border)] rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)]">
            {deployments.map((d) => (
              <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sky-400">{d.commitSha.slice(0, 7)}</span>
                    <span className="font-mono text-[10px] text-[var(--text-muted)]">{d.releaseRef}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] uppercase ${
                        d.isActive
                          ? "bg-emerald-500/20 text-emerald-300"
                          : d.status === "failed"
                            ? "bg-rose-500/20 text-rose-300"
                            : "bg-slate-800 text-slate-300"
                      }`}
                    >
                      {d.isActive ? "live" : d.status}
                    </span>
                    {d.dbBackupRef ? (
                      <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300">
                        DB backup saved
                      </span>
                    ) : null}
                  </div>
                  {d.error ? <p className="mt-1 text-[11px] text-rose-300">{d.error}</p> : null}
                </div>

                {!d.isActive && d.retained && d.status !== "failed" ? (
                  <button
                    type="button"
                    disabled={rollingBackId !== null}
                    onClick={() => void handleRollback(d)}
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-500/40 px-2.5 py-1 text-[11px] text-amber-200 hover:bg-amber-500/15 disabled:opacity-50"
                  >
                    <RotateCcw className="h-3 w-3" />
                    {rollingBackId === d.id ? "Rolling back..." : "Rollback"}
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
