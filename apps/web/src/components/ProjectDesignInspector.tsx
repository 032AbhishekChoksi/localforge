"use client";

import { useEffect, useState } from "react";
import { Code2, Sparkles, Wand2, X } from "lucide-react";
import type { DesignEditChanges, DesignSelectedElement } from "@localforge/shared";
import { apiFetch } from "@/lib/csrf-client";

const COLOR_OPTIONS = [
  { label: "Unchanged", value: "__keep__" },
  { label: "White", value: "white" },
  { label: "Slate 200", value: "slate-200" },
  { label: "Slate 400", value: "slate-400" },
  { label: "Slate 800", value: "slate-800" },
  { label: "Slate 900", value: "slate-900" },
  { label: "Sky 300", value: "sky-300" },
  { label: "Sky 500", value: "sky-500" },
  { label: "Emerald 400", value: "emerald-400" },
  { label: "Emerald 600", value: "emerald-600" },
  { label: "Amber 300", value: "amber-300" },
  { label: "Rose 400", value: "rose-400" },
  { label: "Rose 600", value: "rose-600" },
  { label: "Indigo 500", value: "indigo-500" },
];

const FONT_SIZE_OPTIONS = ["", "text-xs", "text-sm", "text-base", "text-lg", "text-xl", "text-2xl", "text-3xl", "text-4xl", "text-5xl"];
const FONT_WEIGHT_OPTIONS = ["", "font-normal", "font-medium", "font-semibold", "font-bold", "font-extrabold"];
const SPACING_OPTIONS = ["", "0", "1", "2", "3", "4", "6", "8", "10", "12"];
const BORDER_WIDTH_OPTIONS = ["", "border-0", "border", "border-2", "border-4"];
const RADIUS_OPTIONS = ["", "rounded-none", "rounded-sm", "rounded", "rounded-md", "rounded-lg", "rounded-xl", "rounded-2xl", "rounded-full"];

export function ProjectDesignInspector({
  projectId,
  element,
  onClose,
  onApplied,
  onOpenCode,
  onAskAi,
}: {
  projectId: string;
  element: DesignSelectedElement;
  onClose: () => void;
  onApplied: () => void;
  onOpenCode: (path: string, line: number) => void;
  onAskAi: (promptText: string) => void;
}) {
  const [text, setText] = useState(element.text ?? "");
  const [textColor, setTextColor] = useState("__keep__");
  const [bgColor, setBgColor] = useState("__keep__");
  const [fontSize, setFontSize] = useState("");
  const [fontWeight, setFontWeight] = useState("");
  const [padding, setPadding] = useState("");
  const [margin, setMargin] = useState("");
  const [borderWidth, setBorderWidth] = useState("");
  const [borderColor, setBorderColor] = useState("__keep__");
  const [borderRadius, setBorderRadius] = useState("");
  const [extraClasses, setExtraClasses] = useState("");
  const [aiPrompt, setAiPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setText(element.text ?? "");
    setTextColor("__keep__");
    setBgColor("__keep__");
    setFontSize("");
    setFontWeight("");
    setPadding("");
    setMargin("");
    setBorderWidth("");
    setBorderColor("__keep__");
    setBorderRadius("");
    setExtraClasses("");
    setStatus(null);
    setWarnings([]);
    setError(null);
  }, [element]);

  async function handleApply(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setStatus(null);
    setWarnings([]);

    const changes: DesignEditChanges = {};
    if (element.text !== null && text !== element.text) changes.text = text;
    if (textColor !== "__keep__") changes.textColor = textColor ? `text-${textColor}` : "";
    if (bgColor !== "__keep__") changes.bgColor = bgColor ? `bg-${bgColor}` : "";
    if (fontSize) changes.fontSize = fontSize;
    if (fontWeight) changes.fontWeight = fontWeight;
    if (padding) changes.padding = `p-${padding}`;
    if (margin) changes.margin = `m-${margin}`;
    if (borderWidth) changes.borderWidth = borderWidth;
    if (borderColor !== "__keep__") changes.borderColor = borderColor ? `border-${borderColor}` : "";
    if (borderRadius) changes.borderRadius = borderRadius;
    if (extraClasses.trim()) changes.extraClasses = extraClasses.trim();

    if (Object.keys(changes).length === 0) {
      setStatus("No visual changes selected.");
      setBusy(false);
      return;
    }

    try {
      const res = await apiFetch(`/api/projects/${projectId}/design/apply`, {
        method: "POST",
        body: JSON.stringify({
          path: element.sourceFile,
          line: element.sourceLine,
          column: element.sourceColumn,
          changes,
          commit: true,
        }),
      });
      const data = (await res.json()) as {
        changed?: boolean;
        warnings?: string[];
        commitSha?: string | null;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? "Failed to apply design edit");
        setWarnings(data.warnings ?? []);
        return;
      }
      setWarnings(data.warnings ?? []);
      setStatus(
        data.changed
          ? `Applied directly to source${data.commitSha ? ` (${data.commitSha.slice(0, 7)})` : ""} — no AI call.`
          : "Source already matches.",
      );
      if (data.changed) onApplied();
    } finally {
      setBusy(false);
    }
  }

  function handleSendToAi() {
    const req = aiPrompt.trim();
    if (!req) return;
    const context = `Update the <${element.tagName}> element at ${element.sourceFile}:${element.sourceLine}${
      element.text ? ` (current text: "${element.text.slice(0, 80)}")` : ""
    }: ${req}`;
    onAskAi(context);
    setAiPrompt("");
  }

  return (
    <aside className="flex w-72 shrink-0 flex-col border-l border-[var(--surface-border)] bg-[var(--surface-card)] text-xs">
      <div className="flex items-center justify-between border-b border-[var(--surface-border)] px-3 py-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
            <Wand2 className="h-3.5 w-3.5 text-sky-400" />
            <span>&lt;{element.tagName}&gt;</span>
          </div>
          <p className="truncate font-mono text-[10px] text-[var(--text-muted)]">
            {element.sourceFile}:{element.sourceLine}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 text-[var(--text-muted)] hover:bg-slate-800 hover:text-[var(--text-primary)]"
          aria-label="Close inspector"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <form onSubmit={(e) => void handleApply(e)} className="min-h-0 flex-1 space-y-2.5 overflow-auto p-3">
        <button
          type="button"
          onClick={() => onOpenCode(element.sourceFile, element.sourceLine)}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded border border-[var(--surface-border)] px-2 py-1 text-[11px] text-sky-300 hover:bg-slate-800"
        >
          <Code2 className="h-3 w-3" /> Open in Code
        </button>

        {element.text !== null ? (
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Text</span>
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="w-full rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2 py-1 text-xs outline-none focus:border-sky-500"
            />
          </label>
        ) : null}

        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Text color</span>
            <select
              value={textColor}
              onChange={(e) => setTextColor(e.target.value)}
              className="w-full rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-1.5 py-1 text-[11px]"
            >
              {COLOR_OPTIONS.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Background</span>
            <select
              value={bgColor}
              onChange={(e) => setBgColor(e.target.value)}
              className="w-full rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-1.5 py-1 text-[11px]"
            >
              {COLOR_OPTIONS.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Font size</span>
            <select
              value={fontSize}
              onChange={(e) => setFontSize(e.target.value)}
              className="w-full rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-1.5 py-1 text-[11px]"
            >
              {FONT_SIZE_OPTIONS.map((o) => (
                <option key={o || "keep"} value={o}>{o || "Unchanged"}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Weight</span>
            <select
              value={fontWeight}
              onChange={(e) => setFontWeight(e.target.value)}
              className="w-full rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-1.5 py-1 text-[11px]"
            >
              {FONT_WEIGHT_OPTIONS.map((o) => (
                <option key={o || "keep"} value={o}>{o || "Unchanged"}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Padding</span>
            <select
              value={padding}
              onChange={(e) => setPadding(e.target.value)}
              className="w-full rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-1.5 py-1 text-[11px]"
            >
              {SPACING_OPTIONS.map((o) => (
                <option key={o || "keep"} value={o}>{o ? `p-${o}` : "Unchanged"}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Margin</span>
            <select
              value={margin}
              onChange={(e) => setMargin(e.target.value)}
              className="w-full rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-1.5 py-1 text-[11px]"
            >
              {SPACING_OPTIONS.map((o) => (
                <option key={o || "keep"} value={o}>{o ? `m-${o}` : "Unchanged"}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Border</span>
            <select
              value={borderWidth}
              onChange={(e) => setBorderWidth(e.target.value)}
              className="w-full rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-1.5 py-1 text-[11px]"
            >
              {BORDER_WIDTH_OPTIONS.map((o) => (
                <option key={o || "keep"} value={o}>{o || "Unchanged"}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Border color</span>
            <select
              value={borderColor}
              onChange={(e) => setBorderColor(e.target.value)}
              className="w-full rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-1.5 py-1 text-[11px]"
            >
              {COLOR_OPTIONS.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
          </label>
        </div>

        <label className="block">
          <span className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Corner radius</span>
          <select
            value={borderRadius}
            onChange={(e) => setBorderRadius(e.target.value)}
            className="w-full rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-1.5 py-1 text-[11px]"
          >
            {RADIUS_OPTIONS.map((o) => (
              <option key={o || "keep"} value={o}>{o || "Unchanged"}</option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Extra Tailwind classes</span>
          <input
            type="text"
            value={extraClasses}
            onChange={(e) => setExtraClasses(e.target.value)}
            placeholder="e.g. shadow-lg tracking-tight"
            className="w-full rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2 py-1 font-mono text-[11px] outline-none focus:border-sky-500"
          />
        </label>

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded bg-sky-500 px-3 py-1.5 text-xs font-medium text-slate-950 hover:bg-sky-400 disabled:opacity-50"
        >
          {busy ? "Applying..." : "Apply visual edit"}
        </button>

        {error ? (
          <p className="rounded border border-rose-500/30 bg-rose-500/10 p-2 text-[11px] text-rose-200">{error}</p>
        ) : null}
        {status ? (
          <p className="rounded border border-emerald-500/30 bg-emerald-500/10 p-2 text-[11px] text-emerald-200">{status}</p>
        ) : null}
        {warnings.map((w, i) => (
          <p key={i} className="rounded border border-amber-500/30 bg-amber-500/10 p-2 text-[10px] text-amber-200">{w}</p>
        ))}

        <div className="border-t border-[var(--surface-border)] pt-2.5">
          <span className="mb-1 flex items-center gap-1 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
            <Sparkles className="h-3 w-3 text-sky-400" /> Complex change (Ask AI)
          </span>
          <textarea
            rows={2}
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            placeholder="e.g. Turn this into a responsive card grid..."
            className="w-full resize-none rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2 py-1 text-[11px] outline-none focus:border-sky-500"
          />
          <button
            type="button"
            disabled={!aiPrompt.trim()}
            onClick={handleSendToAi}
            className="mt-1.5 w-full rounded border border-sky-500/40 bg-sky-500/10 px-2 py-1 text-[11px] text-sky-200 hover:bg-sky-500/20 disabled:opacity-40"
          >
            Send element + request to chat
          </button>
        </div>
      </form>
    </aside>
  );
}
