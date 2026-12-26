"use client";

import { useCallback, useEffect, useState } from "react";
import { ExternalLink, GitBranch, GitPullRequest, ShieldCheck } from "lucide-react";
import { apiFetch } from "@/lib/csrf-client";

interface GithubConn {
  repoOwner: string;
  repoName: string;
  defaultBranch: string;
  hasToken: boolean;
  lastBranch?: string | null;
  lastPrUrl?: string | null;
  lastSyncedAt?: string | null;
}

export function ProjectGitHubPanel({
  projectId,
  activeChatId,
  onVersionCreated,
}: {
  projectId: string;
  activeChatId: string | null;
  onVersionCreated: () => void;
}) {
  const [conn, setConn] = useState<GithubConn | null>(null);
  const [repoOwner, setRepoOwner] = useState("");
  const [repoName, setRepoName] = useState("");
  const [defaultBranch, setDefaultBranch] = useState("main");
  const [token, setToken] = useState("");
  const [prTitle, setPrTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/projects/${projectId}/github`, { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { connection: GithubConn | null };
    setConn(data.connection);
    if (data.connection) {
      setRepoOwner(data.connection.repoOwner);
      setRepoName(data.connection.repoName);
      setDefaultBranch(data.connection.defaultBranch);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleConnect(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/projects/${projectId}/github`, {
        method: "PUT",
        body: JSON.stringify({
          repoOwner: repoOwner.trim(),
          repoName: repoName.trim(),
          defaultBranch: defaultBranch.trim() || "main",
          ...(token.trim() ? { token: token.trim() } : {}),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Failed to save GitHub settings");
        return;
      }
      setToken("");
      setNotice("Repository saved. Token encrypted with AES-256-GCM (never enters any sandbox).");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function handleImport() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/projects/${projectId}/github/import`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as {
        supported?: boolean;
        fileCount?: number;
        warnings?: string[];
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? "Import rejected");
        return;
      }
      setNotice(`Imported ${data.fileCount ?? 0} files into external Git repo.`);
      onVersionCreated();
    } finally {
      setBusy(false);
    }
  }

  async function handlePush() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const chatId = activeChatId ?? "sync";
      const res = await apiFetch(`/api/projects/${projectId}/github/push`, {
        method: "POST",
        body: JSON.stringify({
          chatId,
          ...(prTitle.trim() ? { title: prTitle.trim() } : {}),
        }),
      });
      const data = (await res.json()) as { branch?: string; prUrl?: string; error?: string };
      if (!res.ok) {
        setError(data.error ?? "Push failed");
        return;
      }
      setPrTitle("");
      setNotice(`Pushed to ${data.branch} and opened PR.`);
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex-1 space-y-5 overflow-auto p-5 text-xs">
      <div>
        <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
          <GitBranch className="h-4 w-4" /> GitHub Sync (Optional)
        </h2>
        <p className="mt-1 text-[var(--text-muted)]">
          Import Next.js web repositories only. Pushes always go to a{" "}
          <span className="font-mono text-sky-300">localforge/&lt;chat-id&gt;</span> branch and open a pull request — never directly to the default branch.
        </p>
      </div>

      <form
        onSubmit={(e) => void handleConnect(e)}
        className="space-y-3 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] p-4"
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Owner / Org</span>
            <input
              type="text"
              required
              value={repoOwner}
              onChange={(e) => setRepoOwner(e.target.value)}
              placeholder="acme"
              className="w-full rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2.5 py-1.5"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Repository</span>
            <input
              type="text"
              required
              value={repoName}
              onChange={(e) => setRepoName(e.target.value)}
              placeholder="my-nextjs-app"
              className="w-full rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2.5 py-1.5"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Default branch</span>
            <input
              type="text"
              value={defaultBranch}
              onChange={(e) => setDefaultBranch(e.target.value)}
              className="w-full rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2.5 py-1.5 font-mono"
            />
          </label>
        </div>

        <label className="block">
          <span className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
            GitHub Token {conn?.hasToken ? "(saved — leave blank to keep)" : "(encrypted, optional for public imports)"}
          </span>
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="github_pat_..."
            className="w-full rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2.5 py-1.5 font-mono"
          />
        </label>

        <p className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
          GitHub tokens are stored encrypted in the platform database and used only in the worker — never inside sandboxes.
        </p>

        <button
          type="submit"
          disabled={busy || !repoOwner.trim() || !repoName.trim()}
          className="rounded-md bg-sky-500 px-3.5 py-1.5 font-medium text-slate-950 hover:bg-sky-400 disabled:opacity-50"
        >
          Save connection
        </button>
      </form>

      {conn ? (
        <div className="space-y-3 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-mono text-sky-300">
                {conn.repoOwner}/{conn.repoName} ({conn.defaultBranch})
              </p>
              {conn.lastPrUrl ? (
                <a
                  href={conn.lastPrUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 inline-flex items-center gap-1 text-[11px] text-emerald-300 hover:underline"
                >
                  <GitPullRequest className="h-3 w-3" /> Last PR ({conn.lastBranch}) <ExternalLink className="h-2.5 w-2.5" />
                </a>
              ) : null}
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleImport()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--surface-border)] bg-slate-800 px-3 py-1.5 text-[11px] text-[var(--text-primary)] hover:bg-slate-700 disabled:opacity-50"
            >
              <GitBranch className="h-3 w-3" /> Import repository
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-[var(--surface-border)] pt-3">
            <input
              type="text"
              value={prTitle}
              onChange={(e) => setPrTitle(e.target.value)}
              placeholder="Pull request title..."
              className="min-w-[200px] flex-1 rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2.5 py-1.5"
            />
            <button
              type="button"
              disabled={busy || !conn.hasToken}
              onClick={() => void handlePush()}
              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/20 px-3 py-1.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-40"
            >
              <GitPullRequest className="h-3 w-3" /> Push branch & open PR
            </button>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-3 text-rose-200">{error}</div>
      ) : null}
      {notice ? (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-emerald-200">{notice}</div>
      ) : null}
    </div>
  );
}
