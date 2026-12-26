import { describe, expect, it } from "vitest";
import {
  generateExportDockerfile,
  generateExportEnvExample,
  generateExportReadme,
  isAllowedExportPath,
} from "./export-files.js";

describe("export-files helpers", () => {
  it("excludes secrets, build outputs, git metadata, and traversal paths", () => {
    expect(isAllowedExportPath("src/app/page.tsx")).toBe(true);
    expect(isAllowedExportPath(".env.example")).toBe(true);
    expect(isAllowedExportPath("migrations/0000_init.sql")).toBe(true);
    expect(isAllowedExportPath(".env")).toBe(false);
    expect(isAllowedExportPath(".env.local")).toBe(false);
    expect(isAllowedExportPath(".env.production")).toBe(false);
    expect(isAllowedExportPath("node_modules/next/index.js")).toBe(false);
    expect(isAllowedExportPath(".next/server/app.js")).toBe(false);
    expect(isAllowedExportPath(".git/config")).toBe(false);
    expect(isAllowedExportPath("../secret.txt")).toBe(false);
    expect(isAllowedExportPath("/etc/passwd")).toBe(false);
  });

  it("generates standalone Dockerfile, README, and key-only .env.example", () => {
    const dockerfile = generateExportDockerfile();
    expect(dockerfile).toContain("FROM node:26.15.1-bookworm-slim");
    expect(dockerfile).toContain("/app/.next/standalone");
    expect(dockerfile).toContain("USER 10001:10001");

    const envEx = generateExportEnvExample({
      existingKeys: ["SMTP_HOST", "API_KEY"],
      hasDatabase: true,
    });
    expect(envEx).toContain("API_KEY=");
    expect(envEx).toContain("SMTP_HOST=");
    expect(envEx).toContain("DATABASE_URL=");
    expect(envEx).toContain("BETTER_AUTH_SECRET=");

    const readme = generateExportReadme("My Tasks", "my-tasks");
    expect(readme).toContain("# My Tasks");
    expect(readme).toContain("docker build -t my-tasks:latest .");
  });
});
