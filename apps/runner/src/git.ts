import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface GitCommitInfo {
  sha: string;
  message: string;
  createdAt: string;
}

export interface GitDiffFileStat {
  path: string;
  additions: number;
  deletions: number;
}

export interface GitDiffResult {
  commitSha: string;
  baseSha: string | null;
  diff: string;
  files: GitDiffFileStat[];
}

function repoDir(gitBaseDir: string, projectId: string): string {
  return path.join(gitBaseDir, `${projectId}.git`);
}

async function runGit(args: string[], options?: { cwd?: string; env?: NodeJS.ProcessEnv }): Promise<string> {
  const { stdout } = await execFileAsync(
    "git",
    // Disable Git hooks and CRLF rewriting on every invocation (section 13)
    ["-c", "core.hooksPath=/dev/null", "-c", "protocol.file.allow=never", "-c", "core.autocrlf=false", ...args],
    {
      cwd: options?.cwd,
      env: {
        ...process.env,
        ...options?.env,
        GIT_AUTHOR_NAME: "LocalForge",
        GIT_AUTHOR_EMAIL: "localforge@localhost",
        GIT_COMMITTER_NAME: "LocalForge",
        GIT_COMMITTER_EMAIL: "localforge@localhost",
      },
      maxBuffer: 10 * 1024 * 1024,
    },
  );
  return stdout;
}

export async function ensureBareRepo(gitBaseDir: string, projectId: string): Promise<string> {
  fs.mkdirSync(gitBaseDir, { recursive: true });
  const dir = repoDir(gitBaseDir, projectId);
  if (!fs.existsSync(path.join(dir, "HEAD"))) {
    fs.mkdirSync(dir, { recursive: true });
    await runGit(["init", "--bare", "--initial-branch=main", dir]);
  }
  return dir;
}

export async function commitWorkTree(
  gitBaseDir: string,
  projectId: string,
  workTreeDir: string,
  message: string,
): Promise<{ commitSha: string; changed: boolean }> {
  const gitDir = await ensureBareRepo(gitBaseDir, projectId);
  await runGit([`--git-dir=${gitDir}`, `--work-tree=${workTreeDir}`, "add", "-A"]);

  let hasHead = true;
  try {
    await runGit([`--git-dir=${gitDir}`, "rev-parse", "--verify", "HEAD"]);
  } catch {
    hasHead = false;
  }

  let changed = !hasHead;
  if (hasHead) {
    try {
      await runGit([`--git-dir=${gitDir}`, `--work-tree=${workTreeDir}`, "diff", "--cached", "--quiet"]);
      changed = false;
    } catch {
      changed = true;
    }
  }

  if (changed) {
    await runGit([`--git-dir=${gitDir}`, `--work-tree=${workTreeDir}`, "commit", "-m", message]);
  }

  const sha = (await runGit([`--git-dir=${gitDir}`, "rev-parse", "HEAD"])).trim();
  return { commitSha: sha, changed };
}

/**
 * Restore an earlier commit by extracting its tree into `targetWorkTreeDir`
 * and creating a NEW commit on top of HEAD. Never rewrites Git history.
 */
export async function restoreAsNewCommit(
  gitBaseDir: string,
  projectId: string,
  commitSha: string,
  targetWorkTreeDir: string,
  message?: string,
): Promise<{ commitSha: string }> {
  if (!/^[0-9a-f]{7,40}$/.test(commitSha)) {
    throw new Error("Invalid commit SHA");
  }
  const gitDir = await ensureBareRepo(gitBaseDir, projectId);
  await runGit([`--git-dir=${gitDir}`, "cat-file", "-e", `${commitSha}^{commit}`]);

  fs.mkdirSync(targetWorkTreeDir, { recursive: true });
  await runGit([`--git-dir=${gitDir}`, "read-tree", commitSha]);
  await runGit([
    `--git-dir=${gitDir}`,
    `--work-tree=${targetWorkTreeDir}`,
    "checkout-index",
    "-a",
    "-f",
  ]);
  // Stage restored tree (removing files not in commitSha) and commit on top of HEAD
  const indexTree = (await runGit([`--git-dir=${gitDir}`, "write-tree"])).trim();
  const parentSha = (await runGit([`--git-dir=${gitDir}`, "rev-parse", "HEAD"])).trim();
  const commitMsg = message ?? `Restore version ${commitSha.slice(0, 7)}`;
  const newCommitSha = (
    await runGit([
      `--git-dir=${gitDir}`,
      "commit-tree",
      indexTree,
      "-p",
      parentSha,
      "-m",
      commitMsg,
    ])
  ).trim();
  await runGit([`--git-dir=${gitDir}`, "update-ref", "refs/heads/main", newCommitSha]);
  return { commitSha: newCommitSha };
}

export async function listCommits(gitBaseDir: string, projectId: string): Promise<GitCommitInfo[]> {
  const dir = repoDir(gitBaseDir, projectId);
  if (!fs.existsSync(path.join(dir, "HEAD"))) return [];
  try {
    const out = await runGit([
      `--git-dir=${dir}`,
      "log",
      "--pretty=format:%H%x1f%s%x1f%aI",
      "-n",
      "100",
    ]);
    return out
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const [sha = "", message = "", createdAt = ""] = line.split("\x1f");
        return { sha, message, createdAt };
      });
  } catch {
    return [];
  }
}

export async function getCommitDiff(
  gitBaseDir: string,
  projectId: string,
  commitSha: string,
  baseSha?: string,
): Promise<GitDiffResult> {
  if (!/^[0-9a-f]{7,40}$/.test(commitSha)) {
    throw new Error("Invalid commit SHA");
  }
  if (baseSha && !/^[0-9a-f]{7,40}$/.test(baseSha)) {
    throw new Error("Invalid base commit SHA");
  }
  const gitDir = await ensureBareRepo(gitBaseDir, projectId);
  await runGit([`--git-dir=${gitDir}`, "cat-file", "-e", `${commitSha}^{commit}`]);

  let resolvedBase: string | null = baseSha ?? null;
  if (!resolvedBase) {
    try {
      resolvedBase = (
        await runGit([`--git-dir=${gitDir}`, "rev-parse", `${commitSha}^`])
      ).trim();
    } catch {
      resolvedBase = null;
    }
  }

  let diff = "";
  let numstat = "";
  if (resolvedBase) {
    await runGit([`--git-dir=${gitDir}`, "cat-file", "-e", `${resolvedBase}^{commit}`]);
    diff = await runGit([
      `--git-dir=${gitDir}`,
      "diff",
      "--no-ext-diff",
      "--no-color",
      resolvedBase,
      commitSha,
    ]);
    numstat = await runGit([
      `--git-dir=${gitDir}`,
      "diff",
      "--no-ext-diff",
      "--numstat",
      resolvedBase,
      commitSha,
    ]);
  } else {
    diff = await runGit([
      `--git-dir=${gitDir}`,
      "show",
      "--no-ext-diff",
      "--no-color",
      "--format=",
      "--root",
      commitSha,
    ]);
    numstat = await runGit([
      `--git-dir=${gitDir}`,
      "show",
      "--no-ext-diff",
      "--numstat",
      "--format=",
      "--root",
      commitSha,
    ]);
  }

  const files: GitDiffFileStat[] = numstat
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [adds = "0", dels = "0", filePath = ""] = line.split("\t");
      return {
        path: filePath,
        additions: adds === "-" ? 0 : Number(adds) || 0,
        deletions: dels === "-" ? 0 : Number(dels) || 0,
      };
    });

  return {
    commitSha,
    baseSha: resolvedBase,
    diff,
    files,
  };
}

/**
 * Materializes a specific commit tree (or HEAD) into `targetDir` with Git hooks disabled.
 * Never touches any sandbox container or rewrites Git history.
 */
export async function extractCommitToDir(
  gitBaseDir: string,
  projectId: string,
  commitSha: string | undefined,
  targetDir: string,
): Promise<{ commitSha: string }> {
  const gitDir = repoDir(gitBaseDir, projectId);
  if (!fs.existsSync(path.join(gitDir, "HEAD"))) {
    throw new Error("No Git history exists for this project yet");
  }
  const ref = commitSha ?? "HEAD";
  if (commitSha && !/^[0-9a-f]{7,40}$/.test(commitSha)) {
    throw new Error("Invalid commit SHA");
  }
  const resolvedSha = (await runGit([`--git-dir=${gitDir}`, "rev-parse", "--verify", `${ref}^{commit}`])).trim();
  fs.mkdirSync(targetDir, { recursive: true });
  await runGit([`--git-dir=${gitDir}`, "read-tree", resolvedSha]);
  await runGit([`--git-dir=${gitDir}`, `--work-tree=${targetDir}`, "checkout-index", "-a", "-f"]);
  return { commitSha: resolvedSha };
}

/**
 * Seeds or updates the project's external bare Git repo from a validated map of
 * relative paths -> UTF-8 contents (e.g. starter templates, DESIGN.md, or imported
 * GitHub repos). Always runs outside sandboxes with Git hooks disabled.
 */
export async function seedRepoFromFiles(
  gitBaseDir: string,
  projectId: string,
  files: Record<string, string>,
  message: string,
  options?: { preserveExisting?: boolean },
): Promise<{ commitSha: string; changed: boolean }> {
  const tmpDir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "lf-seed-"));
  try {
    if (options?.preserveExisting) {
      try {
        await extractCommitToDir(gitBaseDir, projectId, undefined, tmpDir);
      } catch {
        // No existing commit yet; start fresh
      }
    }
    for (const [relPath, content] of Object.entries(files)) {
      const normalized = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
      if (!normalized || normalized.includes("..") || normalized.startsWith(".git/")) {
        throw new Error(`Invalid seed path: ${relPath}`);
      }
      const fullPath = path.join(tmpDir, normalized);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, content, "utf8");
    }
    return await commitWorkTree(gitBaseDir, projectId, tmpDir, message);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
