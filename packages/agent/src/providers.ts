import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateText, streamText, tool, type LanguageModel } from "ai";
import { z } from "zod";
import type { ProviderTestRequest, ProviderTestResult, ProviderType } from "@localforge/shared";
import { redactSecrets } from "@localforge/shared/crypto";

export interface ProviderCredentials {
  type: ProviderType;
  baseUrl?: string;
  apiKey?: string;
}

export function createLanguageModel(creds: ProviderCredentials, modelId: string): LanguageModel {
  const apiKey = creds.apiKey || undefined;
  const baseURL = creds.baseUrl || undefined;

  switch (creds.type) {
    case "anthropic": {
      if (!apiKey) throw new Error("Anthropic API key is required");
      return createAnthropic({ apiKey, baseURL })(modelId);
    }
    case "openai": {
      if (!apiKey) throw new Error("OpenAI API key is required");
      return createOpenAI({ apiKey, baseURL }).chat(modelId);
    }
    case "google": {
      if (!apiKey) throw new Error("Google API key is required");
      return createGoogleGenerativeAI({ apiKey, baseURL })(modelId);
    }
    case "openai-compatible": {
      if (!baseURL) throw new Error("Base URL is required for OpenAI-compatible providers");
      const compatible = createOpenAICompatible({
        name: "localforge-custom",
        baseURL,
        apiKey: apiKey ?? "local-no-key",
      });
      return compatible.chatModel(modelId);
    }
  }
}

function safeError(err: unknown, secrets: Array<string | undefined>): string {
  const msg = err instanceof Error ? err.message : String(err);
  return redactSecrets(msg, secrets).slice(0, 400);
}

export async function testProviderConfiguration(
  input: ProviderTestRequest,
): Promise<ProviderTestResult> {
  const creds: ProviderCredentials = {
    type: input.type,
    baseUrl: input.baseUrl,
    apiKey: input.apiKey,
  };
  const secrets = [input.apiKey];

  let connection = { ok: false, detail: "Not run", latencyMs: 0 };
  let streaming = { ok: false, detail: "Not run", latencyMs: 0 };
  let toolCalling = { ok: false, detail: "Not run", latencyMs: 0 };
  let coderRefused = false;
  let error: string | null = null;

  // 1. Connection test (small model)
  const connStart = Date.now();
  try {
    const model = createLanguageModel(creds, input.modelRoles.small);
    const res = await generateText({
      model,
      prompt: "Reply with the single word OK.",
      maxOutputTokens: 16,
      abortSignal: AbortSignal.timeout(20_000),
    });
    const text = res.text.trim();
    connection = {
      ok: text.length > 0,
      detail: text.length > 0 ? `Connected (${input.modelRoles.small})` : "Model returned empty output",
      latencyMs: Date.now() - connStart,
    };
  } catch (err) {
    connection = {
      ok: false,
      detail: safeError(err, secrets),
      latencyMs: Date.now() - connStart,
    };
    error = `Connection check failed: ${connection.detail}`;
    return { ok: false, connection, streaming, toolCalling, coderRefused: false, error };
  }

  // 2. Streaming test (planner model)
  const streamStart = Date.now();
  try {
    const model = createLanguageModel(creds, input.modelRoles.planner);
    const res = streamText({
      model,
      prompt: "Reply briefly with: stream ready",
      maxOutputTokens: 24,
      abortSignal: AbortSignal.timeout(20_000),
    });
    let chunks = 0;
    let combined = "";
    for await (const chunk of res.textStream) {
      if (chunk.length > 0) {
        chunks += 1;
        combined += chunk;
      }
    }
    const ok = combined.trim().length > 0 && chunks > 0;
    streaming = {
      ok,
      detail: ok ? `Streamed ${chunks} chunk(s) (${input.modelRoles.planner})` : "Stream produced no text",
      latencyMs: Date.now() - streamStart,
    };
    if (!ok && !error) {
      error = "Streaming check returned no output.";
    }
  } catch (err) {
    streaming = {
      ok: false,
      detail: safeError(err, secrets),
      latencyMs: Date.now() - streamStart,
    };
    error = `Streaming check failed: ${streaming.detail}`;
  }

  // 3. Tool-calling test (coder model — MUST support tool calling!)
  const toolStart = Date.now();
  try {
    const model = createLanguageModel(creds, input.modelRoles.coder);
    const res = await generateText({
      model,
      prompt: 'Call the localforge_ping tool with value "pong". Do not answer with plain text.',
      tools: {
        localforge_ping: tool({
          description: "Verification probe tool for LocalForge setup.",
          inputSchema: z.object({
            value: z.string(),
          }),
        }),
      },
      toolChoice: "auto",
      maxOutputTokens: 64,
      abortSignal: AbortSignal.timeout(20_000),
    });
    const calledPing = res.toolCalls.some((tc) => tc.toolName === "localforge_ping");
    if (calledPing) {
      toolCalling = {
        ok: true,
        detail: `Tool call succeeded (${input.modelRoles.coder})`,
        latencyMs: Date.now() - toolStart,
      };
    } else {
      coderRefused = true;
      toolCalling = {
        ok: false,
        detail: `Model ${input.modelRoles.coder} did not invoke localforge_ping. Refusing coder model without tool calling.`,
        latencyMs: Date.now() - toolStart,
      };
      error = toolCalling.detail;
    }
  } catch (err) {
    coderRefused = true;
    toolCalling = {
      ok: false,
      detail: safeError(err, secrets),
      latencyMs: Date.now() - toolStart,
    };
    error = `Coder model tool-calling test failed: ${toolCalling.detail}`;
  }

  const ok = connection.ok && streaming.ok && toolCalling.ok && !coderRefused;
  return { ok, connection, streaming, toolCalling, coderRefused, error: ok ? null : error };
}
