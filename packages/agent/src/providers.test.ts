import http from "node:http";
import { afterAll, describe, expect, it } from "vitest";
import { testProviderConfiguration } from "./providers.js";

function startMockOpenAIServer(supportTools: boolean) {
  const server = http.createServer(async (req, res) => {
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        stream?: boolean;
        tools?: unknown[];
      };

      if (body.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(
          `data: ${JSON.stringify({
            id: "chatcmpl-1",
            object: "chat.completion.chunk",
            created: 1,
            model: "mock",
            choices: [{ index: 0, delta: { role: "assistant", content: "stream ready" }, finish_reason: null }],
          })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            id: "chatcmpl-1",
            object: "chat.completion.chunk",
            created: 1,
            model: "mock",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          })}\n\n`,
        );
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }

      if (Array.isArray(body.tools) && body.tools.length > 0 && supportTools) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: "chatcmpl-tool",
            object: "chat.completion",
            created: 1,
            model: "mock",
            choices: [
              {
                index: 0,
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    {
                      id: "call_1",
                      type: "function",
                      function: { name: "localforge_ping", arguments: '{"value":"pong"}' },
                    },
                  ],
                },
                finish_reason: "tool_calls",
              },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          }),
        );
        return;
      }

      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: "chatcmpl-plain",
          object: "chat.completion",
          created: 1,
          model: "mock",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: "OK" },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 },
        }),
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  return new Promise<{ url: string; close: () => Promise<void> }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({
        url: `http://127.0.0.1:${port}/v1`,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

describe("testProviderConfiguration", () => {
  const closers: Array<() => Promise<void>> = [];

  afterAll(async () => {
    await Promise.all(closers.map((c) => c()));
  });

  it("passes connection, streaming, and tool-calling checks", async () => {
    const mock = await startMockOpenAIServer(true);
    closers.push(mock.close);

    const res = await testProviderConfiguration({
      type: "openai-compatible",
      baseUrl: mock.url,
      modelRoles: { planner: "mock-p", coder: "mock-c", small: "mock-s" },
    });
    expect(res.ok).toBe(true);
    expect(res.connection.ok).toBe(true);
    expect(res.streaming.ok).toBe(true);
    expect(res.toolCalling.ok).toBe(true);
    expect(res.coderRefused).toBe(false);
  });

  it("refuses a coder model that does not call tools", async () => {
    const mock = await startMockOpenAIServer(false);
    closers.push(mock.close);

    const res = await testProviderConfiguration({
      type: "openai-compatible",
      baseUrl: mock.url,
      modelRoles: { planner: "mock-p", coder: "mock-c", small: "mock-s" },
    });
    expect(res.ok).toBe(false);
    expect(res.connection.ok).toBe(true);
    expect(res.streaming.ok).toBe(true);
    expect(res.toolCalling.ok).toBe(false);
    expect(res.coderRefused).toBe(true);
  });
});
