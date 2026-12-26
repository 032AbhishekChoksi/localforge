"use client";

import { useState } from "react";
import { Palette, Plus, Trash2 } from "lucide-react";
import type { DesignSystemDefinition } from "@localforge/shared";
import { apiFetch } from "@/lib/csrf-client";

export interface DesignSystemItem {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
  definition: DesignSystemDefinition;
}

export function DesignSystemsClient({ initial }: { initial: DesignSystemItem[] }) {
  const [items, setItems] = useState<DesignSystemItem[]>(initial);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [primary, setPrimary] = useState("#0284c7");
  const [background, setBackground] = useState("#0f172a");
  const [surface, setSurface] = useState("#1e293b");
  const [textColor, setTextColor] = useState("#f8fafc");
  const [styleRules, setStyleRules] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiFetch("/api/design-systems", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
          definition: {
            colors: {
              primary,
              background,
              surface,
              text: textColor,
              muted: "#94a3b8",
              accent: primary,
              border: "#334155",
            },
            typography: {
              fontSans: "ui-sans-serif, system-ui, sans-serif",
              fontMono: "ui-monospace, SFMono-Regular, Menlo, monospace",
              headingScale: "balanced",
            },
            spacing: { unitPx: 4, containerMaxWidth: "1200px" },
            radius: { sm: "6px", md: "10px", lg: "14px" },
            styleRules: styleRules.trim(),
          },
        }),
      });
      const json = (await res.json()) as { designSystem?: Omit<DesignSystemItem, "builtin">; error?: string };
      if (!res.ok || !json.designSystem) {
        setError(json.error ?? "Failed to create design system");
        return;
      }
      setItems((prev) => [...prev, { ...json.designSystem!, builtin: false }]);
      setName("");
      setDescription("");
      setStyleRules("");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    if (!window.confirm("Delete this custom design system?")) return;
    const res = await apiFetch(`/api/design-systems/${id}`, { method: "DELETE" });
    if (res.ok) setItems((prev) => prev.filter((d) => d.id !== id));
  }

  return (
    <div className="space-y-6">
      <form
        onSubmit={(e) => void handleCreate(e)}
        className="space-y-4 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] p-5"
      >
        <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
          <Plus className="h-4 w-4 text-sky-400" /> Create custom design system
        </h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <input
            type="text"
            required
            placeholder="Name (e.g. Harbor Brand)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-3 py-2 text-sm outline-none focus:border-sky-500"
          />
          <input
            type="text"
            placeholder="Short description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-3 py-2 text-sm outline-none focus:border-sky-500"
          />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
          {[
            { label: "Primary", val: primary, set: setPrimary },
            { label: "Background", val: background, set: setBackground },
            { label: "Surface", val: surface, set: setSurface },
            { label: "Text", val: textColor, set: setTextColor },
          ].map((c) => (
            <label key={c.label} className="block">
              <span className="mb-1 block text-[var(--text-muted)]">{c.label}</span>
              <div className="flex items-center gap-2 rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2 py-1">
                <input type="color" value={c.val} onChange={(e) => c.set(e.target.value)} className="h-5 w-6 bg-transparent" />
                <span className="font-mono text-[11px]">{c.val}</span>
              </div>
            </label>
          ))}
        </div>
        <textarea
          rows={2}
          placeholder="Written style rules (e.g. Generous whitespace, pill buttons, avoid drop shadows)..."
          value={styleRules}
          onChange={(e) => setStyleRules(e.target.value)}
          className="w-full rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-3 py-2 text-xs outline-none focus:border-sky-500"
        />
        {error ? <p className="text-xs text-rose-300">{error}</p> : null}
        <button
          type="submit"
          disabled={saving || !name.trim()}
          className="rounded-md bg-sky-500 px-4 py-2 text-xs font-medium text-slate-950 hover:bg-sky-400 disabled:opacity-50"
        >
          {saving ? "Saving..." : "Save design system"}
        </button>
      </form>

      <div className="grid gap-4 sm:grid-cols-2">
        {items.map((ds) => (
          <article key={ds.id} className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
                  <Palette className="h-3.5 w-3.5 text-sky-400" /> {ds.name}
                </h3>
                <p className="mt-1 text-xs text-[var(--text-muted)]">{ds.description || "Custom design tokens"}</p>
              </div>
              {ds.builtin ? (
                <span className="rounded border border-[var(--surface-border)] px-2 py-0.5 text-[10px] uppercase text-[var(--text-muted)]">
                  Preset
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleDelete(ds.id)}
                  className="rounded p-1 text-[var(--text-muted)] hover:bg-rose-500/15 hover:text-rose-300"
                  title="Delete"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="mt-3 flex items-center gap-2">
              {Object.entries(ds.definition.colors).map(([k, hex]) => (
                <span
                  key={k}
                  title={`${k}: ${hex}`}
                  style={{ backgroundColor: hex }}
                  className="h-5 w-5 rounded border border-white/15"
                />
              ))}
            </div>
            {ds.definition.styleRules ? (
              <p className="mt-3 text-[11px] leading-5 text-slate-300">{ds.definition.styleRules}</p>
            ) : null}
          </article>
        ))}
      </div>
    </div>
  );
}
