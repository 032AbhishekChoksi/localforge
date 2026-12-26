import { describe, expect, it } from "vitest";
import { MockLanguageModelV3 } from "ai/test";
import { runAgentLoop, type AgentWorkspaceAdapter } from "./loop.js";

function createFakeWorkspace() {
  const files = new Map<string, string>([
    ["src/app/page.tsx", "export default function Page() { return <div>BROKEN_SYNTAX</div>; }"],
  ]);
  const commits: string[] = [];
  let buildAttempts = 0;

  const adapter: AgentWorkspaceAdapter = {
    ensurePreviewRunning: async () => undefined,
    listFiles: async () => Array.from(files.keys()),
    readFile: async (p) => {
      const c = files.get(p);
      if (c === undefined) throw new Error(`Missing ${p}`);
      return { path: p, content: c };
    },
    searchCode: async () => [],
    writeFile: async (p, content) => {
      files.set(p, content);
      return { path: p, bytes: content.length };
    },
    editFile: async (p, target, replacement) => {
      const c = files.get(p) ?? "";
      files.set(p, c.replace(target, replacement));
      return { path: p, bytes: (files.get(p) ?? "").length };
    },
    deleteFile: async (p) => {
      files.delete(p);
      return { path: p, deleted: true };
    },
    runCommand: async (_prog, args) => {
      if (args[0] === "typecheck") {
        buildAttempts += 1;
        const content = files.get("src/app/page.tsx") ?? "";
        if (content.includes("BROKEN_SYNTAX")) {
          return { exitCode: 1, stdout: "", stderr: "error TS1005: BROKEN_SYNTAX found in src/app/page.tsx" };
        }
      }
      return { exitCode: 0, stdout: "ok", stderr: "" };
    },
    addDependency: async () => ({ exitCode: 0, stdout: "added", stderr: "" }),
    readServerLogs: async () => [],
    readBrowserErrors: async () => [],
    commit: async (msg) => {
      commits.push(msg);
      return { commitSha: `abc1234${commits.length}`, changed: true };
    },
  };

  return { adapter, files, commits, getBuildAttempts: () => buildAttempts };
}

function makeTextResult(text: string) {
  return {
    content: [{ type: "text" as const, text }],
    finishReason: { unified: "stop" as const, raw: "stop" },
    usage: {
      inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 5, text: 5, reasoning: 0 },
    },
    warnings: [],
  };
}

describe("runAgentLoop", () => {
  it("repairs a deliberately broken build on fix attempt 1 and commits as verified", async () => {
    const ws = createFakeWorkspace();
    const events: string[] = [];

    const planner = new MockLanguageModelV3({
      doGenerate: async () => makeTextResult("1. Inspect page\n2. Verify build\n3. Commit"),
    });

    let coderCall = 0;
    const coder = new MockLanguageModelV3({
      doGenerate: async () => {
        coderCall += 1;
        if (coderCall === 1) {
          // Initial build leaves broken syntax
          return makeTextResult("Initial pass complete.");
        }
        if (coderCall === 2) {
          // Fix attempt calls edit_file to fix the broken syntax
          return {
            content: [
              {
                type: "tool-call" as const,
                toolCallId: "tc_fix_1",
                toolName: "edit_file",
                input: JSON.stringify({
                  path: "src/app/page.tsx",
                  target: "BROKEN_SYNTAX",
                  replacement: "Hello Fixed World",
                }),
              },
            ],
            finishReason: { unified: "tool-calls" as const, raw: "tool_calls" },
            usage: {
              inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
              outputTokens: { total: 15, text: 0, reasoning: 0 },
            },
            warnings: [],
          };
        }
        return makeTextResult("Fixed the syntax error.");
      },
    });

    const result = await runAgentLoop({
      prompt: "Fix the page",
      historySummary: "",
      mode: "build",
      plannerModel: planner,
      coderModel: coder,
      workspace: ws.adapter,
      limits: { maxToolCalls: 20, maxDurationSeconds: 60, maxFixAttempts: 3, maxTokens: 100_000 },
      emit: async (type) => {
        events.push(type);
      },
      setStatus: async () => undefined,
      onTokenUsage: async () => undefined,
      isCancelled: async () => false,
      waitForApproval: async () => ({ approved: true }),
    });

    expect(result.status).toBe("succeeded");
    expect(result.verified).toBe(true);
    expect(result.fixAttempts).toBe(1);
    expect(ws.files.get("src/app/page.tsx")).toContain("Hello Fixed World");
    expect(ws.commits[0]).toMatch(/^Verified:/);
    expect(events).toContain("plan.created");
    expect(events).toContain("verification.result");
    expect(events).toContain("run.completed");
  });
});
