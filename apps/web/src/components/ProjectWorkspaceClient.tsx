"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Database,
  ExternalLink,
  GitBranch,
  GitCompareArrows,
  History,
  ImagePlus,
  KeyRound,
  Monitor,
  MousePointerClick,
  Play,
  RefreshCw,
  Rocket,
  RotateCcw,
  Send,
  Smartphone,
  Square,
  Tablet,
  Terminal,
  X,
  XCircle,
} from "lucide-react";
import {
  designSelectedElementSchema,
  type ChatAttachment,
  type ChatMode,
  type DesignSelectedElement,
  type RunEvent,
  type RunStatus,
  type SandboxStatus,
} from "@localforge/shared";
import { apiFetch } from "@/lib/csrf-client";
import { ProjectCodePanel } from "./ProjectCodePanel";
import { ProjectDatabasePanel } from "./ProjectDatabasePanel";
import { ProjectDesignInspector } from "./ProjectDesignInspector";
import { ProjectDiffModal } from "./ProjectDiffModal";
import { ProjectEnvPanel } from "./ProjectEnvPanel";
import { ProjectGitHubPanel } from "./ProjectGitHubPanel";
import { ProjectReleasesPanel } from "./ProjectReleasesPanel";

interface WorkspaceProps {
  project: { id: string; name: string; slug: string; status: string };
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  contentJson: { text: string };
  createdAt: string;
}

interface VersionRow {
  id: string;
  commitSha: string;
  verified: boolean;
  summary: string;
  createdAt: string;
}

type ViewportMode = "desktop" | "tablet" | "phone";

const TERMINAL_STATUSES = new Set<RunStatus>(["succeeded", "failed", "cancelled"]);

export function ProjectWorkspaceClient({ project }: WorkspaceProps) {
  const [sandbox, setSandbox] = useState<SandboxStatus | null>(null);
  const [previewOrigin, setPreviewOrigin] = useState<string | null>(null);
  const [previewAuthUrl, setPreviewAuthUrl] = useState<string | null>(null);
  const [routeInput, setRouteInput] = useState("/");
  const [iframeSrc, setIframeSrc] = useState<string | null>(null);
  const [viewport, setViewport] = useState<ViewportMode>("desktop");
  const [activeTab, setActiveTab] = useState<"preview" | "code" | "versions" | "database" | "env" | "releases" | "github">("preview");
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [designMode, setDesignMode] = useState(false);
  const [selectedElement, setSelectedElement] = useState<DesignSelectedElement | null>(null);
  const [diffVersionId, setDiffVersionId] = useState<string | null>(null);
  const [codeJumpTarget, setCodeJumpTarget] = useState<{ path: string; line?: number; nonce: number } | null>(null);
  const [previewErrors, setPreviewErrors] = useState<string[]>([]);
  const [logsOpen, setLogsOpen] = useState(false);
  const [logs, setLogs] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  // Chat / agent state
  const [chatId, setChatId] = useState<string | null>(null);
  const [chatMode, setChatMode] = useState<ChatMode>("build");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [promptInput, setPromptInput] = useState("");
  const [sending, setSending] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [runStatus, setRunStatus] = useState<RunStatus | null>(null);
  const [runEvents, setRunEvents] = useState<RunEvent[]>([]);
  const [pendingPlan, setPendingPlan] = useState<string | null>(null);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const [answerInput, setAnswerInput] = useState("");
  const [versions, setVersions] = useState<VersionRow[]>([]);
  const esRef = useRef<EventSource | null>(null);

  const loadVersions = useCallback(async () => {
    const res = await fetch(`/api/projects/${project.id}/versions`, { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { versions?: VersionRow[] };
    if (Array.isArray(data.versions)) setVersions(data.versions);
  }, [project.id]);

  // Initial load: preview status, chats, versions
  useEffect(() => {
    let active = true;
    fetch(`/api/projects/${project.id}/preview`, { cache: "no-store" })
      .then((r) => r.json())
      .then((data: { sandbox?: SandboxStatus; previewUrl?: string; previewOrigin?: string }) => {
        if (!active || !data.sandbox) return;
        setSandbox(data.sandbox);
        if (data.previewOrigin) setPreviewOrigin(data.previewOrigin);
        if (data.previewUrl) {
          setPreviewAuthUrl(data.previewUrl);
          if (data.sandbox.running) setIframeSrc(data.previewUrl);
        }
      })
      .catch(() => undefined);

    fetch(`/api/projects/${project.id}/chats`, { cache: "no-store" })
      .then((r) => r.json())
      .then(async (data: { chats?: Array<{ id: string; mode: ChatMode }> }) => {
        if (!active || !data.chats || data.chats.length === 0) return;
        const first = data.chats[0]!;
        setChatId(first.id);
        setChatMode(first.mode);
        const msgRes = await fetch(`/api/chats/${first.id}/messages`, { cache: "no-store" });
        if (!msgRes.ok) return;
        const msgData = (await msgRes.json()) as {
          messages?: ChatMessage[];
          runs?: Array<{ id: string; status: RunStatus; pendingPlan?: string | null; pendingQuestion?: string | null }>;
        };
        if (!active) return;
        if (msgData.messages) setMessages(msgData.messages);
        const latest = msgData.runs?.[0];
        if (latest && !TERMINAL_STATUSES.has(latest.status)) {
          setActiveRunId(latest.id);
          setRunStatus(latest.status);
          setPendingPlan(latest.pendingPlan ?? null);
          setPendingQuestion(latest.pendingQuestion ?? null);
        }
      })
      .catch(() => undefined);

    void loadVersions();
    return () => {
      active = false;
    };
  }, [project.id, loadVersions]);

  // Connect resumable SSE stream for active run
  useEffect(() => {
    if (!activeRunId) return;
    if (esRef.current) esRef.current.close();
    const es = new EventSource(`/api/runs/${activeRunId}/events`);
    esRef.current = es;

    const handleEvent = (ev: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(ev.data) as RunEvent;
        setRunEvents((prev) => (prev.some((p) => p.seq === parsed.seq) ? prev : [...prev, parsed]));
        if (parsed.type === "run.status") {
          const st = parsed.payload.status as RunStatus | undefined;
          if (st) setRunStatus(st);
          if (parsed.payload.reason === "plan" && typeof parsed.payload.plan === "string") {
            setPendingPlan(parsed.payload.plan);
          } else if (parsed.payload.reason === "question" && typeof parsed.payload.question === "string") {
            setPendingQuestion(parsed.payload.question);
          } else if (st === "building") {
            setPendingPlan(null);
            setPendingQuestion(null);
          }
          if (st && TERMINAL_STATUSES.has(st)) {
            es.close();
            void loadVersions();
            if (chatId) {
              fetch(`/api/chats/${chatId}/messages`, { cache: "no-store" })
                .then((r) => r.json())
                .then((d: { messages?: ChatMessage[] }) => {
                  if (d.messages) setMessages(d.messages);
                })
                .catch(() => undefined);
            }
          }
        }
      } catch {
        // ignore malformed event
      }
    };

    const eventTypes = [
      "run.status",
      "plan.created",
      "task.updated",
      "message.delta",
      "tool.started",
      "tool.finished",
      "file.changed",
      "command.output",
      "verification.result",
      "preview.ready",
      "run.completed",
      "run.failed",
    ];
    for (const type of eventTypes) es.addEventListener(type, handleEvent);
    return () => {
      es.close();
      esRef.current = null;
    };
  }, [activeRunId, chatId, loadVersions]);

  // Poll preview logs when open & running
  useEffect(() => {
    if (!sandbox?.running || !logsOpen) return;
    let active = true;
    const poll = () => {
      fetch(`/api/projects/${project.id}/preview/logs?tail=200`, { cache: "no-store" })
        .then((r) => r.json())
        .then((data: { lines?: string[] }) => {
          if (active && Array.isArray(data.lines)) setLogs(data.lines);
        })
        .catch(() => undefined);
    };
    poll();
    const id = setInterval(poll, 3_000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [project.id, sandbox?.running, logsOpen]);

  // Exact-origin postMessage listener for Design Mode & preview browser errors (section 8.5)
  useEffect(() => {
    if (!previewOrigin) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== previewOrigin) return;
      if (iframeRef.current && event.source !== iframeRef.current.contentWindow) return;
      const data = event.data as { type?: string; element?: unknown; message?: unknown } | null;
      if (!data || typeof data.type !== "string") return;

      if (data.type === "lf:preview:ready" && designMode) {
        iframeRef.current?.contentWindow?.postMessage(
          { type: "lf:design:toggle", enabled: true },
          previewOrigin,
        );
      } else if (data.type === "lf:design:selected") {
        const parsed = designSelectedElementSchema.safeParse(data.element);
        if (parsed.success) {
          setSelectedElement(parsed.data);
        }
      } else if (data.type === "lf:preview:error" && typeof data.message === "string") {
        const msg = data.message.slice(0, 1000);
        setPreviewErrors((prev) => (prev.includes(msg) ? prev : [...prev.slice(-9), msg]));
        void apiFetch(`/api/projects/${project.id}/browser-errors`, {
          method: "POST",
          body: JSON.stringify({ message: msg }),
        }).catch(() => undefined);
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [previewOrigin, designMode, project.id]);

  // Notify preview iframe when design mode toggles
  useEffect(() => {
    if (!previewOrigin || !iframeRef.current?.contentWindow) return;
    iframeRef.current.contentWindow.postMessage(
      { type: "lf:design:toggle", enabled: designMode },
      previewOrigin,
    );
    if (!designMode) setSelectedElement(null);
  }, [designMode, previewOrigin]);

  async function handleStartPreview() {
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch(`/api/projects/${project.id}/preview`, { method: "POST" });
      const data = (await res.json()) as {
        sandbox?: SandboxStatus;
        previewUrl?: string;
        previewOrigin?: string;
        error?: string;
      };
      if (!res.ok || !data.sandbox) {
        setError(data.error ?? "Failed to start preview sandbox");
        return;
      }
      setSandbox(data.sandbox);
      setPreviewOrigin(data.previewOrigin ?? null);
      setPreviewAuthUrl(data.previewUrl ?? null);
      setIframeSrc(data.previewUrl ?? null);
    } finally {
      setBusy(false);
    }
  }

  async function handleStopPreview() {
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch(`/api/projects/${project.id}/preview`, { method: "DELETE" });
      const data = (await res.json()) as { sandbox?: SandboxStatus; error?: string };
      if (!res.ok || !data.sandbox) {
        setError(data.error ?? "Failed to stop preview sandbox");
        return;
      }
      setSandbox(data.sandbox);
      setIframeSrc(null);
      setPreviewAuthUrl(null);
    } finally {
      setBusy(false);
    }
  }

  async function handleSendPrompt(e: React.FormEvent) {
    e.preventDefault();
    const content = promptInput.trim();
    if (!content) return;
    setError(null);
    setSending(true);
    try {
      let currentChatId = chatId;
      if (!currentChatId) {
        const cRes = await apiFetch(`/api/projects/${project.id}/chats`, {
          method: "POST",
          body: JSON.stringify({ title: content.slice(0, 60), mode: chatMode }),
        });
        const cData = (await cRes.json()) as { chat?: { id: string }; error?: string };
        if (!cRes.ok || !cData.chat) {
          setError(cData.error ?? "Failed to create chat");
          return;
        }
        currentChatId = cData.chat.id;
        setChatId(currentChatId);
      }

      const res = await apiFetch(`/api/chats/${currentChatId}/messages`, {
        method: "POST",
        body: JSON.stringify({
          content,
          mode: chatMode,
          ...(attachments.length > 0 ? { attachments } : {}),
        }),
      });
      const data = (await res.json()) as { messageId?: string; runId?: string; error?: string };
      if (!res.ok || !data.runId) {
        setError(data.error ?? "Failed to send message");
        return;
      }
      setMessages((prev) => [
        ...prev,
        { id: data.messageId ?? crypto.randomUUID(), role: "user", contentJson: { text: content }, createdAt: new Date().toISOString() },
      ]);
      setPromptInput("");
      setAttachments([]);
      setRunEvents([]);
      setRunStatus("queued");
      setActiveRunId(data.runId);
    } finally {
      setSending(false);
    }
  }

  function handleAttachImages(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []).slice(0, 3 - attachments.length);
    for (const file of files) {
      if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
        setError("Only PNG, JPEG, or WebP reference images are supported.");
        continue;
      }
      if (file.size > 2 * 1024 * 1024) {
        setError(`${file.name} exceeds the 2MB image limit.`);
        continue;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          setAttachments((prev) => [
            ...prev.slice(0, 2),
            {
              name: file.name,
              mimeType: file.type as "image/png" | "image/jpeg" | "image/webp",
              dataUrl: reader.result as string,
            },
          ]);
        }
      };
      reader.readAsDataURL(file);
    }
    e.target.value = "";
  }

  async function handleRunControl(action: "cancel" | "approve" | "answer", payload?: Record<string, unknown>) {
    if (!activeRunId) return;
    const res = await apiFetch(`/api/runs/${activeRunId}/${action}`, {
      method: "POST",
      body: JSON.stringify(payload ?? {}),
    });
    if (res.ok && action === "cancel") {
      setRunStatus("cancelled");
    }
    if (res.ok && action === "answer") {
      setAnswerInput("");
      setPendingQuestion(null);
    }
  }

  async function handleRestore(versionId: string) {
    setError(null);
    const res = await apiFetch(`/api/versions/${versionId}/restore`, { method: "POST" });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setError(data.error ?? "Failed to restore version");
      return;
    }
    await loadVersions();
  }

  const widthStyle =
    viewport === "phone" ? "w-[390px]" : viewport === "tablet" ? "w-[768px]" : "w-full";

  const isRunning = runStatus !== null && !TERMINAL_STATUSES.has(runStatus);

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col">
      {/* Top workspace bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--surface-border)] bg-[var(--surface-card)] px-4 py-2">
        <div className="flex items-center gap-3">
          <div>
            <h1 className="text-sm font-semibold text-[var(--text-primary)]">{project.name}</h1>
            <p className="font-mono text-[11px] text-[var(--text-muted)]">{project.id}</p>
          </div>
          {sandbox?.running ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleStopPreview()}
              className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
            >
              <Square className="h-3 w-3" /> Stop
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleStartPreview()}
              className="inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-2.5 py-1 text-xs font-medium text-slate-950 hover:bg-sky-400 disabled:opacity-50"
            >
              <Play className="h-3 w-3" /> {busy ? "Starting..." : "Start preview"}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setActiveTab("preview")}
            className={`rounded-md px-2.5 py-1 text-xs font-medium ${activeTab === "preview" ? "bg-sky-500/20 text-sky-300" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"}`}
          >
            Preview
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("code")}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${activeTab === "code" ? "bg-sky-500/20 text-sky-300" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"}`}
          >
            <Code2 className="h-3 w-3" /> Code
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab("versions");
              void loadVersions();
            }}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${activeTab === "versions" ? "bg-sky-500/20 text-sky-300" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"}`}
          >
            <History className="h-3 w-3" /> Versions ({versions.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("database")}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${activeTab === "database" ? "bg-sky-500/20 text-sky-300" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"}`}
          >
            <Database className="h-3 w-3" /> Database
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("env")}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${activeTab === "env" ? "bg-sky-500/20 text-sky-300" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"}`}
          >
            <KeyRound className="h-3 w-3" /> Env
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab("releases");
              void loadVersions();
            }}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${activeTab === "releases" ? "bg-sky-500/20 text-sky-300" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"}`}
          >
            <Rocket className="h-3 w-3" /> Releases
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("github")}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${activeTab === "github" ? "bg-sky-500/20 text-sky-300" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"}`}
          >
            <GitBranch className="h-3 w-3" /> GitHub
          </button>
          <button
            type="button"
            onClick={() => setLogsOpen((v) => !v)}
            className={`ml-2 inline-flex items-center gap-1 rounded border border-[var(--surface-border)] px-2 py-1 text-xs ${logsOpen ? "bg-slate-800 text-[var(--text-primary)]" : "text-[var(--text-muted)]"}`}
          >
            <Terminal className="h-3 w-3" /> Logs
          </button>
        </div>
      </div>

      {sandbox?.warning ? (
        <div className="flex items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>{sandbox.warning}</span>
        </div>
      ) : null}

      {error ? (
        <div className="border-b border-rose-500/30 bg-rose-500/10 px-4 py-1.5 text-xs text-rose-200">
          {error}
        </div>
      ) : null}

      {/* Main split panels: Chat (left) + Preview/Versions (right) */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[380px_1fr]">
        {/* Chat panel */}
        <aside className="flex min-h-0 flex-col border-r border-[var(--surface-border)] bg-[var(--surface-card)]">
          <div className="flex items-center justify-between border-b border-[var(--surface-border)] px-3 py-2 text-xs">
            <div className="inline-flex rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] p-0.5">
              {(["build", "plan"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setChatMode(m)}
                  className={`rounded px-2 py-0.5 capitalize ${chatMode === m ? "bg-sky-500/20 text-sky-300" : "text-[var(--text-muted)]"}`}
                >
                  {m}
                </button>
              ))}
            </div>
            {runStatus ? (
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10px] uppercase text-[var(--text-muted)]">{runStatus}</span>
                {isRunning ? (
                  <button
                    type="button"
                    onClick={() => void handleRunControl("cancel")}
                    className="rounded border border-rose-500/40 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-rose-500/15"
                  >
                    Stop
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="flex-1 space-y-3 overflow-auto p-3 text-xs">
            {messages.length === 0 ? (
              <p className="text-[var(--text-muted)]">
                Describe the web app you want to build. Switch to <strong>Plan</strong> mode to approve the plan before code changes run.
              </p>
            ) : null}

            {messages.map((m) => (
              <div
                key={m.id}
                className={`rounded-lg p-2.5 ${m.role === "user" ? "ml-6 bg-sky-500/15 text-sky-100" : "mr-2 border border-[var(--surface-border)] bg-[var(--surface-canvas)] text-slate-200"}`}
              >
                <p className="mb-1 font-mono text-[10px] uppercase text-[var(--text-muted)]">{m.role}</p>
                <p className="whitespace-pre-wrap">{m.contentJson.text}</p>
              </div>
            ))}

            {pendingPlan ? (
              <div className="rounded-lg border border-sky-500/40 bg-sky-500/10 p-3 text-sky-100">
                <p className="mb-1 font-semibold">Plan awaiting approval</p>
                <p className="whitespace-pre-wrap text-[11px]">{pendingPlan}</p>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleRunControl("approve", { approved: true })}
                    className="rounded bg-sky-500 px-2.5 py-1 text-[11px] font-medium text-slate-950"
                  >
                    Approve & build
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRunControl("cancel")}
                    className="rounded border border-rose-500/40 px-2.5 py-1 text-[11px] text-rose-200"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : null}

            {pendingQuestion ? (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-amber-100">
                <p className="mb-1 font-semibold">Agent question</p>
                <p className="text-[11px]">{pendingQuestion}</p>
                <div className="mt-2 flex gap-1.5">
                  <input
                    type="text"
                    value={answerInput}
                    onChange={(e) => setAnswerInput(e.target.value)}
                    placeholder="Type answer..."
                    className="flex-1 rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2 py-1 text-[11px]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleRunControl("answer", { answer: answerInput })}
                    className="rounded bg-amber-400 px-2 py-1 text-[11px] font-medium text-slate-950"
                  >
                    Send
                  </button>
                </div>
              </div>
            ) : null}

            {runEvents.length > 0 ? (
              <div className="space-y-1 rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] p-2 font-mono text-[10px] text-slate-400">
                {runEvents.slice(-20).map((ev) => (
                  <div key={ev.id} className="truncate">
                    <span className="text-sky-400">{ev.type}</span>{" "}
                    {typeof ev.payload.name === "string" ? ev.payload.name : ""}
                    {typeof ev.payload.path === "string" ? ` ${ev.payload.path}` : ""}
                    {typeof ev.payload.step === "string" ? ` ${ev.payload.step} (${ev.payload.ok ? "ok" : "fail"})` : ""}
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <form onSubmit={(e) => void handleSendPrompt(e)} className="border-t border-[var(--surface-border)] p-3">
            {attachments.length > 0 ? (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {attachments.map((att, idx) => (
                  <div
                    key={`${att.name}-${idx}`}
                    className="inline-flex items-center gap-1 rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2 py-0.5 text-[10px] text-slate-300"
                  >
                    <span className="max-w-[120px] truncate">{att.name}</span>
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-slate-400 hover:text-rose-300"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            <div className="flex gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                className="hidden"
                onChange={handleAttachImages}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={attachments.length >= 3}
                className="self-end rounded-md border border-[var(--surface-border)] p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-40"
                title="Attach design reference image (PNG/JPEG/WebP, max 3)"
              >
                <ImagePlus className="h-4 w-4" />
              </button>
              <textarea
                rows={2}
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                placeholder="Ask LocalForge to build or update your web app..."
                className="flex-1 resize-none rounded-md border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-sky-500"
              />
              <button
                type="submit"
                disabled={sending || !promptInput.trim()}
                className="self-end rounded-md bg-sky-500 p-2 text-slate-950 hover:bg-sky-400 disabled:opacity-50"
                title="Send message"
              >
                <Send className="h-4 w-4" />
              </button>
            </div>
          </form>
        </aside>

        {/* Right panel: Preview or Versions */}
        <section className="flex min-h-0 flex-col bg-[#070a0d]">
          {activeTab === "preview" ? (
            <>
              <div className="flex items-center justify-between gap-2 border-b border-[var(--surface-border)] bg-[var(--surface-card)]/60 px-3 py-1.5">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!previewOrigin) return;
                    const clean = routeInput.startsWith("/") ? routeInput : `/${routeInput}`;
                    setIframeSrc(`${previewOrigin}${clean}`);
                  }}
                  className="flex flex-1 items-center gap-1.5"
                >
                  <input
                    type="text"
                    value={routeInput}
                    onChange={(e) => setRouteInput(e.target.value)}
                    className="w-full max-w-xs rounded border border-[var(--surface-border)] bg-[var(--surface-canvas)] px-2 py-1 font-mono text-[11px] text-[var(--text-primary)] outline-none focus:border-sky-500"
                  />
                  <button
                    type="button"
                    disabled={!sandbox?.running}
                    onClick={() => {
                      if (!previewAuthUrl && !previewOrigin) return;
                      const target = previewOrigin
                        ? `${previewOrigin}${routeInput.startsWith("/") ? routeInput : `/${routeInput}`}`
                        : previewAuthUrl;
                      setIframeSrc(null);
                      setTimeout(() => setIframeSrc(target), 50);
                    }}
                    className="rounded border border-[var(--surface-border)] p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-40"
                    title="Reload"
                  >
                    <RefreshCw className="h-3 w-3" />
                  </button>
                  {previewAuthUrl ? (
                    <a
                      href={previewAuthUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded border border-[var(--surface-border)] p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      title="Open in new tab"
                    >
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : null}
                </form>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={!sandbox?.running}
                    onClick={() => setDesignMode((v) => !v)}
                    className={`mr-1 inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium disabled:opacity-40 ${
                      designMode
                        ? "border-sky-500/60 bg-sky-500/20 text-sky-200"
                        : "border-[var(--surface-border)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                    title="Toggle visual Design Mode"
                  >
                    <MousePointerClick className="h-3 w-3" /> Design
                  </button>
                  <button type="button" onClick={() => setViewport("phone")} className={`rounded p-1 ${viewport === "phone" ? "bg-sky-500/20 text-sky-300" : "text-[var(--text-muted)]"}`} title="Phone">
                    <Smartphone className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" onClick={() => setViewport("tablet")} className={`rounded p-1 ${viewport === "tablet" ? "bg-sky-500/20 text-sky-300" : "text-[var(--text-muted)]"}`} title="Tablet">
                    <Tablet className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" onClick={() => setViewport("desktop")} className={`rounded p-1 ${viewport === "desktop" ? "bg-sky-500/20 text-sky-300" : "text-[var(--text-muted)]"}`} title="Desktop">
                    <Monitor className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              {previewErrors.length > 0 ? (
                <div className="flex items-center justify-between gap-2 border-b border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-200">
                  <span className="truncate font-mono">{previewErrors[previewErrors.length - 1]}</span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const latest = previewErrors[previewErrors.length - 1] ?? "";
                        setPromptInput(`Fix this preview browser error:\n${latest}`);
                        setPreviewErrors([]);
                      }}
                      className="rounded bg-rose-500 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-400"
                    >
                      Fix this error
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewErrors([])}
                      className="rounded border border-rose-400/40 px-1.5 py-0.5 text-[10px]"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              ) : null}
              <div className="flex min-h-0 flex-1 overflow-hidden">
                <div className="flex flex-1 justify-center overflow-auto p-3">
                  {iframeSrc ? (
                    <iframe
                      ref={iframeRef}
                      src={iframeSrc}
                      title={`${project.name} preview`}
                      sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                      className={`h-full min-h-[380px] rounded-lg border border-[var(--surface-border)] bg-white shadow-2xl transition-all ${widthStyle}`}
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center rounded-lg border border-dashed border-[var(--surface-border)] text-center">
                      <p className="text-sm font-medium text-[var(--text-primary)]">Preview is stopped</p>
                      <p className="mt-1 max-w-sm text-xs text-[var(--text-muted)]">
                        Click Start preview or send a prompt in chat to launch the isolated sandbox.
                      </p>
                    </div>
                  )}
                </div>
                {designMode && selectedElement ? (
                  <ProjectDesignInspector
                    projectId={project.id}
                    element={selectedElement}
                    onClose={() => {
                      setSelectedElement(null);
                      if (previewOrigin) {
                        iframeRef.current?.contentWindow?.postMessage(
                          { type: "lf:design:clear" },
                          previewOrigin,
                        );
                      }
                    }}
                    onApplied={() => {
                      void loadVersions();
                    }}
                    onOpenCode={(filePath, line) => {
                      setCodeJumpTarget({ path: filePath, line, nonce: Date.now() });
                      setActiveTab("code");
                    }}
                    onAskAi={(textPrompt) => {
                      setPromptInput(textPrompt);
                    }}
                  />
                ) : null}
              </div>
            </>
          ) : activeTab === "code" ? (
            <ProjectCodePanel
              projectId={project.id}
              sandboxRunning={Boolean(sandbox?.running)}
              jumpTarget={codeJumpTarget}
              onVersionCreated={() => void loadVersions()}
            />
          ) : activeTab === "database" ? (
            <ProjectDatabasePanel projectId={project.id} />
          ) : activeTab === "env" ? (
            <ProjectEnvPanel projectId={project.id} />
          ) : activeTab === "releases" ? (
            <ProjectReleasesPanel
              projectId={project.id}
              projectSlug={project.slug}
              versions={versions}
            />
          ) : activeTab === "github" ? (
            <ProjectGitHubPanel
              projectId={project.id}
              activeChatId={chatId}
              onVersionCreated={() => void loadVersions()}
            />
          ) : (
            <div className="flex-1 overflow-auto p-5">
              <h2 className="mb-3 text-sm font-semibold text-[var(--text-primary)]">Version history</h2>
              {versions.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">No committed versions yet.</p>
              ) : (
                <div className="divide-y divide-[var(--surface-border)] rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)]">
                  {versions.map((v) => (
                    <div key={v.id} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                      <div>
                        <div className="flex items-center gap-2">
                          {v.verified ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5 text-amber-400" />
                          )}
                          <span className="font-mono text-sky-400">{v.commitSha.slice(0, 7)}</span>
                          <span className="text-[var(--text-muted)]">{v.verified ? "Verified" : "Unverified"}</span>
                        </div>
                        <p className="mt-1 text-[var(--text-primary)]">{v.summary || "Snapshot"}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setDiffVersionId(v.id)}
                          className="inline-flex items-center gap-1 rounded border border-[var(--surface-border)] px-2.5 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        >
                          <GitCompareArrows className="h-3 w-3" /> Diff
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRestore(v.id)}
                          className="inline-flex items-center gap-1 rounded border border-[var(--surface-border)] px-2.5 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        >
                          <RotateCcw className="h-3 w-3" /> Restore
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {diffVersionId ? (
        <ProjectDiffModal
          projectId={project.id}
          versionId={diffVersionId}
          onClose={() => setDiffVersionId(null)}
        />
      ) : null}

      {logsOpen ? (
        <div className="h-40 border-t border-[var(--surface-border)] bg-[var(--surface-card)]">
          <div className="flex items-center justify-between border-b border-[var(--surface-border)] px-4 py-1 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
            <span>Server Logs</span>
            <span className="font-mono">{sandbox?.runtime ? `runtime: ${sandbox.runtime}` : "stopped"}</span>
          </div>
          <pre className="h-[calc(10rem-1.75rem)] overflow-auto px-4 py-2 font-mono text-xs leading-5 text-slate-300">
            {logs.length > 0 ? logs.join("\n") : "No logs yet."}
          </pre>
        </div>
      ) : null}
    </div>
  );
}
