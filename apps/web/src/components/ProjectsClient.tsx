"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Copy, Pencil, Plus, Trash2, Check, X, ArrowRight } from "lucide-react";
import { apiFetch } from "@/lib/csrf-client";

interface TemplateOption { id: string; name: string; }
interface DesignSystemOption { id: string; name: string; }

export interface ProjectSummary {
  id: string;
  name: string;
  slug: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export function ProjectsClient({ initialProjects }: { initialProjects: ProjectSummary[] }) {
  const [items, setItems] = useState<ProjectSummary[]>(initialProjects);
  const [newName, setNewName] = useState("");
  const [templateId, setTemplateId] = useState("tpl-blank");
  const [designSystemId, setDesignSystemId] = useState("");
  const [templateOptions, setTemplateOptions] = useState<TemplateOption[]>([]);
  const [dsOptions, setDsOptions] = useState<DesignSystemOption[]>([]);
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/templates", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { templates?: TemplateOption[] }) => {
        if (Array.isArray(d.templates)) setTemplateOptions(d.templates);
      })
      .catch(() => undefined);
    fetch("/api/design-systems", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { designSystems?: DesignSystemOption[] }) => {
        if (Array.isArray(d.designSystems)) setDsOptions(d.designSystems);
      })
      .catch(() => undefined);
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setError(null);
    setCreating(true);
    try {
      const res = await apiFetch("/api/projects", {
        method: "POST",
        body: JSON.stringify({
          name: newName.trim(),
          ...(templateId ? { templateId } : {}),
          ...(designSystemId ? { designSystemId } : {}),
        }),
      });
      const json = (await res.json()) as { project?: ProjectSummary; error?: string };
      if (!res.ok || !json.project) {
        setError(json.error ?? "Failed to create project");
        return;
      }
      setItems((prev) => [json.project!, ...prev]);
      setNewName("");
    } finally {
      setCreating(false);
    }
  }

  async function handleRename(id: string) {
    if (!editingName.trim()) return;
    setError(null);
    const res = await apiFetch(`/api/projects/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ name: editingName.trim() }),
    });
    const json = (await res.json()) as { project?: ProjectSummary; error?: string };
    if (!res.ok || !json.project) {
      setError(json.error ?? "Failed to rename project");
      return;
    }
    setItems((prev) => prev.map((p) => (p.id === id ? json.project! : p)));
    setEditingId(null);
  }

  async function handleDuplicate(id: string) {
    setError(null);
    const res = await apiFetch(`/api/projects/${id}/duplicate`, { method: "POST" });
    const json = (await res.json()) as { project?: ProjectSummary; error?: string };
    if (!res.ok || !json.project) {
      setError(json.error ?? "Failed to duplicate project");
      return;
    }
    setItems((prev) => [json.project!, ...prev]);
  }

  async function handleDelete(id: string, name: string) {
    if (!window.confirm(`Delete project "${name}"? This cannot be undone.`)) return;
    setError(null);
    const res = await apiFetch(`/api/projects/${id}`, { method: "DELETE" });
    if (!res.ok) {
      const json = (await res.json()) as { error?: string };
      setError(json.error ?? "Failed to delete project");
      return;
    }
    setItems((prev) => prev.filter((p) => p.id !== id));
  }

  return (
    <div className="space-y-6">
      <form
        onSubmit={(e) => void handleCreate(e)}
        className="flex flex-wrap items-center gap-3 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] p-4"
      >
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="New web app name (e.g. Task Tracker)"
          className="min-w-[200px] flex-1 rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-sky-500"
          maxLength={80}
        />
        <select
          value={templateId}
          onChange={(e) => setTemplateId(e.target.value)}
          className="rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2.5 py-2 text-xs text-[var(--text-primary)]"
          title="Starter template"
        >
          {(templateOptions.length > 0 ? templateOptions : [{ id: "tpl-blank", name: "Blank App" }]).map((t) => (
            <option key={t.id} value={t.id}>{t.name}</option>
          ))}
        </select>
        <select
          value={designSystemId}
          onChange={(e) => setDesignSystemId(e.target.value)}
          className="rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2.5 py-2 text-xs text-[var(--text-primary)]"
          title="Design system"
        >
          <option value="">No design system</option>
          {dsOptions.map((d) => (
            <option key={d.id} value={d.id}>{d.name}</option>
          ))}
        </select>
        <button
          type="submit"
          disabled={creating || !newName.trim()}
          className="inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          <span>{creating ? "Creating..." : "Create project"}</span>
        </button>
      </form>

      {error ? (
        <p className="rounded-md border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </p>
      ) : null}

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--surface-border)] bg-[var(--surface-card)]/50 p-10 text-center">
          <p className="text-sm font-medium text-[var(--text-primary)]">No projects yet</p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Pick a starter template and optional design system above to launch your first web app.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((project) => (
            <article
              key={project.id}
              className="flex flex-col justify-between rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] p-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  {editingId === project.id ? (
                    <div className="flex flex-1 items-center gap-1.5">
                      <input
                        type="text"
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        className="w-full rounded border border-sky-500 bg-[var(--surface-canvas)] px-2 py-1 text-sm text-[var(--text-primary)] outline-none"
                        maxLength={80}
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={() => void handleRename(project.id)}
                        className="rounded p-1 text-emerald-400 hover:bg-emerald-500/10"
                        title="Save name"
                      >
                        <Check className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded p-1 text-[var(--text-muted)] hover:bg-slate-800"
                        title="Cancel"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <h2 className="font-semibold text-[var(--text-primary)]">{project.name}</h2>
                  )}
                  <span className="shrink-0 rounded-full border border-[var(--surface-border)] px-2 py-0.5 font-mono text-[10px] uppercase text-[var(--text-muted)]">
                    {project.status}
                  </span>
                </div>
                <p className="mt-2 font-mono text-xs text-sky-400">{project.slug}</p>
                <p className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">{project.id}</p>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-[var(--surface-border)] pt-3">
                <Link
                  href={`/projects/${project.id}`}
                  className="inline-flex items-center gap-1 text-xs font-medium text-sky-400 hover:text-sky-300"
                >
                  <span>Open preview</span>
                  <ArrowRight className="h-3 w-3" />
                </Link>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(project.id);
                      setEditingName(project.name);
                    }}
                    className="rounded p-1.5 text-[var(--text-muted)] transition hover:bg-slate-800 hover:text-[var(--text-primary)]"
                    title="Rename"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDuplicate(project.id)}
                    className="rounded p-1.5 text-[var(--text-muted)] transition hover:bg-slate-800 hover:text-[var(--text-primary)]"
                    title="Duplicate"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(project.id, project.name)}
                    className="rounded p-1.5 text-[var(--text-muted)] transition hover:bg-rose-500/15 hover:text-rose-300"
                    title="Delete"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
