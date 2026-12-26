import { z } from "zod";

/**
 * Lowercase DNS-safe label used for project IDs and published app slugs
 * so Caddy can safely derive container names (`lf-preview-<projectId>`, `lf-app-<slug>`).
 */
export const dnsLabelSchema = z
  .string()
  .min(3)
  .max(48)
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, {
    message: "Must be lowercase DNS-safe (a-z, 0-9, single hyphens, no leading/trailing hyphen)",
  });

export const serviceStatusSchema = z.enum(["ok", "degraded", "error"]);
export type ServiceStatus = z.infer<typeof serviceStatusSchema>;

export const serviceHealthSchema = z.object({
  service: z.string().min(1),
  status: serviceStatusSchema,
  timestamp: z.string().datetime(),
  details: z.record(z.string(), z.unknown()).optional(),
});
export type ServiceHealth = z.infer<typeof serviceHealthSchema>;

export const runnerRuntimeSchema = z.object({
  dockerAvailable: z.boolean(),
  configuredRuntime: z.string().min(1),
  availableRuntimes: z.array(z.string()),
  gvisorAvailable: z.boolean(),
  unsafeRuncAllowed: z.boolean(),
  warning: z.string().nullable(),
});
export type RunnerRuntime = z.infer<typeof runnerRuntimeSchema>;

export const runStatusSchema = z.enum([
  "queued",
  "planning",
  "awaiting_approval",
  "building",
  "verifying",
  "fixing",
  "succeeded",
  "failed",
  "cancelled",
]);
export type RunStatus = z.infer<typeof runStatusSchema>;

export const eventTypeSchema = z.enum([
  "run.status",
  "plan.created",
  "task.updated",
  "message.delta",
  "tool.started",
  "tool.finished",
  "file.changed",
  "command.output",
  "verification.result",
  "preview.ready",
  "run.completed",
  "run.failed",
]);
export type EventType = z.infer<typeof eventTypeSchema>;

export const runEventSchema = z.object({
  id: z.string().min(1),
  runId: z.string().min(1),
  seq: z.number().int().nonnegative(),
  type: eventTypeSchema,
  payload: z.record(z.string(), z.unknown()),
  createdAt: z.string().datetime(),
});
export type RunEvent = z.infer<typeof runEventSchema>;

export const DEFAULT_AGENT_LIMITS = {
  maxToolCalls: 40,
  maxDurationSeconds: 20 * 60,
  maxFixAttempts: 3,
} as const;

/* -------------------------------------------------------------------------- */
/* Phase 1: Auth, Invites, Projects, AI Providers                              */
/* -------------------------------------------------------------------------- */

export const userRoleSchema = z.enum(["admin", "user"]);
export type UserRole = z.infer<typeof userRoleSchema>;

export const registerInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(80),
  email: z.string().trim().toLowerCase().email("Valid email is required").max(255),
  password: z
    .string()
    .min(10, "Password must be at least 10 characters")
    .max(128, "Password is too long"),
  inviteToken: z.string().trim().min(16).max(200).optional(),
});
export type RegisterInput = z.infer<typeof registerInputSchema>;

export const createInviteInputSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(255).optional(),
  expiresInHours: z.number().int().min(1).max(24 * 30).default(72),
});
export type CreateInviteInput = z.infer<typeof createInviteInputSchema>;

export const projectStatusSchema = z.enum(["idle", "building", "preview_running", "published", "error"]);
export type ProjectStatus = z.infer<typeof projectStatusSchema>;

export const createProjectInputSchema = z.object({
  name: z.string().trim().min(1, "Project name is required").max(80),
  slug: dnsLabelSchema.optional(),
  templateId: z.string().trim().min(1).max(120).optional(),
  designSystemId: z.string().trim().min(1).max(120).optional(),
});
export type CreateProjectInput = z.infer<typeof createProjectInputSchema>;

export const updateProjectInputSchema = z.object({
  name: z.string().trim().min(1, "Project name is required").max(80),
});
export type UpdateProjectInput = z.infer<typeof updateProjectInputSchema>;

export function toDnsSlug(input: string): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  const safe = base.length >= 3 ? base : `app-${base || "project"}`;
  return safe.replace(/-+$/g, "");
}

export const providerTypeSchema = z.enum([
  "anthropic",
  "openai",
  "google",
  "openai-compatible",
]);
export type ProviderType = z.infer<typeof providerTypeSchema>;

export const modelRolesSchema = z.object({
  planner: z.string().trim().min(1, "Planner model is required").max(200),
  coder: z.string().trim().min(1, "Coder model is required").max(200),
  small: z.string().trim().min(1, "Small model is required").max(200),
});
export type ModelRoles = z.infer<typeof modelRolesSchema>;

export const providerConfigInputSchema = z
  .object({
    name: z.string().trim().min(1, "Provider name is required").max(80),
    type: providerTypeSchema,
    baseUrl: z
      .string()
      .trim()
      .url("Base URL must be a valid http/https URL")
      .refine((v) => v.startsWith("http://") || v.startsWith("https://"), {
        message: "Only http:// and https:// URLs are allowed",
      })
      .optional(),
    apiKey: z.string().trim().max(500).optional(),
    modelRoles: modelRolesSchema,
    defaultTokenLimit: z.number().int().min(1000).max(2_000_000).default(100_000),
    setActive: z.boolean().default(true),
  })
  .superRefine((val, ctx) => {
    if (val.type === "openai-compatible" && !val.baseUrl) {
      ctx.addIssue({
        code: "custom",
        path: ["baseUrl"],
        message: "Base URL is required for OpenAI-compatible providers",
      });
    }
    if (val.type !== "openai-compatible" && !val.apiKey) {
      ctx.addIssue({
        code: "custom",
        path: ["apiKey"],
        message: "API key is required for this provider",
      });
    }
  });
export type ProviderConfigInput = z.infer<typeof providerConfigInputSchema>;

export const providerTestRequestSchema = z.object({
  type: providerTypeSchema,
  baseUrl: z.string().trim().url().optional(),
  apiKey: z.string().trim().max(500).optional(),
  modelRoles: modelRolesSchema,
});
export type ProviderTestRequest = z.infer<typeof providerTestRequestSchema>;

export const providerTestCheckSchema = z.object({
  ok: z.boolean(),
  detail: z.string(),
  latencyMs: z.number().nonnegative(),
});

export const providerTestResultSchema = z.object({
  ok: z.boolean(),
  connection: providerTestCheckSchema,
  streaming: providerTestCheckSchema,
  toolCalling: providerTestCheckSchema,
  coderRefused: z.boolean(),
  error: z.string().nullable(),
});
export type ProviderTestResult = z.infer<typeof providerTestResultSchema>;

export const publicProviderSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: providerTypeSchema,
  baseUrl: z.string().nullable(),
  hasApiKey: z.boolean(),
  modelRoles: modelRolesSchema,
  defaultTokenLimit: z.number().int(),
  isActive: z.boolean(),
  lastTestedAt: z.string().nullable(),
  lastTestStatus: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PublicProvider = z.infer<typeof publicProviderSchema>;

/* -------------------------------------------------------------------------- */
/* Phase 2: Sandbox & Preview                                                 */
/* -------------------------------------------------------------------------- */

export const sandboxStateSchema = z.enum([
  "stopped",
  "starting",
  "running",
  "error",
]);
export type SandboxState = z.infer<typeof sandboxStateSchema>;

export const sandboxStatusSchema = z.object({
  projectId: dnsLabelSchema,
  status: sandboxStateSchema,
  running: z.boolean(),
  runtime: z.string().nullable(),
  previewReady: z.boolean(),
  idleSeconds: z.number().nonnegative(),
  warning: z.string().nullable(),
  error: z.string().nullable(),
});
export type SandboxStatus = z.infer<typeof sandboxStatusSchema>;

export const sandboxLogsSchema = z.object({
  projectId: dnsLabelSchema,
  lines: z.array(z.string()),
});
export type SandboxLogs = z.infer<typeof sandboxLogsSchema>;

export const previewSessionResponseSchema = z.object({
  sandbox: sandboxStatusSchema,
  previewUrl: z.string().url(),
  previewOrigin: z.string().url(),
});
export type PreviewSessionResponse = z.infer<typeof previewSessionResponseSchema>;

/* -------------------------------------------------------------------------- */
/* Phase 3: Chats, Messages, Runs, Events, Versions, Tools                    */
/* -------------------------------------------------------------------------- */

export const chatModeSchema = z.enum(["plan", "build"]);
export type ChatMode = z.infer<typeof chatModeSchema>;

export const createChatInputSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  mode: chatModeSchema.default("build"),
});
export type CreateChatInput = z.infer<typeof createChatInputSchema>;

export const sendMessageInputSchema = z.object({
  content: z.string().trim().min(1, "Message cannot be empty").max(16_000),
  mode: chatModeSchema.optional(),
  attachments: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(120),
        mimeType: z.enum(["image/png", "image/jpeg", "image/webp"]),
        dataUrl: z
          .string()
          .max(2_800_000)
          .refine((v) => /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v)),
      }),
    )
    .max(3)
    .optional(),
});
export type SendMessageInput = z.infer<typeof sendMessageInputSchema>;

export const answerRunInputSchema = z.object({
  answer: z.string().trim().min(1).max(8_000),
});
export type AnswerRunInput = z.infer<typeof answerRunInputSchema>;

export const approveRunInputSchema = z.object({
  approved: z.boolean().default(true),
  feedback: z.string().trim().max(4_000).optional(),
});
export type ApproveRunInput = z.infer<typeof approveRunInputSchema>;

export const ALLOWED_COMMAND_PROGRAMS = ["pnpm", "node", "npx"] as const;

export const runCommandInputSchema = z.object({
  program: z.enum(ALLOWED_COMMAND_PROGRAMS),
  args: z.array(z.string().max(500)).max(32),
  timeoutMs: z.number().int().min(1000).max(300_000).default(120_000),
});
export type RunCommandInput = z.infer<typeof runCommandInputSchema>;

export const writeFileInputSchema = z.object({
  path: z.string().min(1).max(400),
  content: z.string().max(512_000),
});

export const editFileInputSchema = z.object({
  path: z.string().min(1).max(400),
  target: z.string().min(1).max(200_000),
  replacement: z.string().max(200_000),
});

export const deleteFileInputSchema = z.object({
  path: z.string().min(1).max(400),
});

export const readFileInputSchema = z.object({
  path: z.string().min(1).max(400),
});

export const searchCodeInputSchema = z.object({
  query: z.string().min(1).max(200),
  maxResults: z.number().int().min(1).max(100).default(30),
});

export const addDependencyInputSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(214)
    .regex(/^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/, "Invalid npm package name"),
  version: z
    .string()
    .min(1)
    .max(64)
    .regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z-.]+)?$/, "Version must be an exact pinned semver (e.g. 1.2.3)"),
  dev: z.boolean().default(false),
});

export const gitCommitRequestSchema = z.object({
  message: z.string().trim().min(1).max(200),
  summary: z.string().trim().max(2000).optional(),
});

export const gitRestoreRequestSchema = z.object({
  commitSha: z.string().regex(/^[0-9a-f]{7,40}$/, "Invalid commit SHA"),
  message: z.string().trim().min(1).max(200).optional(),
});

export const tokenUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative().default(0),
  outputTokens: z.number().int().nonnegative().default(0),
  totalTokens: z.number().int().nonnegative().default(0),
});
export type TokenUsage = z.infer<typeof tokenUsageSchema>;

/* -------------------------------------------------------------------------- */
/* Phase 4: Per-project Databases, Env Vars & Migrations                      */
/* -------------------------------------------------------------------------- */

export const environmentSchema = z.enum(["preview", "production"]);
export type AppEnvironment = z.infer<typeof environmentSchema>;

export const envVarKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Z][A-Z0-9_]*$/, "Environment variable key must be UPPER_SNAKE_CASE");

export const upsertEnvVarInputSchema = z.object({
  environment: environmentSchema,
  key: envVarKeySchema,
  value: z.string().max(16_000),
});
export type UpsertEnvVarInput = z.infer<typeof upsertEnvVarInputSchema>;

export const deleteEnvVarInputSchema = z.object({
  environment: environmentSchema,
  key: envVarKeySchema,
});

export const sqlIdentifierSchema = z
  .string()
  .min(1)
  .max(63)
  .regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/, "Invalid SQL identifier");

export const generateMigrationInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9_-]*$/, "Migration name must be lowercase alphanumeric with hyphens/underscores"),
  sql: z.string().trim().min(1).max(200_000),
});

export const applyMigrationInputSchema = z.object({
  file: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9_.-]+\.sql$/, "Migration filename must end with .sql"),
  environment: environmentSchema.default("preview"),
  approvedDestructive: z.boolean().default(false),
});

export const publicEnvVarSchema = z.object({
  id: z.string(),
  environment: environmentSchema,
  key: z.string(),
  hasValue: z.boolean(),
  updatedAt: z.string(),
});
export type PublicEnvVar = z.infer<typeof publicEnvVarSchema>;

export const publicDatabaseInfoSchema = z.object({
  environment: environmentSchema,
  dbName: z.string(),
  dbUser: z.string(),
  createdAt: z.string(),
});
export type PublicDatabaseInfo = z.infer<typeof publicDatabaseInfoSchema>;

export { analyzeSqlDestructiveness, type DestructiveSqlFinding, type SqlSafetyAnalysis } from "./sql-safety.js";

/* -------------------------------------------------------------------------- */
/* Phase 5: Code editor, Diff view & Visual Design Mode                       */
/* -------------------------------------------------------------------------- */

export const renameFileInputSchema = z.object({
  from: z.string().min(1).max(400),
  to: z.string().min(1).max(400),
});
export type RenameFileInput = z.infer<typeof renameFileInputSchema>;

export const saveFileWithHashInputSchema = z.object({
  path: z.string().min(1).max(400),
  content: z.string().max(512_000),
  expectedHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  commitMessage: z.string().trim().min(1).max(200).optional(),
});
export type SaveFileWithHashInput = z.infer<typeof saveFileWithHashInputSchema>;

export const commitBatchInputSchema = z.object({
  message: z.string().trim().min(1).max(200).default("Manual edits"),
});
export type CommitBatchInput = z.infer<typeof commitBatchInputSchema>;

export const designSelectedElementSchema = z.object({
  tagName: z.string().min(1).max(64),
  sourceFile: z.string().min(1).max(400),
  sourceLine: z.number().int().positive(),
  sourceColumn: z.number().int().positive().optional(),
  text: z.string().max(1000).nullable(),
  className: z.string().max(2000),
  computed: z
    .object({
      color: z.string().max(64).optional(),
      backgroundColor: z.string().max(64).optional(),
      fontSize: z.string().max(64).optional(),
      fontWeight: z.string().max(64).optional(),
      padding: z.string().max(64).optional(),
      margin: z.string().max(64).optional(),
      borderRadius: z.string().max(64).optional(),
      borderWidth: z.string().max(64).optional(),
      borderColor: z.string().max(64).optional(),
    })
    .optional(),
});
export type DesignSelectedElement = z.infer<typeof designSelectedElementSchema>;

export {
  applyDesignEditInputSchema,
  applyDesignEditToSource,
  designEditChangesSchema,
  mergeTailwindClasses,
  safeTailwindTokenSchema,
  type ApplyDesignEditInput,
  type ApplyDesignEditResult,
  type DesignEditChanges,
} from "./design-mode.js";

/* -------------------------------------------------------------------------- */
/* Phase 6: Publish, Rollback & ZIP Export                                    */
/* -------------------------------------------------------------------------- */

export const deploymentStatusSchema = z.enum([
  "building",
  "health_checking",
  "active",
  "inactive",
  "rolled_back",
  "failed",
]);
export type DeploymentStatus = z.infer<typeof deploymentStatusSchema>;

export const MAX_RETAINED_RELEASES = 3;

export const publishInputSchema = z.object({
  versionId: z.string().min(1).max(120).optional(),
  approvedDestructive: z.boolean().default(false),
});
export type PublishInput = z.infer<typeof publishInputSchema>;

export const rollbackInputSchema = z.object({
  acknowledgeDbNotRolledBack: z.boolean().default(false),
});
export type RollbackInput = z.infer<typeof rollbackInputSchema>;

export const publicDeploymentSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  versionId: z.string().nullable(),
  slug: z.string(),
  commitSha: z.string(),
  releaseRef: z.string(),
  url: z.string(),
  status: deploymentStatusSchema,
  isActive: z.boolean(),
  dbBackupRef: z.string().nullable(),
  error: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PublicDeployment = z.infer<typeof publicDeploymentSchema>;

export {
  EXCLUDED_EXPORT_DIRS,
  generateExportDockerfile,
  generateExportEnvExample,
  generateExportReadme,
  isAllowedExportPath,
} from "./export-files.js";

/* -------------------------------------------------------------------------- */
/* Phase 7: Templates, Design Systems, Vision Attachments, GitHub Sync        */
/* -------------------------------------------------------------------------- */

export const chatAttachmentSchema = z.object({
  name: z.string().trim().min(1).max(120),
  mimeType: z.enum(["image/png", "image/jpeg", "image/webp"]),
  dataUrl: z
    .string()
    .max(2_800_000, "Image attachment exceeds ~2MB limit")
    .refine(
      (v) => /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v),
      "Attachment must be a base64 PNG, JPEG, or WebP data URL",
    ),
});
export type ChatAttachment = z.infer<typeof chatAttachmentSchema>;

export const createTemplateInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).default(""),
  definition: z.object({
    category: z.enum(["blank", "dashboard", "crud", "landing", "custom"]).default("custom"),
    files: z.record(z.string(), z.string()),
  }),
});

export const createDesignSystemInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).default(""),
  definition: z.object({
    colors: z.object({
      primary: z.string().trim().min(1).max(32),
      background: z.string().trim().min(1).max(32),
      surface: z.string().trim().min(1).max(32),
      text: z.string().trim().min(1).max(32),
      muted: z.string().trim().min(1).max(32),
      accent: z.string().trim().min(1).max(32),
      border: z.string().trim().min(1).max(32),
    }),
    typography: z.object({
      fontSans: z.string().trim().min(1).max(160),
      fontMono: z.string().trim().min(1).max(160),
      headingScale: z.enum(["compact", "balanced", "expressive"]).default("balanced"),
    }),
    spacing: z.object({
      unitPx: z.number().int().min(2).max(12).default(4),
      containerMaxWidth: z.string().trim().min(1).max(32).default("1200px"),
    }),
    radius: z.object({
      sm: z.string().trim().min(1).max(24).default("6px"),
      md: z.string().trim().min(1).max(24).default("10px"),
      lg: z.string().trim().min(1).max(24).default("14px"),
    }),
    styleRules: z.string().trim().max(4000).default(""),
  }),
});

export const applyDesignSystemInputSchema = z.object({
  designSystemId: z.string().min(1).max(120).nullable(),
});

export const githubConnectInputSchema = z.object({
  repoOwner: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_.-]+$/),
  repoName: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_.-]+$/),
  defaultBranch: z.string().trim().min(1).max(100).default("main"),
  token: z.string().trim().min(10).max(300).optional(),
});

export const githubPushInputSchema = z.object({
  chatId: z.string().trim().min(1).max(120),
  title: z.string().trim().min(1).max(120).optional(),
  body: z.string().trim().max(4000).optional(),
});

export const screenshotInputSchema = z.object({
  route: z.string().trim().min(1).max(200).default("/"),
  width: z.number().int().min(320).max(1920).default(1280),
});

export { BUILTIN_TEMPLATES, templateDefinitionSchema, type BuiltinTemplate, type TemplateDefinition } from "./templates.js";
export {
  BUILTIN_DESIGN_SYSTEMS,
  designSystemDefinitionSchema,
  renderDesignSystemMarkdown,
  type BuiltinDesignSystem,
  type DesignSystemDefinition,
} from "./design-systems.js";
export {
  buildSyncBranchName,
  validateImportedRepo,
  type RepoValidationResult,
} from "./github-validation.js";
