import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { dockerGetJson, dockerRequest } from "./docker.js";
import { commitWorkTree, getCommitDiff, listCommits, restoreAsNewCommit } from "./git.js";
import { containerName, demuxDockerLogs } from "./sandbox.js";
import {
  applySingleEdit,
  assertWritableRelativePath,
  normalizeRelativeWorkspacePath,
  validateSafeCommand,
} from "./workspace-guard.js";

const execFileAsync = promisify(execFile);

export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * Execute an explicit argv array inside the sandbox container (no shell string interpolation).
 */
export async function execInSandbox(
  socketPath: string,
  projectId: string,
  cmd: string[],
  options?: { env?: string[]; timeoutMs?: number; cwd?: string },
): Promise<ExecResult> {
  const cName = containerName(projectId);
  const createRes = await dockerRequest(
    socketPath,
    "POST",
    `/containers/${encodeURIComponent(cName)}/exec`,
    {
      AttachStdout: true,
      AttachStderr: true,
      WorkingDir: options?.cwd ?? "/workspace",
      Env: options?.env,
      Cmd: cmd,
    },
  );
  if (createRes.status < 200 || createRes.status >= 300) {
    throw new Error(
      `Sandbox exec create failed: HTTP ${createRes.status} ${createRes.body.toString("utf8").slice(0, 200)}`,
    );
  }
  const { Id } = JSON.parse(createRes.body.toString("utf8")) as { Id: string };

  const startRes = await dockerRequest(
    socketPath,
    "POST",
    `/exec/${encodeURIComponent(Id)}/start`,
    { Detach: false, Tty: false },
    options?.timeoutMs ?? 120_000,
  );
  if (startRes.status < 200 || startRes.status >= 300) {
    throw new Error(`Sandbox exec start failed: HTTP ${startRes.status}`);
  }

  const info = await dockerGetJson<{ ExitCode?: number }>(
    socketPath,
    `/exec/${encodeURIComponent(Id)}/json`,
  );

  // Separate stdout/stderr frames cleanly
  const buf = startRes.body;
  const outParts: string[] = [];
  const errParts: string[] = [];
  let offset = 0;
  let framed = false;
  while (offset + 8 <= buf.length) {
    const t = buf[offset];
    if ((t === 1 || t === 2) && buf[offset + 1] === 0 && buf[offset + 2] === 0 && buf[offset + 3] === 0) {
      const size = buf.readUInt32BE(offset + 4);
      if (offset + 8 + size <= buf.length) {
        framed = true;
        const text = buf.subarray(offset + 8, offset + 8 + size).toString("utf8");
        if (t === 1) outParts.push(text);
        else errParts.push(text);
        offset += 8 + size;
        continue;
      }
    }
    break;
  }

  return {
    exitCode: info.ExitCode ?? 0,
    stdout: framed ? outParts.join("") : demuxDockerLogs(buf).join("\n"),
    stderr: framed ? errParts.join("") : "",
  };
}

export async function listWorkspaceFiles(socketPath: string, projectId: string): Promise<string[]> {
  const script = `
    const fs = require('node:fs');
    const path = require('node:path');
    const skip = new Set(['node_modules', '.next', '.git']);
    const out = [];
    function walk(dir, rel) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (skip.has(entry.name)) continue;
        const nextRel = rel ? rel + '/' + entry.name : entry.name;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full, nextRel);
        else if (entry.isFile()) out.push(nextRel);
      }
    }
    walk('/workspace', '');
    out.sort();
    console.log(JSON.stringify(out));
  `;
  const res = await execInSandbox(socketPath, projectId, ["node", "-e", script], { timeoutMs: 15_000 });
  if (res.exitCode !== 0) throw new Error(res.stderr || "list_files failed");
  return JSON.parse(res.stdout.trim()) as string[];
}

export class FileConflictError extends Error {
  constructor(
    public readonly path: string,
    public readonly currentHash: string,
  ) {
    super(`File '${path}' was modified externally. Re-read the file before saving.`);
    this.name = "FileConflictError";
  }
}

export function sha256Hex(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

export async function readWorkspaceFile(
  socketPath: string,
  projectId: string,
  rawPath: string,
): Promise<{ path: string; content: string; hash: string }> {
  const rel = normalizeRelativeWorkspacePath(rawPath);
  const script = `
    const fs = require('node:fs');
    const path = require('node:path');
    const root = fs.realpathSync('/workspace');
    const target = path.resolve(root, process.env.LF_PATH);
    if (!target.startsWith(root + path.sep)) throw new Error('Path escape');
    const real = fs.realpathSync(target);
    if (!real.startsWith(root + path.sep)) throw new Error('Symlink escape');
    process.stdout.write(fs.readFileSync(real, 'utf8'));
  `;
  const res = await execInSandbox(socketPath, projectId, ["node", "-e", script], {
    env: [`LF_PATH=${rel}`],
    timeoutMs: 10_000,
  });
  if (res.exitCode !== 0) throw new Error(res.stderr || `Failed to read ${rel}`);
  return { path: rel, content: res.stdout, hash: sha256Hex(res.stdout) };
}

export async function writeWorkspaceFile(
  socketPath: string,
  projectId: string,
  rawPath: string,
  content: string,
  expectedHash?: string,
): Promise<{ path: string; bytes: number; hash: string }> {
  const rel = assertWritableRelativePath(rawPath);
  if (expectedHash) {
    try {
      const existing = await readWorkspaceFile(socketPath, projectId, rel);
      if (existing.hash !== expectedHash) {
        throw new FileConflictError(rel, existing.hash);
      }
    } catch (err) {
      if (err instanceof FileConflictError) throw err;
      // File does not exist yet; allow creation if not conflicting
    }
  }
  const b64 = Buffer.from(content, "utf8").toString("base64");
  // Chunk via temp file or env if small; avoid E2BIG by writing via Docker archive put
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lf-put-"));
  const tarPath = path.join(tmpDir, "file.tar");
  try {
    const fileFull = path.join(tmpDir, "payload", rel);
    fs.mkdirSync(path.dirname(fileFull), { recursive: true });
    fs.writeFileSync(fileFull, Buffer.from(b64, "base64"));
    await execFileAsync("tar", [
      "--owner=10001",
      "--group=10001",
      "-cf",
      tarPath,
      "-C",
      path.join(tmpDir, "payload"),
      rel,
    ]);
    await putArchive(socketPath, projectId, "/workspace", fs.readFileSync(tarPath));
    return { path: rel, bytes: Buffer.byteLength(content, "utf8"), hash: sha256Hex(content) };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function editWorkspaceFile(
  socketPath: string,
  projectId: string,
  rawPath: string,
  target: string,
  replacement: string,
  expectedHash?: string,
): Promise<{ path: string; bytes: number; hash: string }> {
  const rel = assertWritableRelativePath(rawPath);
  const existing = await readWorkspaceFile(socketPath, projectId, rel);
  if (expectedHash && existing.hash !== expectedHash) {
    throw new FileConflictError(rel, existing.hash);
  }
  const next = applySingleEdit(existing.content, target, replacement);
  return writeWorkspaceFile(socketPath, projectId, rel, next);
}

export async function renameWorkspaceFile(
  socketPath: string,
  projectId: string,
  rawFrom: string,
  rawTo: string,
): Promise<{ from: string; to: string }> {
  const from = assertWritableRelativePath(rawFrom);
  const to = assertWritableRelativePath(rawTo);
  if (from === to) return { from, to };
  const script = `
    const fs = require('node:fs');
    const path = require('node:path');
    const root = fs.realpathSync('/workspace');
    const src = path.resolve(root, process.env.LF_FROM);
    const dst = path.resolve(root, process.env.LF_TO);
    if (!src.startsWith(root + path.sep) || !dst.startsWith(root + path.sep)) {
      throw new Error('Path escape');
    }
    const realSrc = fs.realpathSync(src);
    if (!realSrc.startsWith(root + path.sep)) throw new Error('Symlink escape');
    if (fs.existsSync(dst)) throw new Error('Destination already exists');
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    const realDstDir = fs.realpathSync(path.dirname(dst));
    if (realDstDir !== root && !realDstDir.startsWith(root + path.sep)) {
      throw new Error('Destination symlink escape');
    }
    fs.renameSync(realSrc, dst);
  `;
  const res = await execInSandbox(socketPath, projectId, ["node", "-e", script], {
    env: [`LF_FROM=${from}`, `LF_TO=${to}`],
    timeoutMs: 10_000,
  });
  if (res.exitCode !== 0) throw new Error(res.stderr || `Failed to rename ${from} to ${to}`);
  return { from, to };
}

export async function deleteWorkspaceFile(
  socketPath: string,
  projectId: string,
  rawPath: string,
): Promise<{ path: string; deleted: true }> {
  const rel = assertWritableRelativePath(rawPath);
  const script = `
    const fs = require('node:fs');
    const path = require('node:path');
    const root = fs.realpathSync('/workspace');
    const target = path.resolve(root, process.env.LF_PATH);
    if (!target.startsWith(root + path.sep)) throw new Error('Path escape');
    const real = fs.realpathSync(target);
    if (!real.startsWith(root + path.sep)) throw new Error('Symlink escape');
    fs.unlinkSync(real);
  `;
  const res = await execInSandbox(socketPath, projectId, ["node", "-e", script], {
    env: [`LF_PATH=${rel}`],
    timeoutMs: 10_000,
  });
  if (res.exitCode !== 0) throw new Error(res.stderr || `Failed to delete ${rel}`);
  return { path: rel, deleted: true };
}

export async function searchWorkspaceCode(
  socketPath: string,
  projectId: string,
  query: string,
  maxResults = 30,
): Promise<Array<{ path: string; line: number; preview: string }>> {
  const script = `
    const fs = require('node:fs');
    const path = require('node:path');
    const skip = new Set(['node_modules', '.next', '.git']);
    const q = process.env.LF_QUERY.toLowerCase();
    const limit = Number(process.env.LF_LIMIT) || 30;
    const hits = [];
    function walk(dir, rel) {
      if (hits.length >= limit) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (hits.length >= limit) return;
        if (skip.has(entry.name)) continue;
        const nextRel = rel ? rel + '/' + entry.name : entry.name;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full, nextRel);
        else if (entry.isFile()) {
          const stat = fs.statSync(full);
          if (stat.size > 512000) continue;
          const lines = fs.readFileSync(full, 'utf8').split(/\\r?\\n/);
          for (let i = 0; i < lines.length && hits.length < limit; i++) {
            if (lines[i].toLowerCase().includes(q)) {
              hits.push({ path: nextRel, line: i + 1, preview: lines[i].slice(0, 200) });
            }
          }
        }
      }
    }
    walk('/workspace', '');
    console.log(JSON.stringify(hits));
  `;
  const res = await execInSandbox(socketPath, projectId, ["node", "-e", script], {
    env: [`LF_QUERY=${query}`, `LF_LIMIT=${String(maxResults)}`],
    timeoutMs: 15_000,
  });
  if (res.exitCode !== 0) throw new Error(res.stderr || "search_code failed");
  return JSON.parse(res.stdout.trim()) as Array<{ path: string; line: number; preview: string }>;
}

export async function runSandboxCommand(
  socketPath: string,
  projectId: string,
  program: string,
  args: string[],
  timeoutMs = 120_000,
): Promise<ExecResult> {
  validateSafeCommand(program, args);
  return execInSandbox(socketPath, projectId, [program, ...args], {
    timeoutMs: Math.min(300_000, Math.max(1_000, timeoutMs)),
  });
}

function getArchive(socketPath: string, projectId: string, remotePath: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath,
        path: `/containers/${encodeURIComponent(containerName(projectId))}/archive?path=${encodeURIComponent(remotePath)}`,
        method: "GET",
        timeout: 60_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          if ((res.statusCode ?? 0) < 200 || (res.statusCode ?? 0) >= 300) {
            reject(new Error(`Docker getArchive failed: HTTP ${res.statusCode}`));
            return;
          }
          resolve(Buffer.concat(chunks));
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function putArchive(
  socketPath: string,
  projectId: string,
  remotePath: string,
  tarBuffer: Buffer,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath,
        path: `/containers/${encodeURIComponent(containerName(projectId))}/archive?path=${encodeURIComponent(remotePath)}`,
        method: "PUT",
        headers: {
          "content-type": "application/x-tar",
          "content-length": tarBuffer.length,
        },
        timeout: 60_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          if ((res.statusCode ?? 0) < 200 || (res.statusCode ?? 0) >= 300) {
            reject(
              new Error(`Docker putArchive failed: HTTP ${res.statusCode} ${Buffer.concat(chunks).toString("utf8")}`),
            );
            return;
          }
          resolve();
        });
      },
    );
    req.on("error", reject);
    req.write(tarBuffer);
    req.end();
  });
}

export async function commitSandboxWorkspace(
  socketPath: string,
  gitBaseDir: string,
  projectId: string,
  message: string,
): Promise<{ commitSha: string; changed: boolean }> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lf-commit-"));
  const tarPath = path.join(tmpDir, "ws.tar");
  const extractDir = path.join(tmpDir, "extract");
  fs.mkdirSync(extractDir, { recursive: true });
  try {
    const tarBuf = await getArchive(socketPath, projectId, "/workspace");
    fs.writeFileSync(tarPath, tarBuf);
    await execFileAsync("tar", [
      "--no-same-owner",
      "--no-same-permissions",
      "-xf",
      tarPath,
      "-C",
      extractDir,
      "--exclude=workspace/node_modules",
      "--exclude=workspace/.next",
      "--exclude=workspace/.git",
    ]);
    const wsDir = path.join(extractDir, "workspace");
    return await commitWorkTree(gitBaseDir, projectId, wsDir, message);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function restoreSandboxWorkspace(
  socketPath: string,
  gitBaseDir: string,
  projectId: string,
  commitSha: string,
  message?: string,
): Promise<{ commitSha: string }> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lf-restore-"));
  const restoreDir = path.join(tmpDir, "wt");
  const tarPath = path.join(tmpDir, "restore.tar");
  try {
    const result = await restoreAsNewCommit(gitBaseDir, projectId, commitSha, restoreDir, message);
    await execFileAsync("tar", [
      "--owner=10001",
      "--group=10001",
      "-cf",
      tarPath,
      "-C",
      restoreDir,
      ".",
    ]);
    await putArchive(socketPath, projectId, "/workspace", fs.readFileSync(tarPath));
    return result;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export { getCommitDiff, listCommits };
