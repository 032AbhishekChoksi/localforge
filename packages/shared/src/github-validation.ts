export interface RepoValidationResult {
  supported: boolean;
  framework: "nextjs" | null;
  reason: string | null;
  warnings: string[];
}

const UNSUPPORTED_FILE_PATTERNS: Array<{ match: RegExp; reason: string }> = [
  { match: /(?:^|\/)pubspec\.yaml$/i, reason: "Flutter mobile/desktop projects are not supported. LocalForge imports Next.js web apps only." },
  { match: /\.xcodeproj(?:\/|$)/i, reason: "Native iOS/macOS Xcode projects are not supported. LocalForge imports Next.js web apps only." },
  { match: /(?:^|\/)android\/build\.gradle/i, reason: "Native Android projects are not supported. LocalForge imports Next.js web apps only." },
  { match: /(?:^|\/)src-tauri\//i, reason: "Tauri desktop projects are not supported. LocalForge imports Next.js web apps only." },
  { match: /(?:^|\/)capacitor\.config\./i, reason: "Capacitor hybrid mobile projects are not supported. LocalForge imports Next.js web apps only." },
  { match: /(?:^|\/)ionic\.config\.json$/i, reason: "Ionic mobile projects are not supported. LocalForge imports Next.js web apps only." },
  { match: /(?:^|\/)app\.json$/i, reason: "Checked via dependencies for Expo/React Native." },
];

const UNSUPPORTED_DEPS: Array<{ dep: string; label: string }> = [
  { dep: "expo", label: "Expo" },
  { dep: "react-native", label: "React Native" },
  { dep: "electron", label: "Electron" },
  { dep: "@tauri-apps/api", label: "Tauri" },
  { dep: "@capacitor/core", label: "Capacitor" },
  { dep: "@ionic/react", label: "Ionic" },
  { dep: "@ionic/core", label: "Ionic" },
];

/**
 * Validates that an imported GitHub repository is a supported Next.js web project.
 * Rejects native, cross-platform mobile/desktop, and non-Next.js repos with clear reasons.
 */
export function validateImportedRepo(
  filePaths: string[],
  packageJsonRaw: string | null,
): RepoValidationResult {
  const normalized = filePaths.map((p) => p.replace(/\\/g, "/").replace(/^\/+/, ""));

  for (const rule of UNSUPPORTED_FILE_PATTERNS) {
    if (rule.match.source.includes("app\\.json")) continue;
    if (normalized.some((p) => rule.match.test(p))) {
      return { supported: false, framework: null, reason: rule.reason, warnings: [] };
    }
  }

  if (!packageJsonRaw) {
    return {
      supported: false,
      framework: null,
      reason: "Repository is missing a root package.json. LocalForge v1 imports Next.js web projects only.",
      warnings: [],
    };
  }

  let pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  try {
    pkg = JSON.parse(packageJsonRaw) as typeof pkg;
  } catch {
    return {
      supported: false,
      framework: null,
      reason: "Root package.json is not valid JSON.",
      warnings: [],
    };
  }

  const allDeps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };

  for (const bad of UNSUPPORTED_DEPS) {
    if (bad.dep in allDeps) {
      return {
        supported: false,
        framework: null,
        reason: `Detected ${bad.label} dependency ('${bad.dep}'). LocalForge builds responsive web apps only (Next.js in v1).`,
        warnings: [],
      };
    }
  }

  if (!("next" in allDeps)) {
    return {
      supported: false,
      framework: null,
      reason: "No 'next' dependency found in package.json. LocalForge v1 only supports Next.js web projects.",
      warnings: [],
    };
  }

  const hasAppRouter = normalized.some(
    (p) => p.startsWith("app/") || p.startsWith("src/app/"),
  );
  const hasPagesRouter = normalized.some(
    (p) => p.startsWith("pages/") || p.startsWith("src/pages/"),
  );

  if (!hasAppRouter && !hasPagesRouter) {
    return {
      supported: false,
      framework: null,
      reason: "Next.js dependency found, but neither app/, src/app/, pages/, nor src/pages/ exists in the repository.",
      warnings: [],
    };
  }

  const warnings: string[] = [];
  if (!hasAppRouter && hasPagesRouter) {
    warnings.push("Repository uses the Pages Router. App Router is recommended for full LocalForge feature support.");
  }
  if (!normalized.some((p) => p.startsWith("next.config."))) {
    warnings.push("No next.config.* found; LocalForge will keep default Next.js settings.");
  }

  return { supported: true, framework: "nextjs", reason: null, warnings };
}

/**
 * Strictly constructs a safe sync branch name under `localforge/<chat-id>`.
 * Guarantees LocalForge never pushes directly to default/protected branches.
 */
export function buildSyncBranchName(chatId: string): string {
  const safe = chatId
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  if (!safe) {
    throw new Error("Invalid chat ID for GitHub sync branch");
  }
  return `localforge/${safe}`;
}
