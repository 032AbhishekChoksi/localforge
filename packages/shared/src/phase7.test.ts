import { describe, expect, it } from "vitest";
import { buildSyncBranchName, validateImportedRepo } from "./github-validation.js";
import { BUILTIN_DESIGN_SYSTEMS, renderDesignSystemMarkdown } from "./design-systems.js";
import { BUILTIN_TEMPLATES } from "./templates.js";

describe("Phase 7 templates, design systems, and GitHub validation", () => {
  it("provides all 4 original starter templates with health routes", () => {
    expect(BUILTIN_TEMPLATES.map((t) => t.id)).toEqual([
      "tpl-blank",
      "tpl-dashboard-auth",
      "tpl-crud-admin",
      "tpl-landing-contact",
    ]);
    for (const tpl of BUILTIN_TEMPLATES) {
      expect(tpl.definition.files["src/app/api/health/route.ts"]).toBeTruthy();
      expect(tpl.definition.files["src/app/page.tsx"]).toBeTruthy();
    }
  });

  it("renders design system tokens into Markdown instructions", () => {
    const ds = BUILTIN_DESIGN_SYSTEMS[0]!;
    const md = renderDesignSystemMarkdown(ds.name, ds.definition);
    expect(md).toContain("Slate Precision");
    expect(md).toContain(ds.definition.colors.primary);
    expect(md).toContain("## Style Rules");
  });

  it("accepts Next.js web repos and rejects native/non-Next.js repos clearly", () => {
    const ok = validateImportedRepo(
      ["package.json", "next.config.ts", "src/app/page.tsx"],
      JSON.stringify({ dependencies: { next: "16.5.3", react: "19.3.1" } }),
    );
    expect(ok.supported).toBe(true);
    expect(ok.framework).toBe("nextjs");

    const expo = validateImportedRepo(
      ["package.json", "App.tsx"],
      JSON.stringify({ dependencies: { expo: "52.0.0", "react-native": "0.76.0" } }),
    );
    expect(expo.supported).toBe(false);
    expect(expo.reason).toMatch(/Expo|React Native|web apps only/i);

    const flutter = validateImportedRepo(["pubspec.yaml", "lib/main.dart"], null);
    expect(flutter.supported).toBe(false);
    expect(flutter.reason).toMatch(/Flutter/i);

    const viteOnly = validateImportedRepo(
      ["package.json", "src/main.tsx"],
      JSON.stringify({ dependencies: { vite: "6.0.0", react: "19.0.0" } }),
    );
    expect(viteOnly.supported).toBe(false);
    expect(viteOnly.reason).toMatch(/next/i);
  });

  it("always formats GitHub sync branches under localforge/<chat-id>", () => {
    expect(buildSyncBranchName("chat-abc123")).toBe("localforge/chat-abc123");
    expect(buildSyncBranchName("MAIN/../../evil")).toBe("localforge/main-evil");
  });
});
