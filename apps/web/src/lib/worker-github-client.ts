import { deriveInternalToken } from "@localforge/shared/crypto";
import type { RepoValidationResult } from "@localforge/shared";

function getWorkerBaseUrl(): string {
  if (process.env.WORKER_URL) return process.env.WORKER_URL.replace(/\/$/, "");
  const healthUrl = process.env.WORKER_HEALTH_URL ?? "http://worker:4200/health";
  return healthUrl.replace(/\/health\/?$/, "");
}

function getWorkerToken(): string {
  const key = process.env.APP_ENCRYPTION_KEY;
  if (!key) throw new Error("APP_ENCRYPTION_KEY is not configured");
  return deriveInternalToken(key, "localforge-worker-v1");
}

export async function importGithubViaWorker(payload: {
  repoOwner: string;
  repoName: string;
  defaultBranch?: string;
  token?: string;
}): Promise<{
  validation: RepoValidationResult;
  defaultBranch: string;
  files: Record<string, string>;
  skippedCount: number;
}> {
  const res = await fetch(`${getWorkerBaseUrl()}/v1/github/import`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${getWorkerToken()}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
    cache: "no-store",
    signal: AbortSignal.timeout(90_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    validation?: RepoValidationResult;
    defaultBranch?: string;
    files?: Record<string, string>;
    skippedCount?: number;
    error?: string;
  };
  if (!res.ok || !json.validation) {
    throw new Error(json.error ?? `Worker GitHub import failed (HTTP ${res.status})`);
  }
  return {
    validation: json.validation,
    defaultBranch: json.defaultBranch ?? "main",
    files: json.files ?? {},
    skippedCount: json.skippedCount ?? 0,
  };
}

export async function pushGithubViaWorker(payload: {
  repoOwner: string;
  repoName: string;
  defaultBranch: string;
  chatId: string;
  token: string;
  title: string;
  body: string;
  files: Array<{ path: string; contentBase64: string }>;
}): Promise<{ branch: string; commitSha: string; prUrl: string; prNumber: number }> {
  const res = await fetch(`${getWorkerBaseUrl()}/v1/github/push`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${getWorkerToken()}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
    cache: "no-store",
    signal: AbortSignal.timeout(90_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    branch?: string;
    commitSha?: string;
    prUrl?: string;
    prNumber?: number;
    error?: string;
  };
  if (!res.ok || !json.prUrl || !json.branch || !json.commitSha) {
    throw new Error(json.error ?? `Worker GitHub push failed (HTTP ${res.status})`);
  }
  return {
    branch: json.branch,
    commitSha: json.commitSha,
    prUrl: json.prUrl,
    prNumber: json.prNumber ?? 0,
  };
}
