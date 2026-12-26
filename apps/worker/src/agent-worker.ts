import { and, desc, eq, sql } from "drizzle-orm";
import { createLanguageModel, runAgentLoop, type AgentWorkspaceAdapter } from "@localforge/agent";
import {
  chats,
  designSystems,
  envVars,
  messages,
  projectDatabases,
  projects,
  providers,
  runEvents,
  runs,
  versions,
  type PlatformDb,
} from "@localforge/db";
import {
  BUILTIN_DESIGN_SYSTEMS,
  DEFAULT_AGENT_LIMITS,
  renderDesignSystemMarkdown,
  type ChatAttachment,
  type EventType,
  type RunStatus,
} from "@localforge/shared";
import { decryptSecret, generateDnsId } from "@localforge/shared/crypto";

export interface AgentJobPayload {
  runId: string;
}

function makeRunnerAdapter(
  runnerUrl: string,
  runnerToken: string,
  projectId: string,
  options: { previewEnv: Record<string, string>; previewDbUrl?: string },
): AgentWorkspaceAdapter {
  const base = `${runnerUrl.replace(/\/$/, "")}/v1/sandboxes/${encodeURIComponent(projectId)}`;
  const auth = { authorization: `Bearer ${runnerToken}` };

  async function req<T>(method: string, path: string, body?: unknown, timeoutMs = 60_000): Promise<T> {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...auth,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const json = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) {
      throw new Error(json.error ?? `Runner HTTP ${res.status}`);
    }
    return json;
  }

  return {
    ensurePreviewRunning: async () => {
      await req(
        "POST",
        "/start",
        {
          env: options.previewEnv,
          attachAppsDb: Boolean(options.previewDbUrl),
        },
        90_000,
      );
    },
    listFiles: async () => {
      const r = await req<{ files: string[] }>("GET", "/files");
      return r.files;
    },
    readFile: async (p) => req("GET", `/file?path=${encodeURIComponent(p)}`),
    searchCode: async (query, maxResults) => {
      const r = await req<{ hits: Array<{ path: string; line: number; preview: string }> }>("POST", "/search", { query, maxResults });
      return r.hits;
    },
    writeFile: async (path, content, expectedHash) =>
      req("PUT", "/file", { path, content, ...(expectedHash ? { expectedHash } : {}) }),
    editFile: async (path, target, replacement, expectedHash) =>
      req("PATCH", "/file", { path, target, replacement, ...(expectedHash ? { expectedHash } : {}) }),
    deleteFile: async (path) => req("DELETE", `/file?path=${encodeURIComponent(path)}`),
    runCommand: async (program, args, timeoutMs = 120_000) =>
      req("POST", "/command", { program, args, timeoutMs }, timeoutMs + 10_000),
    addDependency: async (name, version, dev = false) =>
      req("POST", "/dependency", { name, version, dev }, 190_000),
    readServerLogs: async (tail = 100) => {
      const r = await req<{ lines: string[] }>("GET", `/logs?tail=${tail}`);
      return r.lines;
    },
    readBrowserErrors: async () => {
      const r = await req<{ errors: string[] }>("GET", "/browser-errors");
      return r.errors;
    },
    takeScreenshot: async (route, width) => {
      const res = await fetch(`${base}/screenshot`, {
        method: "POST",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({ route, width }),
        signal: AbortSignal.timeout(30_000),
      });
      const json = (await res.json().catch(() => ({}))) as { imageBase64?: string; mimeType?: string; error?: string };
      if (!res.ok) return { message: json.error ?? `Screenshot unavailable (HTTP ${res.status})` };
      return json;
    },
    applyMigration: options.previewDbUrl
      ? async (name, sqlText, approvedDestructive) =>
          req(
            "POST",
            "/db/migrate",
            { connectionUrl: options.previewDbUrl, name, sql: sqlText, approvedDestructive },
            30_000,
          )
      : undefined,
    commit: async (message) => req("POST", "/git/commit", { message }, 90_000),
  };
}

export async function executeAgentRun(options: {
  db: PlatformDb;
  runId: string;
  runnerUrl: string;
  runnerToken: string;
  encryptionKey: string;
}): Promise<void> {
  const { db, runId, runnerUrl, runnerToken, encryptionKey } = options;

  const [run] = await db.select().from(runs).where(eq(runs.id, runId)).limit(1);
  if (!run || run.status === "cancelled") return;

  const [chat] = await db.select().from(chats).where(eq(chats.id, run.chatId)).limit(1);
  if (!chat) return;

  // Next event seq helper
  const seqRes = await db
    .select({ maxSeq: sql<number>`coalesce(max(${runEvents.seq}), -1)` })
    .from(runEvents)
    .where(eq(runEvents.runId, runId));
  let seq = Number(seqRes[0]?.maxSeq ?? -1) + 1;

  const emit = async (type: EventType, payload: Record<string, unknown>) => {
    const currentSeq = seq++;
    await db.insert(runEvents).values({
      id: generateDnsId("evt"),
      runId,
      seq: currentSeq,
      type,
      payload,
    });
  };

  const setStatus = async (
    status: RunStatus,
    extra?: { error?: string | null; pendingPlan?: string | null; pendingQuestion?: string | null },
  ) => {
    await db
      .update(runs)
      .set({
        status,
        ...(extra?.error !== undefined ? { error: extra.error } : {}),
        ...(extra?.pendingPlan !== undefined ? { pendingPlan: extra.pendingPlan } : {}),
        ...(extra?.pendingQuestion !== undefined ? { pendingQuestion: extra.pendingQuestion } : {}),
        updatedAt: new Date(),
      })
      .where(eq(runs.id, runId));
  };

  // Load active AI provider
  const [provider] = await db
    .select()
    .from(providers)
    .where(eq(providers.isActive, true))
    .orderBy(desc(providers.updatedAt))
    .limit(1);

  if (!provider) {
    const msg = "No active AI provider configured. An admin must configure and test a provider in Admin Settings.";
    await setStatus("failed", { error: msg });
    await emit("run.failed", { error: msg, verified: false });
    await emit("run.status", { status: "failed", error: msg });
    return;
  }

  let apiKey: string | undefined;
  try {
    apiKey = provider.encryptedKey ? decryptSecret(provider.encryptedKey, encryptionKey) : undefined;
  } catch {
    const msg = "Failed to decrypt configured provider API key.";
    await setStatus("failed", { error: msg });
    await emit("run.failed", { error: msg, verified: false });
    return;
  }

  const chatMessages = await db
    .select()
    .from(messages)
    .where(eq(messages.chatId, chat.id))
    .orderBy(messages.createdAt);

  const lastUserMsg = [...chatMessages].reverse().find((m) => m.role === "user");
  const prompt = lastUserMsg?.contentJson.text ?? "";
  const attachments: ChatAttachment[] = (lastUserMsg?.attachments ?? [])
    .filter((a): a is { name: string; mimeType: "image/png" | "image/jpeg" | "image/webp"; dataUrl: string } =>
      typeof a.dataUrl === "string" &&
      (a.mimeType === "image/png" || a.mimeType === "image/jpeg" || a.mimeType === "image/webp"),
    )
    .slice(0, 3);

  // Load assigned design system context (built-in preset or user-created DB record)
  let designSystemContext: string | undefined;
  const [projectRow] = await db
    .select({ designSystemId: projects.designSystemId })
    .from(projects)
    .where(eq(projects.id, run.projectId))
    .limit(1);
  if (projectRow?.designSystemId) {
    const builtin = BUILTIN_DESIGN_SYSTEMS.find((d) => d.id === projectRow.designSystemId);
    if (builtin) {
      designSystemContext = renderDesignSystemMarkdown(builtin.name, builtin.definition);
    } else {
      const [customDs] = await db
        .select()
        .from(designSystems)
        .where(eq(designSystems.id, projectRow.designSystemId))
        .limit(1);
      if (customDs) {
        designSystemContext = renderDesignSystemMarkdown(customDs.name, customDs.definition);
      }
    }
  }
  const historySummary = chatMessages
    .slice(0, -1)
    .slice(-8)
    .map((m) => `${m.role}: ${m.contentJson.text.slice(0, 400)}`)
    .join("\n");

  const creds = {
    type: provider.type,
    baseUrl: provider.baseUrl ?? undefined,
    apiKey,
  };
  const plannerModel = createLanguageModel(creds, provider.modelRoles.planner);
  const coderModel = createLanguageModel(creds, provider.modelRoles.coder);

  // Load & decrypt preview env vars + preview DB credentials (and redact them from all logs/events)
  const previewEnvRows = await db
    .select()
    .from(envVars)
    .where(and(eq(envVars.projectId, run.projectId), eq(envVars.environment, "preview")));
  const previewEnv: Record<string, string> = {};
  const secretsToRedact: string[] = [];
  if (apiKey) secretsToRedact.push(apiKey);
  for (const row of previewEnvRows) {
    try {
      const val = decryptSecret(row.encryptedValue, encryptionKey);
      previewEnv[row.key] = val;
      secretsToRedact.push(val);
    } catch {
      // skip unreadable secret
    }
  }

  let previewDbUrl: string | undefined;
  const [prvDb] = await db
    .select()
    .from(projectDatabases)
    .where(and(eq(projectDatabases.projectId, run.projectId), eq(projectDatabases.environment, "preview")))
    .limit(1);
  if (prvDb) {
    try {
      const dbPass = decryptSecret(prvDb.encryptedPassword, encryptionKey);
      previewDbUrl = `postgresql://${encodeURIComponent(prvDb.dbUser)}:${encodeURIComponent(dbPass)}@postgres-apps:5432/${prvDb.dbName}`;
      previewEnv.DATABASE_URL = previewDbUrl;
      secretsToRedact.push(dbPass, previewDbUrl);
    } catch {
      // ignore
    }
  }

  const workspace = makeRunnerAdapter(runnerUrl, runnerToken, run.projectId, {
    previewEnv,
    previewDbUrl,
  });

  const result = await runAgentLoop({
    prompt,
    historySummary,
    designSystemContext,
    attachments,
    mode: chat.mode,
    plannerModel,
    coderModel,
    workspace,
    limits: {
      maxToolCalls: run.limits.maxToolCalls ?? DEFAULT_AGENT_LIMITS.maxToolCalls,
      maxDurationSeconds: run.limits.maxDurationSeconds ?? DEFAULT_AGENT_LIMITS.maxDurationSeconds,
      maxFixAttempts: run.limits.maxFixAttempts ?? DEFAULT_AGENT_LIMITS.maxFixAttempts,
      maxTokens: run.limits.maxTokens ?? provider.defaultTokenLimit,
    },
    secretsToRedact,
    emit,
    setStatus,
    onTokenUsage: async (tokenUsage) => {
      await db.update(runs).set({ tokenUsage, updatedAt: new Date() }).where(eq(runs.id, runId));
    },
    isCancelled: async () => {
      const [row] = await db.select({ status: runs.status }).from(runs).where(eq(runs.id, runId)).limit(1);
      return row?.status === "cancelled";
    },
    waitForApproval: async () => {
      // Poll DB until the user approves/answers (building) or cancels
      const deadline = Date.now() + 20 * 60_000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 1_500));
        const [row] = await db.select().from(runs).where(eq(runs.id, runId)).limit(1);
        if (!row || row.status === "cancelled") {
          return { approved: false };
        }
        if (row.status === "building") {
          const reply = row.pendingQuestion ?? undefined;
          return { approved: true, reply };
        }
      }
      return { approved: false };
    },
  });

  if (result.commitSha) {
    await db.insert(versions).values({
      id: generateDnsId("ver"),
      projectId: run.projectId,
      runId,
      commitSha: result.commitSha,
      verified: result.verified,
      summary: result.summary.slice(0, 1000),
    });
  }

  await db.insert(messages).values({
    id: generateDnsId("msg"),
    chatId: chat.id,
    role: "assistant",
    contentJson: {
      text: result.error ? `${result.summary}\n\nError:\n${result.error}` : result.summary,
      summary: result.summary,
    },
    attachments: [],
  });
}
