"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";

interface DiffFileStat {
  path: string;
  additions: number;
  deletions: number;
}

interface DiffResponse {
  commitSha: string;
  baseSha: string | null;
  diff: string;
  files: DiffFileStat[];
  version?: { summary?: string; createdAt?: string };
  error?: string;
}

export function ProjectDiffModal({
  projectId,
  versionId,
  onClose,
}: {
  projectId: string;
  versionId: string;
  onClose: () => void;
}) {
  const [data, setData] = useState<DiffResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetch(`/api/projects/${projectId}/versions/${versionId}/diff`, { cache: "no-store" })
      .then(async (res) => {
        const json = (await res.json()) as DiffResponse;
        if (!active) return;
        if (!res.ok) {
          setError(json.error ?? "Failed to load diff");
          return;
        }
        setData(json);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load diff");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [projectId, versionId]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--surface-border)] px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Version diff{" "}
              {data ? (
                <span className="font-mono text-xs text-sky-400">
                  {data.baseSha ? `${data.baseSha.slice(0, 7)} → ` : "root "}
                  {data.commitSha.slice(0, 7)}
                </span>
              ) : null}
            </h3>
            {data?.version?.summary ? (
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">{data.version.summary}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[var(--text-muted)] hover:bg-slate-800 hover:text-[var(--text-primary)]"
            aria-label="Close diff"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-auto p-4">
          {loading ? (
            <p className="text-xs text-[var(--text-muted)]">Loading diff...</p>
          ) : error ? (
            <p className="rounded border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
              {error}
            </p>
          ) : data ? (
            <>
              {data.files.length > 0 ? (
                <div className="mb-3 flex flex-wrap gap-2">
                  {data.files.map((f) => (
                    <span
                      key={f.path}
                      className="inline-flex items-center gap-1.5 rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2 py-0.5 font-mono text-[11px]"
                    >
                      <span className="text-slate-200">{f.path}</span>
                      <span className="text-emerald-400">+{f.additions}</span>
                      <span className="text-rose-400">-{f.deletions}</span>
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="overflow-auto rounded-lg border border-[var(--surface-border)] bg-[#070a0d] font-mono text-[11px] leading-5">
                {data.diff.trim() ? (
                  data.diff.split(/\r?\n/).map((line, i) => {
                    let cls = "text-slate-300";
                    if (line.startsWith("+") && !line.startsWith("+++")) {
                      cls = "bg-emerald-500/15 text-emerald-200";
                    } else if (line.startsWith("-") && !line.startsWith("---")) {
                      cls = "bg-rose-500/15 text-rose-200";
                    } else if (line.startsWith("@@")) {
                      cls = "bg-sky-500/10 text-sky-300";
                    } else if (line.startsWith("diff --git") || line.startsWith("index ")) {
                      cls = "text-slate-500";
                    }
                    return (
                      <div key={i} className={`whitespace-pre px-3 ${cls}`}>
                        {line || " "}
                      </div>
                    );
                  })
                ) : (
                  <div className="p-4 text-slate-400">No file changes in this commit.</div>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
