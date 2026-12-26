import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { commitWorkTree, getCommitDiff, listCommits, restoreAsNewCommit } from "./git.js";
import {
  applySingleEdit,
  assertWritableRelativePath,
  normalizeRelativeWorkspacePath,
  resolveSafeChildPath,
  validateSafeCommand,
} from "./workspace-guard.js";

describe("workspace-guard", () => {
  it("normalizes valid paths and blocks traversal, absolute, and .git paths", () => {
    expect(normalizeRelativeWorkspacePath("src/app/page.tsx")).toBe("src/app/page.tsx");
    expect(() => normalizeRelativeWorkspacePath("../etc/passwd")).toThrow();
    expect(() => normalizeRelativeWorkspacePath("/etc/passwd")).toThrow();
    expect(() => normalizeRelativeWorkspacePath(".git/config")).toThrow();
    expect(() => assertWritableRelativePath("node_modules/pkg/index.js")).toThrow();
    expect(() => assertWritableRelativePath(".next/types.ts")).toThrow();
  });

  it("blocks escaping workspace root", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lf-guard-"));
    try {
      expect(resolveSafeChildPath(root, "src/a.ts")).toBe(path.join(root, "src", "a.ts"));
      expect(() => resolveSafeChildPath(root, "../outside.ts")).toThrow();
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("enforces single-match edit_file replacements", () => {
    expect(applySingleEdit("hello world", "world", "localforge")).toBe("hello localforge");
    expect(() => applySingleEdit("a b a", "a", "x")).toThrow(/more than once/);
    expect(() => applySingleEdit("hello", "missing", "x")).toThrow(/not found/);
  });

  it("restricts run_command to allow-listed programs", () => {
    expect(() => validateSafeCommand("pnpm", ["typecheck"])).not.toThrow();
    expect(() => validateSafeCommand("node", ["-v"])).not.toThrow();
    expect(() => validateSafeCommand("sh", ["-c", "id"])).toThrow();
    expect(() => validateSafeCommand("pnpm", ["dlx", "evil"])).toThrow();
  });
});

describe("external Git versioning", () => {
  it("commits and restores earlier version by creating a new commit without rewriting history", async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "lf-git-test-"));
    const gitBase = path.join(base, "git");
    const wt1 = path.join(base, "wt1");
    const wtRestore = path.join(base, "wt-restore");
    fs.mkdirSync(wt1, { recursive: true });

    try {
      fs.writeFileSync(path.join(wt1, "index.txt"), "version 1\n", "utf8");
      const c1 = await commitWorkTree(gitBase, "proj-git01", wt1, "Initial");
      expect(c1.changed).toBe(true);

      fs.writeFileSync(path.join(wt1, "index.txt"), "version 2\n", "utf8");
      const c2 = await commitWorkTree(gitBase, "proj-git01", wt1, "Update v2");
      expect(c2.commitSha).not.toBe(c1.commitSha);

      const restored = await restoreAsNewCommit(gitBase, "proj-git01", c1.commitSha, wtRestore);
      expect(restored.commitSha).not.toBe(c1.commitSha);
      expect(restored.commitSha).not.toBe(c2.commitSha);
      expect(fs.readFileSync(path.join(wtRestore, "index.txt"), "utf8")).toBe("version 1\n");

      const log = await listCommits(gitBase, "proj-git01");
      expect(log.length).toBe(3);
      expect(log[0]!.sha).toBe(restored.commitSha);
      expect(log[1]!.sha).toBe(c2.commitSha);
      expect(log[2]!.sha).toBe(c1.commitSha);

      const rootDiff = await getCommitDiff(gitBase, "proj-git01", c1.commitSha);
      expect(rootDiff.baseSha).toBeNull();
      expect(rootDiff.diff).toContain("+version 1");
      expect(rootDiff.files).toEqual([{ path: "index.txt", additions: 1, deletions: 0 }]);

      const v2Diff = await getCommitDiff(gitBase, "proj-git01", c2.commitSha);
      expect(v2Diff.baseSha).toBe(c1.commitSha);
      expect(v2Diff.diff).toContain("-version 1");
      expect(v2Diff.diff).toContain("+version 2");
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});
