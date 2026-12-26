"use client";

import { useState } from "react";
import { CheckCircle2, Copy, Link2, Trash2, XCircle, Cpu } from "lucide-react";
import type { ProviderTestResult, ProviderType, PublicProvider } from "@localforge/shared";
import { apiFetch } from "@/lib/csrf-client";

export interface InviteRow {
  id: string;
  email: string | null;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

export function SettingsClient({
  initialInvites,
  initialProviders,
}: {
  initialInvites: InviteRow[];
  initialProviders: PublicProvider[];
}) {
  const [inviteList, setInviteList] = useState<InviteRow[]>(initialInvites);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteHours, setInviteHours] = useState(72);
  const [createdInviteUrl, setCreatedInviteUrl] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const [providerList, setProviderList] = useState<PublicProvider[]>(initialProviders);
  const [pName, setPName] = useState("Local Ollama");
  const [pType, setPType] = useState<ProviderType>("openai-compatible");
  const [pBaseUrl, setPBaseUrl] = useState("http://host.docker.internal:11434/v1");
  const [pApiKey, setPApiKey] = useState("");
  const [plannerModel, setPlannerModel] = useState("");
  const [coderModel, setCoderModel] = useState("");
  const [smallModel, setSmallModel] = useState("");
  const [tokenLimit, setTokenLimit] = useState(100000);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ProviderTestResult | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);

  async function handleCreateInvite(e: React.FormEvent) {
    e.preventDefault();
    setInviteError(null);
    setCreatedInviteUrl(null);
    const res = await apiFetch("/api/invites", {
      method: "POST",
      body: JSON.stringify({
        ...(inviteEmail.trim() ? { email: inviteEmail.trim() } : {}),
        expiresInHours: inviteHours,
      }),
    });
    const json = (await res.json()) as {
      invite?: { id: string; email: string | null; expiresAt: string; inviteUrl: string };
      error?: string;
    };
    if (!res.ok || !json.invite) {
      setInviteError(json.error ?? "Failed to create invite");
      return;
    }
    setCreatedInviteUrl(json.invite.inviteUrl);
    setInviteEmail("");
    setInviteList((prev) => [
      {
        id: json.invite!.id,
        email: json.invite!.email,
        expiresAt: json.invite!.expiresAt,
        usedAt: null,
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
  }

  async function handleRevokeInvite(id: string) {
    const res = await apiFetch(`/api/invites/${id}`, { method: "DELETE" });
    if (res.ok) {
      setInviteList((prev) => prev.filter((i) => i.id !== id));
    }
  }

  async function handleSaveProvider(e: React.FormEvent) {
    e.preventDefault();
    setProviderError(null);
    setTestResult(null);
    setTesting(true);
    try {
      const res = await apiFetch("/api/settings/providers", {
        method: "POST",
        body: JSON.stringify({
          name: pName.trim(),
          type: pType,
          ...(pBaseUrl.trim() ? { baseUrl: pBaseUrl.trim() } : {}),
          ...(pApiKey.trim() ? { apiKey: pApiKey.trim() } : {}),
          modelRoles: {
            planner: plannerModel.trim(),
            coder: coderModel.trim(),
            small: smallModel.trim(),
          },
          defaultTokenLimit: tokenLimit,
          setActive: true,
        }),
      });
      const json = (await res.json()) as {
        provider?: PublicProvider;
        testResult?: ProviderTestResult;
        error?: string;
      };
      if (json.testResult) setTestResult(json.testResult);
      if (!res.ok || !json.provider) {
        setProviderError(json.error ?? "Provider verification failed");
        return;
      }
      setProviderList((prev) => [
        json.provider!,
        ...prev.map((p) => ({ ...p, isActive: false })),
      ]);
      setPApiKey("");
    } catch (err) {
      setProviderError(err instanceof Error ? err.message : "Failed to save provider");
    } finally {
      setTesting(false);
    }
  }

  async function handleDeleteProvider(id: string) {
    const res = await apiFetch(`/api/settings/providers/${id}`, { method: "DELETE" });
    if (res.ok) {
      setProviderList((prev) => prev.filter((p) => p.id !== id));
    }
  }

  function renderCheck(label: string, check: { ok: boolean; detail: string; latencyMs: number }) {
    return (
      <div className="flex items-start gap-2 text-xs">
        {check.ok ? (
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
        ) : (
          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
        )}
        <div>
          <span className="font-medium text-[var(--text-primary)]">{label}</span>{" "}
          <span className="text-[var(--text-muted)]">({check.latencyMs} ms): {check.detail}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {/* AI Provider Settings */}
      <section className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] p-5">
        <div className="mb-4 flex items-center gap-2">
          <Cpu className="h-4 w-4 text-sky-400" />
          <h2 className="text-base font-semibold text-[var(--text-primary)]">AI Providers & Model Roles</h2>
        </div>
        <p className="mb-5 text-xs text-[var(--text-muted)]">
          Saving tests connection, streaming, and tool calling. A <code>coder</code> model that cannot invoke tools is refused. API keys are encrypted with AES-256-GCM and never returned after save.
        </p>

        <form onSubmit={(e) => void handleSaveProvider(e)} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs text-[var(--text-muted)]">Display name</label>
            <input
              type="text"
              required
              value={pName}
              onChange={(e) => setPName(e.target.value)}
              className="w-full rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-sky-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-[var(--text-muted)]">Provider type</label>
            <select
              value={pType}
              onChange={(e) => {
                const next = e.target.value as ProviderType;
                setPType(next);
                if (next !== "openai-compatible") setPBaseUrl("");
                else setPBaseUrl("http://host.docker.internal:11434/v1");
              }}
              className="w-full rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-sky-500"
            >
              <option value="openai-compatible">OpenAI-compatible (Ollama, vLLM, LM Studio)</option>
              <option value="anthropic">Anthropic</option>
              <option value="openai">OpenAI</option>
              <option value="google">Google</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-[var(--text-muted)]">
              Base URL {pType === "openai-compatible" ? "(required)" : "(optional)"}
            </label>
            <input
              type="url"
              required={pType === "openai-compatible"}
              value={pBaseUrl}
              onChange={(e) => setPBaseUrl(e.target.value)}
              placeholder={pType === "openai-compatible" ? "http://host.docker.internal:11434/v1" : "Default endpoint"}
              className="w-full rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-sky-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-[var(--text-muted)]">
              API key {pType === "openai-compatible" ? "(optional)" : "(required)"}
            </label>
            <input
              type="password"
              required={pType !== "openai-compatible"}
              value={pApiKey}
              onChange={(e) => setPApiKey(e.target.value)}
              placeholder="Stored encrypted with AES-256-GCM"
              className="w-full rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-sky-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-[var(--text-muted)]">Planner model</label>
            <input
              type="text"
              required
              value={plannerModel}
              onChange={(e) => setPlannerModel(e.target.value)}
              placeholder="e.g. qwen3-coder:30b or claude-sonnet-4-5"
              className="w-full rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-sky-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-[var(--text-muted)]">Coder model (must support tools)</label>
            <input
              type="text"
              required
              value={coderModel}
              onChange={(e) => setCoderModel(e.target.value)}
              placeholder="Same or stronger coding model"
              className="w-full rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-sky-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-[var(--text-muted)]">Small model (titles & summaries)</label>
            <input
              type="text"
              required
              value={smallModel}
              onChange={(e) => setSmallModel(e.target.value)}
              placeholder="Fast lightweight model"
              className="w-full rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-sky-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-[var(--text-muted)]">Token limit per run</label>
            <input
              type="number"
              min={1000}
              max={2000000}
              value={tokenLimit}
              onChange={(e) => setTokenLimit(Number(e.target.value))}
              className="w-full rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-sky-500"
            />
          </div>

          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={testing}
              className="rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
            >
              {testing ? "Testing connection, streaming & tool calling..." : "Test & save provider"}
            </button>
          </div>
        </form>

        {testResult ? (
          <div className="mt-4 space-y-2 rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] p-3">
            {renderCheck("Connection", testResult.connection)}
            {renderCheck("Streaming", testResult.streaming)}
            {renderCheck("Tool calling (coder)", testResult.toolCalling)}
          </div>
        ) : null}

        {providerError ? (
          <p className="mt-3 rounded-md border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {providerError}
          </p>
        ) : null}

        {providerList.length > 0 ? (
          <div className="mt-6 divide-y divide-[var(--surface-border)] rounded-md border border-[var(--surface-border)]">
            {providerList.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                <div>
                  <p className="font-semibold text-[var(--text-primary)]">
                    {p.name}{" "}
                    {p.isActive ? (
                      <span className="ml-1 rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                        ACTIVE
                      </span>
                    ) : null}
                  </p>
                  <p className="mt-1 font-mono text-[var(--text-muted)]">
                    {p.type} · planner={p.modelRoles.planner} · coder={p.modelRoles.coder} · small={p.modelRoles.small} · limit={p.defaultTokenLimit.toLocaleString()} tokens · key={p.hasApiKey ? "encrypted" : "none"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDeleteProvider(p.id)}
                  className="rounded p-1.5 text-[var(--text-muted)] hover:bg-rose-500/15 hover:text-rose-300"
                  title="Delete provider"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      {/* Invites */}
      <section className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] p-5">
        <div className="mb-4 flex items-center gap-2">
          <Link2 className="h-4 w-4 text-sky-400" />
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Invite Links</h2>
        </div>

        <form onSubmit={(e) => void handleCreateInvite(e)} className="flex flex-wrap items-end gap-3">
          <div className="min-w-[200px] flex-1">
            <label className="mb-1 block text-xs text-[var(--text-muted)]">Restrict to email (optional)</label>
            <input
              type="email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="teammate@example.com"
              className="w-full rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-sky-500"
            />
          </div>
          <div className="w-32">
            <label className="mb-1 block text-xs text-[var(--text-muted)]">Expires (hours)</label>
            <input
              type="number"
              min={1}
              max={720}
              value={inviteHours}
              onChange={(e) => setInviteHours(Number(e.target.value))}
              className="w-full rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-sky-500"
            />
          </div>
          <button
            type="submit"
            className="rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950 transition hover:bg-sky-400"
          >
            Create invite
          </button>
        </form>

        {createdInviteUrl ? (
          <div className="mt-4 flex items-center justify-between gap-2 rounded-md border border-emerald-500/35 bg-emerald-500/10 p-3">
            <code className="truncate font-mono text-xs text-emerald-200">{createdInviteUrl}</code>
            <button
              type="button"
              onClick={() => void navigator.clipboard.writeText(createdInviteUrl)}
              className="inline-flex shrink-0 items-center gap-1 rounded border border-emerald-500/40 px-2 py-1 text-xs text-emerald-200 hover:bg-emerald-500/20"
            >
              <Copy className="h-3 w-3" /> Copy
            </button>
          </div>
        ) : null}

        {inviteError ? (
          <p className="mt-3 rounded-md border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {inviteError}
          </p>
        ) : null}

        <div className="mt-5 divide-y divide-[var(--surface-border)] rounded-md border border-[var(--surface-border)]">
          {inviteList.length === 0 ? (
            <p className="p-4 text-xs text-[var(--text-muted)]">No invites created yet.</p>
          ) : (
            inviteList.map((inv) => {
              const expired = !inv.usedAt && new Date(inv.expiresAt) < new Date();
              const status = inv.usedAt ? "Used" : expired ? "Expired" : "Pending";
              return (
                <div key={inv.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                  <div>
                    <span className="font-mono text-[var(--text-primary)]">{inv.id}</span>
                    <span className="ml-2 text-[var(--text-muted)]">{inv.email ?? "Any email"}</span>
                    <span className="ml-2 text-[var(--text-muted)]">· {status}</span>
                  </div>
                  {!inv.usedAt ? (
                    <button
                      type="button"
                      onClick={() => void handleRevokeInvite(inv.id)}
                      className="rounded p-1 text-[var(--text-muted)] hover:bg-rose-500/15 hover:text-rose-300"
                      title="Revoke invite"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
