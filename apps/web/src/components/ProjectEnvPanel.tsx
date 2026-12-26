"use client";

import { useCallback, useEffect, useState } from "react";
import { KeyRound, Trash2 } from "lucide-react";
import type { AppEnvironment, PublicEnvVar } from "@localforge/shared";
import { apiFetch } from "@/lib/csrf-client";

export function ProjectEnvPanel({ projectId }: { projectId: string }) {
  const [env, setEnv] = useState<AppEnvironment>("preview");
  const [vars, setVars] = useState<PublicEnvVar[]>([]);
  const [keyInput, setKeyInput] = useState("");
  const [valueInput, setValueInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/projects/${projectId}/env?environment=${env}`, { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { envVars?: PublicEnvVar[] };
    setVars(data.envVars ?? []);
  }, [projectId, env]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch(`/api/projects/${projectId}/env`, {
        method: "PUT",
        body: JSON.stringify({ environment: env, key: keyInput.trim().toUpperCase(), value: valueInput }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Failed to save variable");
        return;
      }
      setKeyInput("");
      setValueInput("");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(key: string) {
    const res = await apiFetch(`/api/projects/${projectId}/env`, {
      method: "DELETE",
      body: JSON.stringify({ environment: env, key }),
    });
    if (res.ok) await load();
  }

  return (
    <div className="flex h-full flex-col overflow-auto p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <KeyRound className="h-4 w-4 text-sky-400" />
            Environment variables
          </h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Encrypted with AES-256-GCM, hidden after saving, and redacted from logs and agent output.
          </p>
        </div>
        <div className="inline-flex rounded border border-[var(--surface-border)] bg-[var(--surface-card)] p-0.5 text-xs">
          {(["preview", "production"] as const).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setEnv(item)}
              className={`rounded px-3 py-1 capitalize ${
                env === item ? "bg-sky-500/20 text-sky-300" : "text-[var(--text-muted)]"
              }`}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      <form
        onSubmit={(e) => void handleSave(e)}
        className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] p-3"
      >
        <input
          type="text"
          required
          value={keyInput}
          onChange={(e) => setKeyInput(e.target.value)}
          placeholder="KEY_NAME"
          className="w-44 rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-sky-500"
        />
        <input
          type="password"
          required
          value={valueInput}
          onChange={(e) => setValueInput(e.target.value)}
          placeholder="Secret value (hidden after saving)"
          className="min-w-[200px] flex-1 rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-sky-500"
        />
        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-sky-500 px-3 py-1.5 text-xs font-medium text-slate-950 hover:bg-sky-400 disabled:opacity-50"
        >
          Save
        </button>
      </form>

      {error ? (
        <p className="mb-3 rounded-md border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </p>
      ) : null}

      <div className="divide-y divide-[var(--surface-border)] rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)]">
        {vars.length === 0 ? (
          <p className="p-4 text-xs text-[var(--text-muted)]">
            No {env} environment variables set yet.
          </p>
        ) : (
          vars.map((v) => (
            <div key={v.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
              <div>
                <span className="font-mono font-medium text-[var(--text-primary)]">{v.key}</span>
                <span className="ml-3 font-mono text-[11px] text-[var(--text-muted)]">••••••••••••</span>
              </div>
              <button
                type="button"
                onClick={() => void handleDelete(v.key)}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-rose-500/15 hover:text-rose-300"
                title="Delete variable"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
