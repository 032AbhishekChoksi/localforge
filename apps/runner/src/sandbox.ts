import { dockerGetJson, dockerRequest, inspectDockerRuntime } from "./docker.js";
import type { SandboxLogs, SandboxStatus } from "@localforge/shared";

export interface SandboxManagerConfig {
  socketPath: string;
  sandboxImage: string;
  configuredRuntime: string;
  unsafeRuncAllowed: boolean;
  caddyContainerName: string;
  postgresAppsContainerName: string;
  memoryMb: number;
  cpus: number;
  pidsLimit: number;
  idleMinutes: number;
}

export class SandboxRuntimeBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SandboxRuntimeBlockedError";
  }
}

interface DockerNetworkSummary {
  Id: string;
  Name: string;
  IPAM?: {
    Config?: Array<{ Subnet?: string }>;
  };
}

interface DockerContainerInspect {
  Id: string;
  State?: {
    Status?: string;
    Running?: boolean;
  };
  HostConfig?: {
    Runtime?: string;
  };
}

export function containerName(projectId: string): string {
  return `lf-preview-${projectId}`;
}

export function networkName(projectId: string): string {
  return `lf-net-${projectId}`;
}

export function volumeName(projectId: string): string {
  return `lf-ws-${projectId}`;
}

/**
 * Demultiplex Docker container log stream framing (8-byte header per frame).
 * Falls back to raw UTF-8 lines when TTY mode or unframed output is encountered.
 */
export function demuxDockerLogs(buffer: Buffer): string[] {
  if (buffer.length === 0) return [];

  const chunks: string[] = [];
  let offset = 0;
  let framed = false;

  while (offset + 8 <= buffer.length) {
    const streamType = buffer[offset];
    const zero1 = buffer[offset + 1];
    const zero2 = buffer[offset + 2];
    const zero3 = buffer[offset + 3];
    if ((streamType === 1 || streamType === 2) && zero1 === 0 && zero2 === 0 && zero3 === 0) {
      const size = buffer.readUInt32BE(offset + 4);
      if (offset + 8 + size <= buffer.length) {
        framed = true;
        chunks.push(buffer.subarray(offset + 8, offset + 8 + size).toString("utf8"));
        offset += 8 + size;
        continue;
      }
    }
    break;
  }

  const text = framed ? chunks.join("") : buffer.toString("utf8");
  return text
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0);
}

/**
 * Choose an unused /24 subnet inside 10.200.0.0/16 so Caddy can explicitly reject
 * any request originating from sandbox networks (10.200.0.0/16) targeting the builder.
 */
export function pickSandboxSubnet(usedSubnets: Iterable<string>): string {
  const used = new Set<string>(usedSubnets);
  for (let octet = 1; octet <= 254; octet++) {
    const candidate = `10.200.${octet}.0/24`;
    if (!used.has(candidate)) {
      return candidate;
    }
  }
  throw new Error("Exhausted sandbox network subnet pool (10.200.1-254.0/24)");
}

export class SandboxManager {
  private readonly lastActivity = new Map<string, number>();
  private reaperTimer: NodeJS.Timeout | null = null;

  constructor(private readonly config: SandboxManagerConfig) {}

  startIdleReaper(): void {
    if (this.reaperTimer) return;
    this.reaperTimer = setInterval(() => {
      void this.reapIdleSandboxes();
    }, 60_000);
    this.reaperTimer.unref();
  }

  stopIdleReaper(): void {
    if (this.reaperTimer) {
      clearInterval(this.reaperTimer);
      this.reaperTimer = null;
    }
  }

  touch(projectId: string): void {
    this.lastActivity.set(projectId, Date.now());
  }

  private async reapIdleSandboxes(): Promise<void> {
    const maxIdleMs = this.config.idleMinutes * 60_000;
    const now = Date.now();
    for (const [projectId, last] of Array.from(this.lastActivity.entries())) {
      if (now - last >= maxIdleMs) {
        console.log(`[runner] stopping idle sandbox ${projectId}`);
        await this.stopSandbox(projectId).catch((err) => {
          console.error(`[runner] idle stop failed for ${projectId}:`, err);
        });
      }
    }
  }

  private async getContainer(projectId: string): Promise<DockerContainerInspect | null> {
    const res = await dockerRequest(
      this.config.socketPath,
      "GET",
      `/containers/${encodeURIComponent(containerName(projectId))}/json`,
    );
    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Docker inspect failed (HTTP ${res.status})`);
    }
    return JSON.parse(res.body.toString("utf8")) as DockerContainerInspect;
  }

  private async ensureProjectNetwork(projectId: string): Promise<string> {
    const name = networkName(projectId);
    const existing = await dockerRequest(
      this.config.socketPath,
      "GET",
      `/networks/${encodeURIComponent(name)}`,
    );
    if (existing.status === 200) {
      const parsed = JSON.parse(existing.body.toString("utf8")) as DockerNetworkSummary;
      return parsed.Id;
    }

    const list = await dockerGetJson<DockerNetworkSummary[]>(this.config.socketPath, "/networks");
    const usedSubnets: string[] = [];
    for (const net of list) {
      for (const cfg of net.IPAM?.Config ?? []) {
        if (cfg.Subnet) usedSubnets.push(cfg.Subnet);
      }
    }
    const subnet = pickSandboxSubnet(usedSubnets);

    const createRes = await dockerRequest(this.config.socketPath, "POST", "/networks/create", {
      Name: name,
      Driver: "bridge",
      Internal: true,
      Attachable: false,
      IPAM: { Config: [{ Subnet: subnet }] },
      Labels: {
        "localforge.managed": "true",
        "localforge.project": projectId,
        "localforge.kind": "sandbox-network",
      },
    });
    if (createRes.status < 200 || createRes.status >= 300) {
      throw new Error(
        `Failed to create sandbox network ${name}: HTTP ${createRes.status} ${createRes.body.toString("utf8")}`,
      );
    }
    const created = JSON.parse(createRes.body.toString("utf8")) as { Id: string };
    return created.Id;
  }

  private async connectCaddyToNetwork(netId: string): Promise<void> {
    const res = await dockerRequest(
      this.config.socketPath,
      "POST",
      `/networks/${encodeURIComponent(netId)}/connect`,
      { Container: this.config.caddyContainerName },
    );
    // 403/400/409 if already connected is harmless
    if (res.status >= 200 && res.status < 300) return;
    const msg = res.body.toString("utf8");
    if (msg.toLowerCase().includes("already exists") || msg.toLowerCase().includes("already connected")) {
      return;
    }
    throw new Error(`Failed to connect caddy to sandbox network: HTTP ${res.status} ${msg}`);
  }

  private async disconnectCaddyFromNetwork(projectId: string): Promise<void> {
    await dockerRequest(
      this.config.socketPath,
      "POST",
      `/networks/${encodeURIComponent(networkName(projectId))}/disconnect`,
      { Container: this.config.caddyContainerName, Force: true },
    ).catch(() => undefined);
    await dockerRequest(
      this.config.socketPath,
      "POST",
      `/networks/${encodeURIComponent(networkName(projectId))}/disconnect`,
      { Container: this.config.postgresAppsContainerName, Force: true },
    ).catch(() => undefined);
  }

  private async connectPostgresAppsToNetwork(netId: string): Promise<void> {
    const res = await dockerRequest(
      this.config.socketPath,
      "POST",
      `/networks/${encodeURIComponent(netId)}/connect`,
      {
        Container: this.config.postgresAppsContainerName,
        EndpointConfig: { Aliases: ["postgres-apps"] },
      },
    );
    if (res.status >= 200 && res.status < 300) return;
    const msg = res.body.toString("utf8").toLowerCase();
    if (msg.includes("already exists") || msg.includes("already connected")) return;
    throw new Error(`Failed to connect postgres-apps to sandbox network: HTTP ${res.status}`);
  }

  private async ensureVolume(projectId: string): Promise<void> {
    const name = volumeName(projectId);
    const res = await dockerRequest(this.config.socketPath, "POST", "/volumes/create", {
      Name: name,
      Labels: {
        "localforge.managed": "true",
        "localforge.project": projectId,
      },
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Failed to ensure workspace volume ${name}: HTTP ${res.status}`);
    }
  }

  private async probePreviewHealth(projectId: string): Promise<boolean> {
    const execCreate = await dockerRequest(
      this.config.socketPath,
      "POST",
      `/containers/${encodeURIComponent(containerName(projectId))}/exec`,
      {
        AttachStdout: true,
        AttachStderr: true,
        Cmd: [
          "node",
          "-e",
          "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))",
        ],
      },
    );
    if (execCreate.status < 200 || execCreate.status >= 300) return false;
    const { Id } = JSON.parse(execCreate.body.toString("utf8")) as { Id: string };

    const startRes = await dockerRequest(
      this.config.socketPath,
      "POST",
      `/exec/${encodeURIComponent(Id)}/start`,
      { Detach: false, Tty: false },
      5_000,
    );
    if (startRes.status < 200 || startRes.status >= 300) return false;

    const inspectRes = await dockerGetJson<{ ExitCode?: number }>(
      this.config.socketPath,
      `/exec/${encodeURIComponent(Id)}/json`,
    ).catch(() => ({ ExitCode: 1 }));
    return inspectRes.ExitCode === 0;
  }

  async startSandbox(
    projectId: string,
    options?: { env?: Record<string, string>; attachAppsDb?: boolean },
  ): Promise<SandboxStatus> {
    const runtimeInfo = await inspectDockerRuntime({
      socketPath: this.config.socketPath,
      configuredRuntime: this.config.configuredRuntime,
      unsafeRuncAllowed: this.config.unsafeRuncAllowed,
    });

    if (!runtimeInfo.dockerAvailable) {
      throw new Error(runtimeInfo.warning ?? "Docker engine is unavailable");
    }

    if (
      !runtimeInfo.gvisorAvailable &&
      this.config.configuredRuntime === "runsc" &&
      !this.config.unsafeRuncAllowed
    ) {
      throw new SandboxRuntimeBlockedError(
        runtimeInfo.warning ??
          "gVisor (runsc) is unavailable and ALLOW_UNSAFE_RUNC=true is not enabled.",
      );
    }

    const effectiveRuntime = runtimeInfo.gvisorAvailable ? "runsc" : "runc";
    const netId = await this.ensureProjectNetwork(projectId);
    await this.connectCaddyToNetwork(netId);
    if (options?.attachAppsDb) {
      await this.connectPostgresAppsToNetwork(netId);
    }
    await this.ensureVolume(projectId);

    const existing = await this.getContainer(projectId);
    const cName = containerName(projectId);

    const injectedEnv = Object.entries(options?.env ?? {}).map(([k, v]) => `${k}=${v}`);

    if (!existing) {
      const createRes = await dockerRequest(
        this.config.socketPath,
        "POST",
        `/containers/create?name=${encodeURIComponent(cName)}`,
        {
          Image: this.config.sandboxImage,
          User: "10001:10001",
          WorkingDir: "/workspace",
          Env: [
            "HOME=/home/sandbox",
            "NEXT_TELEMETRY_DISABLED=1",
            "PORT=3000",
            "HOSTNAME=0.0.0.0",
            ...injectedEnv,
          ],
          ExposedPorts: { "3000/tcp": {} },
          Labels: {
            "localforge.managed": "true",
            "localforge.project": projectId,
            "localforge.kind": "preview-sandbox",
          },
          HostConfig: {
            Runtime: effectiveRuntime,
            CapDrop: ["ALL"],
            SecurityOpt: ["no-new-privileges:true"],
            ReadonlyRootfs: true,
            Tmpfs: {
              "/tmp": "rw,noexec,nosuid,size=256m",
              "/home/sandbox/.next": "rw,nosuid,size=64m",
            },
            NanoCpus: Math.round(this.config.cpus * 1_000_000_000),
            Memory: this.config.memoryMb * 1024 * 1024,
            PidsLimit: this.config.pidsLimit,
            NetworkMode: networkName(projectId),
            Mounts: [
              {
                Type: "volume",
                Source: volumeName(projectId),
                Target: "/workspace",
              },
            ],
          },
        },
        30_000,
      );
      if (createRes.status < 200 || createRes.status >= 300) {
        throw new Error(
          `Failed to create sandbox container: HTTP ${createRes.status} ${createRes.body.toString("utf8")}`,
        );
      }
    }

    if (!existing?.State?.Running) {
      const startRes = await dockerRequest(
        this.config.socketPath,
        "POST",
        `/containers/${encodeURIComponent(cName)}/start`,
      );
      if (startRes.status !== 204 && startRes.status !== 304 && (startRes.status < 200 || startRes.status >= 300)) {
        throw new Error(
          `Failed to start sandbox container: HTTP ${startRes.status} ${startRes.body.toString("utf8")}`,
        );
      }
    }

    this.touch(projectId);

    // Wait briefly for Next.js dev server /api/health to respond
    let ready = false;
    for (let attempt = 0; attempt < 25; attempt++) {
      ready = await this.probePreviewHealth(projectId);
      if (ready) break;
      await new Promise((resolve) => setTimeout(resolve, 1_500));
    }

    return {
      projectId,
      status: ready ? "running" : "starting",
      running: true,
      runtime: effectiveRuntime,
      previewReady: ready,
      idleSeconds: 0,
      warning: runtimeInfo.warning,
      error: ready ? null : "Preview server is still warming up; check server logs.",
    };
  }

  async stopSandbox(projectId: string): Promise<SandboxStatus> {
    const cName = containerName(projectId);
    await dockerRequest(
      this.config.socketPath,
      "POST",
      `/containers/${encodeURIComponent(cName)}/stop?t=5`,
    ).catch(() => undefined);
    await dockerRequest(
      this.config.socketPath,
      "DELETE",
      `/containers/${encodeURIComponent(cName)}?force=1`,
    ).catch(() => undefined);
    await this.disconnectCaddyFromNetwork(projectId);
    await dockerRequest(
      this.config.socketPath,
      "DELETE",
      `/networks/${encodeURIComponent(networkName(projectId))}`,
    ).catch(() => undefined);
    this.lastActivity.delete(projectId);

    return {
      projectId,
      status: "stopped",
      running: false,
      runtime: null,
      previewReady: false,
      idleSeconds: 0,
      warning: null,
      error: null,
    };
  }

  async getStatus(projectId: string): Promise<SandboxStatus> {
    const runtimeInfo = await inspectDockerRuntime({
      socketPath: this.config.socketPath,
      configuredRuntime: this.config.configuredRuntime,
      unsafeRuncAllowed: this.config.unsafeRuncAllowed,
    });
    const info = await this.getContainer(projectId);
    if (!info || !info.State?.Running) {
      return {
        projectId,
        status: "stopped",
        running: false,
        runtime: null,
        previewReady: false,
        idleSeconds: 0,
        warning: runtimeInfo.warning,
        error: null,
      };
    }

    const last = this.lastActivity.get(projectId) ?? Date.now();
    const idleSeconds = Math.max(0, Math.floor((Date.now() - last) / 1000));
    const ready = await this.probePreviewHealth(projectId);

    return {
      projectId,
      status: ready ? "running" : "starting",
      running: true,
      runtime: info.HostConfig?.Runtime ?? null,
      previewReady: ready,
      idleSeconds,
      warning: runtimeInfo.warning,
      error: null,
    };
  }

  async getLogs(projectId: string, tail = 200): Promise<SandboxLogs> {
    const safeTail = Math.max(10, Math.min(1000, Math.floor(tail)));
    const res = await dockerRequest(
      this.config.socketPath,
      "GET",
      `/containers/${encodeURIComponent(containerName(projectId))}/logs?stdout=1&stderr=1&tail=${safeTail}`,
    );
    if (res.status === 404) {
      return { projectId, lines: [] };
    }
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Failed to fetch logs: HTTP ${res.status}`);
    }
    return { projectId, lines: demuxDockerLogs(res.body) };
  }
}
