import { sandboxLogsSchema, sandboxStatusSchema, type SandboxLogs, type SandboxStatus } from "@localforge/shared";

function getRunnerBaseUrl(): string {
  if (process.env.RUNNER_URL) return process.env.RUNNER_URL.replace(/\/$/, "");
  const healthUrl = process.env.RUNNER_HEALTH_URL ?? "http://runner:4100/health";
  return healthUrl.replace(/\/health\/?$/, "");
}

function getRunnerToken(): string {
  const token = process.env.RUNNER_TOKEN;
  if (!token) throw new Error("RUNNER_TOKEN is not configured");
  return token;
}

export class RunnerHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "RunnerHttpError";
  }
}

async function runnerFetch(path: string, method: "GET" | "POST", timeoutMs = 45_000): Promise<unknown> {
  const res = await fetch(`${getRunnerBaseUrl()}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${getRunnerToken()}`,
    },
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) {
    throw new RunnerHttpError(res.status, json.error ?? `Runner HTTP ${res.status}`, json.code);
  }
  return json;
}

export async function startProjectSandbox(
  projectId: string,
  options?: { env?: Record<string, string>; attachAppsDb?: boolean },
): Promise<SandboxStatus> {
  const res = await fetch(
    `${getRunnerBaseUrl()}/v1/sandboxes/${encodeURIComponent(projectId)}/start`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${getRunnerToken()}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(options ?? {}),
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    },
  );
  const json = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) {
    throw new RunnerHttpError(res.status, json.error ?? `Runner HTTP ${res.status}`, json.code);
  }
  return sandboxStatusSchema.parse(json);
}

export async function stopProjectSandbox(projectId: string): Promise<SandboxStatus> {
  const raw = await runnerFetch(`/v1/sandboxes/${encodeURIComponent(projectId)}/stop`, "POST", 30_000);
  return sandboxStatusSchema.parse(raw);
}

export async function getProjectSandboxStatus(projectId: string): Promise<SandboxStatus> {
  const raw = await runnerFetch(`/v1/sandboxes/${encodeURIComponent(projectId)}/status`, "GET", 10_000);
  return sandboxStatusSchema.parse(raw);
}

export async function getProjectSandboxLogs(projectId: string, tail = 200): Promise<SandboxLogs> {
  const raw = await runnerFetch(
    `/v1/sandboxes/${encodeURIComponent(projectId)}/logs?tail=${tail}`,
    "GET",
    10_000,
  );
  return sandboxLogsSchema.parse(raw);
}

export async function restoreProjectVersion(
  projectId: string,
  commitSha: string,
  message?: string,
): Promise<{ commitSha: string }> {
  const res = await fetch(
    `${getRunnerBaseUrl()}/v1/sandboxes/${encodeURIComponent(projectId)}/git/restore`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${getRunnerToken()}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ commitSha, message }),
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    },
  );
  const json = (await res.json().catch(() => ({}))) as { commitSha?: string; error?: string };
  if (!res.ok || !json.commitSha) {
    throw new RunnerHttpError(res.status, json.error ?? `Runner HTTP ${res.status}`);
  }
  return { commitSha: json.commitSha };
}

async function runnerPostJson<T>(path: string, body: unknown, timeoutMs = 20_000): Promise<T> {
  const res = await fetch(`${getRunnerBaseUrl()}${path}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${getRunnerToken()}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new RunnerHttpError(res.status, json.error ?? `Runner HTTP ${res.status}`);
  }
  return json;
}

export async function provisionProjectDatabaseViaRunner(
  projectId: string,
  environment: "preview" | "production",
): Promise<{ dbName: string; dbUser: string; password: string; connectionUrl: string }> {
  return runnerPostJson(
    `/v1/sandboxes/${encodeURIComponent(projectId)}/db/provision`,
    { environment },
    20_000,
  );
}

export async function listProjectTablesViaRunner(
  projectId: string,
  connectionUrl: string,
): Promise<{ tables: Array<{ name: string; rowCount: number }> }> {
  return runnerPostJson(
    `/v1/sandboxes/${encodeURIComponent(projectId)}/db/tables`,
    { connectionUrl },
    10_000,
  );
}

export async function readProjectTableRowsViaRunner(
  projectId: string,
  connectionUrl: string,
  table: string,
  limit = 50,
  offset = 0,
): Promise<{ table: string; columns: string[]; rows: Array<Record<string, unknown>>; totalRows: number }> {
  return runnerPostJson(
    `/v1/sandboxes/${encodeURIComponent(projectId)}/db/table-rows`,
    { connectionUrl, table, limit, offset },
    10_000,
  );
}

export async function applyProjectMigrationViaRunner(
  projectId: string,
  payload: { connectionUrl: string; name: string; sql: string; approvedDestructive: boolean },
): Promise<{
  status: number;
  body: {
    applied: boolean;
    alreadyApplied?: boolean;
    requiresApproval?: boolean;
    findings?: Array<{ rule: string; snippet: string }>;
    error?: string;
  };
}> {
  const res = await fetch(
    `${getRunnerBaseUrl()}/v1/sandboxes/${encodeURIComponent(projectId)}/db/migrate`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${getRunnerToken()}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    },
  );
  const body = (await res.json().catch(() => ({}))) as {
    applied: boolean;
    alreadyApplied?: boolean;
    requiresApproval?: boolean;
    findings?: Array<{ rule: string; snippet: string }>;
    error?: string;
  };
  return { status: res.status, body };
}

/* -------------------------------------------------------------------------- */
/* Phase 5: Code editor, Git diff, Design Mode                                */
/* -------------------------------------------------------------------------- */

export async function listProjectFilesViaRunner(projectId: string): Promise<string[]> {
  const raw = (await runnerFetch(
    `/v1/sandboxes/${encodeURIComponent(projectId)}/files`,
    "GET",
    15_000,
  )) as { files?: string[] };
  return Array.isArray(raw.files) ? raw.files : [];
}

export async function readProjectFileViaRunner(
  projectId: string,
  filePath: string,
): Promise<{ path: string; content: string; hash: string }> {
  return (await runnerFetch(
    `/v1/sandboxes/${encodeURIComponent(projectId)}/file?path=${encodeURIComponent(filePath)}`,
    "GET",
    15_000,
  )) as { path: string; content: string; hash: string };
}

export async function writeProjectFileViaRunner(
  projectId: string,
  filePath: string,
  content: string,
  expectedHash?: string,
): Promise<{ path: string; bytes: number; hash: string }> {
  const res = await fetch(
    `${getRunnerBaseUrl()}/v1/sandboxes/${encodeURIComponent(projectId)}/file`,
    {
      method: "PUT",
      headers: {
        authorization: `Bearer ${getRunnerToken()}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        path: filePath,
        content,
        ...(expectedHash ? { expectedHash } : {}),
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    },
  );
  const json = (await res.json().catch(() => ({}))) as {
    path?: string;
    bytes?: number;
    hash?: string;
    error?: string;
    code?: string;
  };
  if (!res.ok) {
    throw new RunnerHttpError(res.status, json.error ?? `Runner HTTP ${res.status}`, json.code);
  }
  return { path: json.path ?? filePath, bytes: json.bytes ?? 0, hash: json.hash ?? "" };
}

export async function deleteProjectFileViaRunner(
  projectId: string,
  filePath: string,
): Promise<{ path: string; deleted: true }> {
  const res = await fetch(
    `${getRunnerBaseUrl()}/v1/sandboxes/${encodeURIComponent(projectId)}/file?path=${encodeURIComponent(filePath)}`,
    {
      method: "DELETE",
      headers: { authorization: `Bearer ${getRunnerToken()}` },
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    },
  );
  const json = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) {
    throw new RunnerHttpError(res.status, json.error ?? `Runner HTTP ${res.status}`, json.code);
  }
  return { path: filePath, deleted: true };
}

export async function renameProjectFileViaRunner(
  projectId: string,
  from: string,
  to: string,
): Promise<{ from: string; to: string }> {
  return runnerPostJson(
    `/v1/sandboxes/${encodeURIComponent(projectId)}/file/rename`,
    { from, to },
    15_000,
  );
}

export async function searchProjectCodeViaRunner(
  projectId: string,
  query: string,
  maxResults = 40,
): Promise<{ hits: Array<{ path: string; line: number; preview: string }> }> {
  return runnerPostJson(
    `/v1/sandboxes/${encodeURIComponent(projectId)}/search`,
    { query, maxResults },
    15_000,
  );
}

export async function commitProjectWorkspaceViaRunner(
  projectId: string,
  message: string,
): Promise<{ commitSha: string; changed: boolean }> {
  return runnerPostJson(
    `/v1/sandboxes/${encodeURIComponent(projectId)}/git/commit`,
    { message },
    60_000,
  );
}

export async function getProjectCommitDiffViaRunner(
  projectId: string,
  commitSha: string,
  baseSha?: string,
): Promise<{
  commitSha: string;
  baseSha: string | null;
  diff: string;
  files: Array<{ path: string; additions: number; deletions: number }>;
}> {
  const qs = new URLSearchParams({ commitSha });
  if (baseSha) qs.set("baseSha", baseSha);
  return (await runnerFetch(
    `/v1/sandboxes/${encodeURIComponent(projectId)}/git/diff?${qs.toString()}`,
    "GET",
    20_000,
  )) as {
    commitSha: string;
    baseSha: string | null;
    diff: string;
    files: Array<{ path: string; additions: number; deletions: number }>;
  };
}

export async function reportProjectBrowserErrorViaRunner(
  projectId: string,
  message: string,
): Promise<void> {
  await runnerPostJson(
    `/v1/sandboxes/${encodeURIComponent(projectId)}/browser-errors`,
    { message },
    5_000,
  );
}

/* -------------------------------------------------------------------------- */
/* Phase 6: Publish, Rollback & Export                                        */
/* -------------------------------------------------------------------------- */

export async function publishProjectViaRunner(
  projectId: string,
  payload: {
    slug: string;
    commitSha: string;
    releaseRef: string;
    env: Record<string, string>;
    prodDbUrl?: string;
    approvedDestructive?: boolean;
    retainReleaseRefs: string[];
  },
): Promise<{
  status: number;
  body: {
    releaseRef?: string;
    commitSha?: string;
    dbBackupRef?: string | null;
    migrationsApplied?: string[];
    prunedVolumes?: string[];
    requiresApproval?: boolean;
    findings?: Array<{ rule: string; snippet: string }>;
    failedMigration?: string;
    error?: string;
    code?: string;
  };
}> {
  const res = await fetch(
    `${getRunnerBaseUrl()}/v1/sandboxes/${encodeURIComponent(projectId)}/release/publish`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${getRunnerToken()}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
      cache: "no-store",
      signal: AbortSignal.timeout(300_000),
    },
  );
  const body = (await res.json().catch(() => ({}))) as {
    releaseRef?: string;
    commitSha?: string;
    dbBackupRef?: string | null;
    migrationsApplied?: string[];
    prunedVolumes?: string[];
    requiresApproval?: boolean;
    findings?: Array<{ rule: string; snippet: string }>;
    failedMigration?: string;
    error?: string;
    code?: string;
  };
  return { status: res.status, body };
}

export async function rollbackProjectViaRunner(
  projectId: string,
  payload: {
    slug: string;
    releaseRef: string;
    env: Record<string, string>;
    attachAppsDb: boolean;
  },
): Promise<{ releaseRef: string; warning: string }> {
  return runnerPostJson(
    `/v1/sandboxes/${encodeURIComponent(projectId)}/release/rollback`,
    payload,
    60_000,
  );
}

export async function getPublishedStatusViaRunner(
  projectId: string,
  slug: string,
): Promise<{ running: boolean; healthy: boolean; releaseRef: string | null }> {
  return (await runnerFetch(
    `/v1/sandboxes/${encodeURIComponent(projectId)}/release/status?slug=${encodeURIComponent(slug)}`,
    "GET",
    10_000,
  )) as { running: boolean; healthy: boolean; releaseRef: string | null };
}

export async function collectProjectExportViaRunner(
  projectId: string,
  commitSha?: string,
): Promise<{ commitSha: string | null; files: Array<{ path: string; contentBase64: string }> }> {
  const qs = commitSha ? `?commitSha=${encodeURIComponent(commitSha)}` : "";
  return (await runnerFetch(
    `/v1/sandboxes/${encodeURIComponent(projectId)}/git/export${qs}`,
    "GET",
    60_000,
  )) as { commitSha: string | null; files: Array<{ path: string; contentBase64: string }> };
}

/* -------------------------------------------------------------------------- */
/* Phase 7: Seed Git repo (templates, design systems, GitHub imports)         */
/* -------------------------------------------------------------------------- */

export async function seedProjectGitViaRunner(
  projectId: string,
  payload: { files: Record<string, string>; message: string; preserveExisting?: boolean },
): Promise<{ commitSha: string; changed: boolean }> {
  return runnerPostJson(
    `/v1/sandboxes/${encodeURIComponent(projectId)}/git/seed`,
    payload,
    60_000,
  );
}
