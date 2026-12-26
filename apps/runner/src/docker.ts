import http from "node:http";
import type { RunnerRuntime } from "@localforge/shared";

interface DockerInfoResponse {
  Runtimes?: Record<string, unknown>;
}

export interface DockerResponse {
  status: number;
  body: Buffer;
}

export function dockerRequest(
  socketPath: string,
  method: string,
  path: string,
  jsonBody?: unknown,
  timeoutMs = 15_000,
): Promise<DockerResponse> {
  const payload = jsonBody !== undefined ? Buffer.from(JSON.stringify(jsonBody), "utf8") : undefined;

  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath,
        path,
        method,
        timeout: timeoutMs,
        headers: payload
          ? {
              "content-type": "application/json",
              "content-length": payload.length,
            }
          : undefined,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks),
          });
        });
      },
    );

    req.on("timeout", () => {
      req.destroy(new Error(`Docker API ${method} ${path} timed out`));
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

export async function dockerGetJson<T>(
  socketPath: string,
  path: string,
  timeoutMs = 5_000,
): Promise<T> {
  const res = await dockerRequest(socketPath, "GET", path, undefined, timeoutMs);
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Docker API GET ${path} returned HTTP ${res.status}: ${res.body.toString("utf8").slice(0, 200)}`);
  }
  return JSON.parse(res.body.toString("utf8")) as T;
}

export async function inspectDockerRuntime(options: {
  socketPath: string;
  configuredRuntime: string;
  unsafeRuncAllowed: boolean;
}): Promise<RunnerRuntime> {
  const { socketPath, configuredRuntime, unsafeRuncAllowed } = options;

  try {
    const info = await dockerGetJson<DockerInfoResponse>(socketPath, "/info");
    const availableRuntimes = Object.keys(info.Runtimes ?? {});
    const gvisorAvailable = availableRuntimes.includes("runsc");

    let warning: string | null = null;
    if (!gvisorAvailable && configuredRuntime === "runsc") {
      warning = unsafeRuncAllowed
        ? "gVisor (runsc) is unavailable; ALLOW_UNSAFE_RUNC=true is active. Safe for trusted users only."
        : "gVisor (runsc) is unavailable on this host. Sandbox execution is blocked until runsc is installed or an admin opts into ALLOW_UNSAFE_RUNC=true.";
    } else if (!gvisorAvailable && unsafeRuncAllowed) {
      warning = "Running without gVisor (runsc). Safe for trusted users only.";
    }

    return {
      dockerAvailable: true,
      configuredRuntime,
      availableRuntimes,
      gvisorAvailable,
      unsafeRuncAllowed,
      warning,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Docker socket unreachable";
    return {
      dockerAvailable: false,
      configuredRuntime,
      availableRuntimes: [],
      gvisorAvailable: false,
      unsafeRuncAllowed,
      warning: `Docker engine unavailable: ${message}`,
    };
  }
}
