export const EXCLUDED_EXPORT_DIRS = new Set(["node_modules", ".next", ".git", ".turbo", "coverage"]);

export function isAllowedExportPath(rawPath: string): boolean {
  if (!rawPath || typeof rawPath !== "string") return false;
  if (rawPath.includes("\0")) return false;
  const normalized = rawPath.replace(/\\/g, "/");
  if (!normalized || normalized.startsWith("/") || /^[A-Za-z]:/.test(rawPath)) return false;
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length === 0) return false;
  for (const part of parts) {
    if (part === ".." || part === ".") return false;
    if (EXCLUDED_EXPORT_DIRS.has(part)) return false;
  }
  const base = parts[parts.length - 1] ?? "";
  // Never export real .env secrets (keep .env.example)
  if (base === ".env" || (base.startsWith(".env.") && base !== ".env.example")) {
    return false;
  }
  return true;
}

export function generateExportDockerfile(): string {
  return [
    "FROM node:26.15.1-bookworm-slim AS base",
    "ENV PNPM_HOME=/pnpm",
    "ENV PATH=$PNPM_HOME:$PATH",
    "ENV NEXT_TELEMETRY_DISABLED=1",
    "RUN npm install -g pnpm@12.30.1",
    "WORKDIR /app",
    "",
    "FROM base AS deps",
    "COPY package.json pnpm-lock.yaml* ./",
    "RUN if [ -f pnpm-lock.yaml ]; then pnpm install --frozen-lockfile --ignore-scripts; else pnpm install --ignore-scripts; fi",
    "",
    "FROM base AS build",
    "COPY --from=deps /app/node_modules ./node_modules",
    "COPY . .",
    "ENV NODE_ENV=production",
    "RUN pnpm run build",
    "",
    "FROM node:26.15.1-bookworm-slim AS runtime",
    "WORKDIR /app",
    "ENV NODE_ENV=production",
    "ENV NEXT_TELEMETRY_DISABLED=1",
    "ENV HOSTNAME=0.0.0.0",
    "ENV PORT=3000",
    "RUN groupadd --gid 10001 app && useradd --uid 10001 --gid 10001 --create-home --shell /usr/sbin/nologin app",
    "COPY --from=build --chown=10001:10001 /app/.next/standalone ./",
    "COPY --from=build --chown=10001:10001 /app/.next/static ./.next/static",
    "COPY --from=build --chown=10001:10001 /app/public ./public",
    "USER 10001:10001",
    "EXPOSE 3000",
    'CMD ["node", "server.js"]',
    "",
  ].join("\n");
}

export function generateExportEnvExample(options: {
  existingKeys: string[];
  hasDatabase: boolean;
}): string {
  const keys = new Set<string>(options.existingKeys);
  if (options.hasDatabase) {
    keys.add("DATABASE_URL");
    keys.add("BETTER_AUTH_SECRET");
  }
  const lines = [
    "# Copy to .env and fill in real values before running.",
    "# Secret values are intentionally omitted from exports.",
    "",
  ];
  if (keys.size === 0) {
    lines.push("# DATABASE_URL=postgresql://user:password@localhost:5432/app");
  } else {
    for (const key of Array.from(keys).sort()) {
      if (key === "DATABASE_URL") {
        lines.push("DATABASE_URL=postgresql://user:password@localhost:5432/app");
      } else if (key === "BETTER_AUTH_SECRET") {
        lines.push("BETTER_AUTH_SECRET=replace-with-32-byte-random-secret");
      } else {
        lines.push(`${key}=`);
      }
    }
  }
  lines.push("");
  return lines.join("\n");
}

export function generateExportReadme(projectName: string, slug: string): string {
  return [
    `# ${projectName}`,
    "",
    `Exported standalone Next.js full-stack application (\`${slug}\`) from LocalForge.`,
    "",
    "## Local Development",
    "",
    "```bash",
    "cp .env.example .env",
    "# Edit .env with your PostgreSQL URL and secrets",
    "pnpm install --ignore-scripts",
    "pnpm run db:migrate",
    "pnpm run dev",
    "```",
    "",
    "## Production Build & Run (Docker)",
    "",
    "```bash",
    `docker build -t ${slug}:latest .`,
    `docker run -p 3000:3000 --env-file .env ${slug}:latest`,
    "```",
    "",
    "## Scripts",
    "",
    "- `pnpm run dev` — Start development server",
    "- `pnpm run typecheck` — Strict TypeScript check",
    "- `pnpm run build` — Production Next.js standalone build",
    "- `pnpm run db:migrate` — Apply SQL migrations in `migrations/`",
    "- `GET /api/health` — Health check endpoint",
    "",
  ].join("\n");
}
