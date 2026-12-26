import {
  buildSyncBranchName,
  isAllowedExportPath,
  validateImportedRepo,
  type RepoValidationResult,
} from "@localforge/shared";
import { redactSecrets } from "@localforge/shared/crypto";

const GITHUB_API = "https://api.github.com";

function ghHeaders(token?: string): Record<string, string> {
  return {
    accept: "application/vnd.github+json",
    "user-agent": "LocalForge/0.1",
    "x-github-api-version": "2022-11-28",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
}

async function ghFetch<T>(
  path: string,
  options: { method?: string; token?: string; body?: unknown },
): Promise<T> {
  const res = await fetch(`${GITHUB_API}${path}`, {
    method: options.method ?? "GET",
    headers: {
      ...ghHeaders(options.token),
      ...(options.body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  if (!res.ok) {
    const safe = redactSecrets(text.slice(0, 300), options.token ? [options.token] : []);
    throw new Error(`GitHub API HTTP ${res.status}: ${safe}`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

export interface GithubImportResult {
  validation: RepoValidationResult;
  defaultBranch: string;
  files: Record<string, string>;
  skippedCount: number;
}

export async function importGithubRepository(params: {
  repoOwner: string;
  repoName: string;
  defaultBranch?: string;
  token?: string;
  maxFiles?: number;
  maxTotalBytes?: number;
}): Promise<GithubImportResult> {
  const { repoOwner, repoName, token, maxFiles = 150, maxTotalBytes = 4 * 1024 * 1024 } = params;
  const repoMeta = await ghFetch<{ default_branch: string }>(
    `/repos/${encodeURIComponent(repoOwner)}/${encodeURIComponent(repoName)}`,
    { token },
  );
  const branch = params.defaultBranch || repoMeta.default_branch || "main";

  const tree = await ghFetch<{
    tree: Array<{ path: string; type: string; size?: number; sha: string }>;
  }>(
    `/repos/${encodeURIComponent(repoOwner)}/${encodeURIComponent(repoName)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    { token },
  );

  const blobEntries = (tree.tree ?? []).filter((e) => e.type === "blob");
  const allPaths = blobEntries.map((e) => e.path);

  // Fetch root package.json first for framework validation
  let packageJsonRaw: string | null = null;
  const pkgEntry = blobEntries.find((e) => e.path === "package.json");
  if (pkgEntry) {
    const blob = await ghFetch<{ content: string; encoding: string }>(
      `/repos/${encodeURIComponent(repoOwner)}/${encodeURIComponent(repoName)}/git/blobs/${pkgEntry.sha}`,
      { token },
    );
    if (blob.encoding === "base64") {
      packageJsonRaw = Buffer.from(blob.content.replace(/\s+/g, ""), "base64").toString("utf8");
    }
  }

  const validation = validateImportedRepo(allPaths, packageJsonRaw);
  if (!validation.supported) {
    return { validation, defaultBranch: branch, files: {}, skippedCount: 0 };
  }

  const files: Record<string, string> = {};
  let totalBytes = 0;
  let skippedCount = 0;

  for (const entry of blobEntries) {
    if (!isAllowedExportPath(entry.path)) {
      skippedCount++;
      continue;
    }
    if (Object.keys(files).length >= maxFiles || (entry.size ?? 0) > 256_000) {
      skippedCount++;
      continue;
    }
    if (totalBytes + (entry.size ?? 0) > maxTotalBytes) {
      skippedCount++;
      continue;
    }
    if (entry.path === "package.json" && packageJsonRaw !== null) {
      files[entry.path] = packageJsonRaw;
      totalBytes += Buffer.byteLength(packageJsonRaw, "utf8");
      continue;
    }
    const blob = await ghFetch<{ content: string; encoding: string }>(
      `/repos/${encodeURIComponent(repoOwner)}/${encodeURIComponent(repoName)}/git/blobs/${entry.sha}`,
      { token },
    );
    if (blob.encoding === "base64") {
      const buf = Buffer.from(blob.content.replace(/\s+/g, ""), "base64");
      // Skip binary files containing null bytes
      if (buf.includes(0)) {
        skippedCount++;
        continue;
      }
      totalBytes += buf.length;
      files[entry.path] = buf.toString("utf8");
    }
  }

  return { validation, defaultBranch: branch, files, skippedCount };
}

export interface GithubPushResult {
  branch: string;
  commitSha: string;
  prUrl: string;
  prNumber: number;
}

/**
 * Creates or updates a `localforge/<chat-id>` branch via GitHub Git Data API
 * and opens a Pull Request against `defaultBranch`.
 * NEVER pushes directly to the default branch.
 */
export async function pushGithubBranchAndOpenPr(params: {
  repoOwner: string;
  repoName: string;
  defaultBranch: string;
  chatId: string;
  token: string;
  title: string;
  body: string;
  files: Array<{ path: string; contentBase64: string }>;
}): Promise<GithubPushResult> {
  const { repoOwner, repoName, defaultBranch, chatId, token, title, body, files } = params;
  const branch = buildSyncBranchName(chatId);

  if (branch === defaultBranch || branch === "main" || branch === "master" || !branch.startsWith("localforge/")) {
    throw new Error("Refusing to push directly to the default branch.");
  }

  const base = `/repos/${encodeURIComponent(repoOwner)}/${encodeURIComponent(repoName)}`;

  // 1. Get base commit SHA & tree SHA on default branch
  const baseRef = await ghFetch<{ object: { sha: string } }>(
    `${base}/git/ref/heads/${encodeURIComponent(defaultBranch)}`,
    { token },
  );
  const baseCommitSha = baseRef.object.sha;
  const baseCommit = await ghFetch<{ tree: { sha: string } }>(
    `${base}/git/commits/${baseCommitSha}`,
    { token },
  );

  // 2. Upload blobs (strictly filtered against secrets/node_modules/.next/.git)
  const treeItems: Array<{ path: string; mode: "100644"; type: "blob"; sha: string }> = [];
  for (const f of files) {
    if (!isAllowedExportPath(f.path)) continue;
    const blob = await ghFetch<{ sha: string }>(`${base}/git/blobs`, {
      method: "POST",
      token,
      body: { content: f.contentBase64, encoding: "base64" },
    });
    treeItems.push({ path: f.path, mode: "100644", type: "blob", sha: blob.sha });
  }
  if (treeItems.length === 0) {
    throw new Error("No exportable files to push to GitHub.");
  }

  // 3. Create tree and commit
  const newTree = await ghFetch<{ sha: string }>(`${base}/git/trees`, {
    method: "POST",
    token,
    body: { base_tree: baseCommit.tree.sha, tree: treeItems },
  });
  const newCommit = await ghFetch<{ sha: string }>(`${base}/git/commits`, {
    method: "POST",
    token,
    body: {
      message: title,
      tree: newTree.sha,
      parents: [baseCommitSha],
    },
  });

  // 4. Create or fast-forward update `refs/heads/localforge/<chat-id>`
  try {
    await ghFetch(`${base}/git/refs/heads/${encodeURIComponent(branch)}`, {
      method: "PATCH",
      token,
      body: { sha: newCommit.sha, force: true },
    });
  } catch {
    await ghFetch(`${base}/git/refs`, {
      method: "POST",
      token,
      body: { ref: `refs/heads/${branch}`, sha: newCommit.sha },
    });
  }

  // 5. Find existing open PR or create a new PR targeting defaultBranch
  const existingPrs = await ghFetch<Array<{ html_url: string; number: number }>>(
    `${base}/pulls?state=open&head=${encodeURIComponent(`${repoOwner}:${branch}`)}&base=${encodeURIComponent(defaultBranch)}`,
    { token },
  );
  if (existingPrs.length > 0 && existingPrs[0]) {
    return {
      branch,
      commitSha: newCommit.sha,
      prUrl: existingPrs[0].html_url,
      prNumber: existingPrs[0].number,
    };
  }

  const createdPr = await ghFetch<{ html_url: string; number: number }>(`${base}/pulls`, {
    method: "POST",
    token,
    body: {
      title,
      head: branch,
      base: defaultBranch,
      body,
    },
  });

  return {
    branch,
    commitSha: newCommit.sha,
    prUrl: createdPr.html_url,
    prNumber: createdPr.number,
  };
}
