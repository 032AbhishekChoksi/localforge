"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Editor, { loader, type OnMount } from "@monaco-editor/react";
import {
  FileCode2,
  FilePlus,
  Folder,
  FolderOpen,
  GitCommitHorizontal,
  Pencil,
  RefreshCw,
  Save,
  Search,
  Trash2,
} from "lucide-react";
import { apiFetch } from "@/lib/csrf-client";

// Configure Monaco to load strictly from our self-hosted origin (no external CDN)
if (typeof window !== "undefined") {
  loader.config({ paths: { vs: "/monaco/vs" } });
}

interface SearchHit {
  path: string;
  line: number;
  preview: string;
}

interface CodePanelProps {
  projectId: string;
  sandboxRunning: boolean;
  jumpTarget?: { path: string; line?: number; nonce: number } | null;
  onVersionCreated: () => void;
}

function languageForPath(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".ts") || lower.endsWith(".tsx")) return "typescript";
  if (lower.endsWith(".js") || lower.endsWith(".jsx") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) return "javascript";
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".css")) return "css";
  if (lower.endsWith(".html")) return "html";
  if (lower.endsWith(".sql")) return "sql";
  if (lower.endsWith(".md")) return "markdown";
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return "yaml";
  return "plaintext";
}

interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children: TreeNode[];
}

function buildTree(paths: string[]): TreeNode[] {
  const root: TreeNode[] = [];
  for (const fullPath of paths) {
    const parts = fullPath.split("/");
    let cursor = root;
    let accum = "";
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      accum = accum ? `${accum}/${part}` : part;
      const isDir = i < parts.length - 1;
      let existing = cursor.find((n) => n.name === part && n.isDir === isDir);
      if (!existing) {
        existing = { name: part, path: accum, isDir, children: [] };
        cursor.push(existing);
      }
      cursor = existing.children;
    }
  }
  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
    for (const n of nodes) if (n.isDir) sortNodes(n.children);
  };
  sortNodes(root);
  return root;
}

export function ProjectCodePanel({
  projectId,
  sandboxRunning,
  jumpTarget,
  onVersionCreated,
}: CodePanelProps) {
  const [files, setFiles] = useState<string[]>([]);
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set(["src", "src/app"]));
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [fileHash, setFileHash] = useState<string | null>(null);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [loadingFile, setLoadingFile] = useState(false);
  const [saving, setSaving] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [commitMsg, setCommitMsg] = useState("");
  const [unsavedBatchCount, setUnsavedBatchCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  // Search state
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchHits, setSearchHits] = useState<SearchHit[] | null>(null);

  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const pendingLineRef = useRef<number | null>(null);

  const isDirty = selectedPath !== null && content !== savedContent;

  const loadFiles = useCallback(async () => {
    if (!sandboxRunning) return;
    setLoadingFiles(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/files`, { cache: "no-store" });
      const data = (await res.json()) as { files?: string[]; error?: string };
      if (!res.ok) {
        setError(data.error ?? "Failed to list project files");
        return;
      }
      setFiles(data.files ?? []);
    } finally {
      setLoadingFiles(false);
    }
  }, [projectId, sandboxRunning]);

  const openFile = useCallback(
    async (filePath: string, line?: number) => {
      if (!sandboxRunning) return;
      setLoadingFile(true);
      setError(null);
      setNotice(null);
      setConflict(false);
      pendingLineRef.current = line ?? null;
      try {
        const encoded = filePath.split("/").map(encodeURIComponent).join("/");
        const res = await fetch(`/api/projects/${projectId}/files/${encoded}`, { cache: "no-store" });
        const data = (await res.json()) as { path?: string; content?: string; hash?: string; error?: string };
        if (!res.ok) {
          setError(data.error ?? `Failed to read ${filePath}`);
          return;
        }
        setSelectedPath(data.path ?? filePath);
        setContent(data.content ?? "");
        setSavedContent(data.content ?? "");
        setFileHash(data.hash ?? null);
        // Expand parent folders
        const parts = filePath.split("/");
        if (parts.length > 1) {
          setExpandedDirs((prev) => {
            const next = new Set(prev);
            let acc = "";
            for (let i = 0; i < parts.length - 1; i++) {
              acc = acc ? `${acc}/${parts[i]}` : parts[i]!;
              next.add(acc);
            }
            return next;
          });
        }
      } finally {
        setLoadingFile(false);
      }
    },
    [projectId, sandboxRunning],
  );

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  // Handle jump from Design Mode ("Open in Code")
  useEffect(() => {
    if (jumpTarget?.path && sandboxRunning) {
      void openFile(jumpTarget.path, jumpTarget.line);
    }
  }, [jumpTarget, sandboxRunning, openFile]);

  // Reveal line once content loads or editor mounts
  useEffect(() => {
    const line = pendingLineRef.current;
    if (line && editorRef.current && !loadingFile) {
      editorRef.current.revealLineInCenter(line);
      editorRef.current.setPosition({ lineNumber: line, column: 1 });
      editorRef.current.focus();
      pendingLineRef.current = null;
    }
  }, [loadingFile, selectedPath]);

  const handleSave = useCallback(async () => {
    if (!selectedPath || saving || !isDirty) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    setConflict(false);
    try {
      const encoded = selectedPath.split("/").map(encodeURIComponent).join("/");
      const res = await apiFetch(`/api/projects/${projectId}/files/${encoded}`, {
        method: "PUT",
        body: JSON.stringify({
          content,
          ...(fileHash ? { expectedHash: fileHash } : {}),
        }),
      });
      const data = (await res.json()) as { hash?: string; error?: string; code?: string };
      if (res.status === 409) {
        setConflict(true);
        setError(data.error ?? "File was modified externally. Reload before saving.");
        return;
      }
      if (!res.ok) {
        setError(data.error ?? "Failed to save file");
        return;
      }
      setSavedContent(content);
      setFileHash(data.hash ?? null);
      setUnsavedBatchCount((c) => c + 1);
      setNotice(`Saved ${selectedPath} — preview hot-reloading.`);
    } finally {
      setSaving(false);
    }
  }, [selectedPath, saving, isDirty, projectId, content, fileHash]);

  async function handleCommitBatch() {
    setCommitting(true);
    setError(null);
    setNotice(null);
    try {
      const message = commitMsg.trim() || "Manual code edits";
      const res = await apiFetch(`/api/projects/${projectId}/files/commit`, {
        method: "POST",
        body: JSON.stringify({ message }),
      });
      const data = (await res.json()) as { changed?: boolean; commitSha?: string; error?: string };
      if (!res.ok) {
        setError(data.error ?? "Failed to commit edits");
        return;
      }
      if (!data.changed) {
        setNotice("No uncommitted workspace changes.");
      } else {
        setNotice(`Committed ${data.commitSha?.slice(0, 7) ?? ""}`);
        setCommitMsg("");
        setUnsavedBatchCount(0);
        onVersionCreated();
      }
    } finally {
      setCommitting(false);
    }
  }

  async function handleCreateFile() {
    const raw = window.prompt("New file path (relative to project root, e.g. src/components/Banner.tsx):");
    const trimmed = raw?.trim();
    if (!trimmed) return;
    setError(null);
    const encoded = trimmed.split("/").map(encodeURIComponent).join("/");
    const res = await apiFetch(`/api/projects/${projectId}/files/${encoded}`, {
      method: "PUT",
      body: JSON.stringify({ content: "" }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setError(data.error ?? "Failed to create file");
      return;
    }
    await loadFiles();
    await openFile(trimmed);
    setUnsavedBatchCount((c) => c + 1);
  }

  async function handleRenameFile(targetPath: string) {
    const next = window.prompt("Rename / move file to:", targetPath)?.trim();
    if (!next || next === targetPath) return;
    setError(null);
    const res = await apiFetch(`/api/projects/${projectId}/files/rename`, {
      method: "POST",
      body: JSON.stringify({ from: targetPath, to: next }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setError(data.error ?? "Failed to rename file");
      return;
    }
    await loadFiles();
    if (selectedPath === targetPath) setSelectedPath(next);
    setUnsavedBatchCount((c) => c + 1);
    setNotice(`Renamed ${targetPath} → ${next}`);
  }

  async function handleDeleteFile(targetPath: string) {
    if (!window.confirm(`Delete ${targetPath}?`)) return;
    setError(null);
    const encoded = targetPath.split("/").map(encodeURIComponent).join("/");
    const res = await apiFetch(`/api/projects/${projectId}/files/${encoded}`, {
      method: "DELETE",
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setError(data.error ?? "Failed to delete file");
      return;
    }
    if (selectedPath === targetPath) {
      setSelectedPath(null);
      setContent("");
      setSavedContent("");
      setFileHash(null);
    }
    await loadFiles();
    setUnsavedBatchCount((c) => c + 1);
    setNotice(`Deleted ${targetPath}`);
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) {
      setSearchHits(null);
      return;
    }
    setSearching(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/projects/${projectId}/files/search`, {
        method: "POST",
        body: JSON.stringify({ query: q, maxResults: 40 }),
      });
      const data = (await res.json()) as { hits?: SearchHit[]; error?: string };
      if (!res.ok) {
        setError(data.error ?? "Search failed");
        return;
      }
      setSearchHits(data.hits ?? []);
    } finally {
      setSearching(false);
    }
  }

  const handleEditorMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      void handleSave();
    });
    if (pendingLineRef.current) {
      editor.revealLineInCenter(pendingLineRef.current);
      editor.setPosition({ lineNumber: pendingLineRef.current, column: 1 });
      pendingLineRef.current = null;
    }
  };

  const tree = useMemo(() => buildTree(files), [files]);

  const renderNodes = (nodes: TreeNode[], depth = 0) =>
    nodes.map((node) => {
      if (node.isDir) {
        const expanded = expandedDirs.has(node.path);
        return (
          <div key={node.path}>
            <button
              type="button"
              onClick={() =>
                setExpandedDirs((prev) => {
                  const next = new Set(prev);
                  if (next.has(node.path)) next.delete(node.path);
                  else next.add(node.path);
                  return next;
                })
              }
              style={{ paddingLeft: `${8 + depth * 12}px` }}
              className="flex w-full items-center gap-1.5 py-1 pr-2 text-left text-xs text-slate-300 hover:bg-slate-800/60"
            >
              {expanded ? (
                <FolderOpen className="h-3.5 w-3.5 shrink-0 text-sky-400" />
              ) : (
                <Folder className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              )}
              <span className="truncate">{node.name}</span>
            </button>
            {expanded ? renderNodes(node.children, depth + 1) : null}
          </div>
        );
      }

      const active = selectedPath === node.path;
      return (
        <div
          key={node.path}
          style={{ paddingLeft: `${12 + depth * 12}px` }}
          className={`group flex items-center justify-between gap-1 py-1 pr-1.5 text-xs ${active ? "bg-sky-500/20 text-sky-200" : "text-slate-300 hover:bg-slate-800/60"}`}
        >
          <button
            type="button"
            onClick={() => void openFile(node.path)}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          >
            <FileCode2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="truncate">{node.name}</span>
          </button>
          <div className="hidden items-center gap-0.5 group-hover:flex">
            <button
              type="button"
              onClick={() => void handleRenameFile(node.path)}
              className="rounded p-0.5 text-slate-400 hover:text-sky-300"
              title="Rename file"
            >
              <Pencil className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => void handleDeleteFile(node.path)}
              className="rounded p-0.5 text-slate-400 hover:text-rose-300"
              title="Delete file"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </div>
      );
    });

  if (!sandboxRunning) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
        <p className="text-sm font-medium text-[var(--text-primary)]">Sandbox is stopped</p>
        <p className="mt-1 max-w-sm text-xs text-[var(--text-muted)]">
          Start the preview sandbox to browse, search, and edit project source files in Monaco Editor.
        </p>
      </div>
    );
  }

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[240px_1fr]">
      {/* File explorer + Search sidebar */}
      <div className="flex min-h-0 flex-col border-r border-[var(--surface-border)] bg-[var(--surface-card)]">
        <div className="flex items-center justify-between border-b border-[var(--surface-border)] px-2.5 py-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Files
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void handleCreateFile()}
              className="rounded p-1 text-[var(--text-muted)] hover:bg-slate-800 hover:text-[var(--text-primary)]"
              title="New file"
            >
              <FilePlus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void loadFiles()}
              className="rounded p-1 text-[var(--text-muted)] hover:bg-slate-800 hover:text-[var(--text-primary)]"
              title="Refresh files"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingFiles ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        <form onSubmit={(e) => void handleSearch(e)} className="border-b border-[var(--surface-border)] p-2">
          <div className="flex items-center gap-1 rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2 py-1">
            <Search className="h-3 w-3 text-[var(--text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (!e.target.value.trim()) setSearchHits(null);
              }}
              placeholder="Search code..."
              className="w-full bg-transparent text-[11px] text-[var(--text-primary)] outline-none"
            />
          </div>
        </form>

        <div className="min-h-0 flex-1 overflow-auto py-1">
          {searchHits !== null ? (
            <div className="px-1">
              <div className="flex items-center justify-between px-2 py-1 text-[10px] text-[var(--text-muted)]">
                <span>{searching ? "Searching..." : `${searchHits.length} results`}</span>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setSearchHits(null);
                  }}
                  className="text-sky-400 hover:underline"
                >
                  Clear
                </button>
              </div>
              {searchHits.map((h, i) => (
                <button
                  key={`${h.path}:${h.line}:${i}`}
                  type="button"
                  onClick={() => void openFile(h.path, h.line)}
                  className="block w-full rounded px-2 py-1 text-left text-[11px] hover:bg-slate-800/70"
                >
                  <div className="truncate font-mono text-sky-300">
                    {h.path}:{h.line}
                  </div>
                  <div className="truncate text-[10px] text-slate-400">{h.preview.trim()}</div>
                </button>
              ))}
            </div>
          ) : tree.length === 0 ? (
            <p className="px-3 py-4 text-xs text-[var(--text-muted)]">
              {loadingFiles ? "Loading files..." : "No files found."}
            </p>
          ) : (
            renderNodes(tree)
          )}
        </div>
      </div>

      {/* Editor column */}
      <div className="flex min-h-0 flex-col bg-[#1e1e1e]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-1.5">
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <span className="truncate font-mono text-[var(--text-primary)]">
              {selectedPath ?? "Select a file"}
            </span>
            {isDirty ? (
              <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                Unsaved
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!isDirty || saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1 rounded bg-sky-500 px-2.5 py-1 text-[11px] font-medium text-slate-950 hover:bg-sky-400 disabled:opacity-40"
            >
              <Save className="h-3 w-3" /> {saving ? "Saving..." : "Save"}
            </button>
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={commitMsg}
                onChange={(e) => setCommitMsg(e.target.value)}
                placeholder="Commit message..."
                className="w-36 rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2 py-1 text-[11px] text-[var(--text-primary)] outline-none focus:border-sky-500"
              />
              <button
                type="button"
                disabled={committing}
                onClick={() => void handleCommitBatch()}
                className="inline-flex items-center gap-1 rounded border border-[var(--surface-border)] bg-slate-800 px-2 py-1 text-[11px] text-[var(--text-primary)] hover:bg-slate-700 disabled:opacity-50"
                title="Commit manual edits as a Git version"
              >
                <GitCommitHorizontal className="h-3 w-3" />
                {committing ? "Committing..." : unsavedBatchCount > 0 ? `Commit (${unsavedBatchCount})` : "Commit"}
              </button>
            </div>
          </div>
        </div>

        {error ? (
          <div className="flex items-center justify-between gap-2 border-b border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200">
            <span>{error}</span>
            {conflict && selectedPath ? (
              <button
                type="button"
                onClick={() => void openFile(selectedPath)}
                className="shrink-0 rounded border border-rose-400/50 px-2 py-0.5 text-[11px] hover:bg-rose-500/20"
              >
                Reload latest
              </button>
            ) : null}
          </div>
        ) : null}

        {notice ? (
          <div className="border-b border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[11px] text-emerald-200">
            {notice}
          </div>
        ) : null}

        <div className="min-h-0 flex-1">
          {selectedPath ? (
            loadingFile ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                Loading {selectedPath}...
              </div>
            ) : (
              <Editor
                height="100%"
                theme="vs-dark"
                path={selectedPath}
                language={languageForPath(selectedPath)}
                value={content}
                onChange={(val) => setContent(val ?? "")}
                onMount={handleEditorMount}
                options={{
                  minimap: { enabled: false },
                  fontSize: 13,
                  tabSize: 2,
                  automaticLayout: true,
                  wordWrap: "on",
                  scrollBeyondLastLine: false,
                }}
              />
            )
          ) : (
            <div className="flex h-full flex-col items-center justify-center p-6 text-center text-xs text-slate-400">
              <p>Choose a file from the explorer or search results to edit it.</p>
              <p className="mt-1 text-[11px] text-slate-500">
                Tip: press Ctrl/Cmd+S to save directly to the sandbox with hot reload.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
