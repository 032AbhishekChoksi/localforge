import fs from "node:fs";
import path from "node:path";

export const FORBIDDEN_WRITE_PREFIXES = ["node_modules", ".next", ".git"] as const;

export function normalizeRelativeWorkspacePath(rawPath: string): string {
  if (!rawPath || typeof rawPath !== "string") {
    throw new Error("Path is required");
  }
  if (rawPath.includes("\0")) {
    throw new Error("Path contains null byte");
  }
  const normalized = rawPath.replace(/\\/g, "/").trim();
  if (normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)) {
    throw new Error("Absolute paths are not allowed");
  }
  const parts = normalized.split("/").filter((p) => p.length > 0 && p !== ".");
  if (parts.length === 0) {
    throw new Error("Path resolves to workspace root");
  }
  for (const part of parts) {
    if (part === "..") {
      throw new Error("Path traversal ('..') is not allowed");
    }
    if (part === ".git") {
      throw new Error("Access to .git metadata is forbidden");
    }
  }
  return parts.join("/");
}

export function assertWritableRelativePath(rawPath: string): string {
  const rel = normalizeRelativeWorkspacePath(rawPath);
  const first = rel.split("/")[0] ?? "";
  if ((FORBIDDEN_WRITE_PREFIXES as readonly string[]).includes(first)) {
    throw new Error(`Writes under '${first}' are forbidden`);
  }
  return rel;
}

export function resolveSafeChildPath(rootDir: string, relPath: string): string {
  const cleanRel = normalizeRelativeWorkspacePath(relPath);
  const rootResolved = path.resolve(rootDir);
  const target = path.resolve(rootResolved, cleanRel);
  if (target !== rootResolved && !target.startsWith(`${rootResolved}${path.sep}`)) {
    throw new Error("Resolved path escapes workspace");
  }
  // Check symlink escape if root and target (or closest existing parent) exist
  if (fs.existsSync(rootResolved)) {
    const realRoot = fs.realpathSync(rootResolved);
    let check = target;
    while (!fs.existsSync(check) && check !== rootResolved) {
      check = path.dirname(check);
    }
    if (fs.existsSync(check)) {
      const realCheck = fs.realpathSync(check);
      if (realCheck !== realRoot && !realCheck.startsWith(`${realRoot}${path.sep}`)) {
        throw new Error("Symlink escapes workspace");
      }
    }
  }
  return target;
}

export function applySingleEdit(content: string, target: string, replacement: string): string {
  const firstIdx = content.indexOf(target);
  if (firstIdx === -1) {
    throw new Error("Target text was not found in file");
  }
  const secondIdx = content.indexOf(target, firstIdx + 1);
  if (secondIdx !== -1) {
    throw new Error("Target text matched more than once; provide more surrounding context");
  }
  return content.slice(0, firstIdx) + replacement + content.slice(firstIdx + target.length);
}

const ALLOWED_PNPM_FIRST_ARGS = new Set([
  "typecheck",
  "lint",
  "build",
  "test",
  "run",
  "exec",
  "add",
  "install",
  "list",
  "-v",
  "--version",
]);

export function validateSafeCommand(program: string, args: string[]): void {
  if (program !== "pnpm" && program !== "node" && program !== "npx") {
    throw new Error(`Program '${program}' is not on the allow-list`);
  }
  for (const arg of args) {
    if (arg.includes("\0")) {
      throw new Error("Command argument contains null byte");
    }
  }
  if (program === "pnpm") {
    const first = args[0] ?? "";
    if (!ALLOWED_PNPM_FIRST_ARGS.has(first)) {
      throw new Error(`pnpm subcommand '${first}' is not permitted`);
    }
  }
}
