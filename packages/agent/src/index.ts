import { z } from "zod";
import { DEFAULT_AGENT_LIMITS } from "@localforge/shared";

export const AGENT_TOOL_NAMES = [
  "list_files",
  "read_file",
  "search_code",
  "write_file",
  "edit_file",
  "delete_file",
  "run_command",
  "add_dependency",
  "generate_migration",
  "apply_migration",
  "read_server_logs",
  "read_browser_errors",
  "screenshot",
  "ask_user",
] as const;

export const agentToolNameSchema = z.enum(AGENT_TOOL_NAMES);
export type AgentToolName = z.infer<typeof agentToolNameSchema>;

export const agentLimitsSchema = z.object({
  maxToolCalls: z.number().int().positive().default(DEFAULT_AGENT_LIMITS.maxToolCalls),
  maxDurationSeconds: z
    .number()
    .int()
    .positive()
    .default(DEFAULT_AGENT_LIMITS.maxDurationSeconds),
  maxFixAttempts: z.number().int().positive().default(DEFAULT_AGENT_LIMITS.maxFixAttempts),
  maxTokens: z.number().int().positive().optional(),
});
export type AgentLimits = z.infer<typeof agentLimitsSchema>;

export { DEFAULT_AGENT_LIMITS };
export {
  createLanguageModel,
  testProviderConfiguration,
  type ProviderCredentials,
} from "./providers.js";
export {
  loadGeneratorPrompt,
  runAgentLoop,
  type AgentLoopLimits,
  type AgentLoopResult,
  type AgentWorkspaceAdapter,
  type RunAgentLoopParams,
} from "./loop.js";
