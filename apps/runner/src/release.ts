import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { isAllowedExportPath } from "@localforge/shared";
import { applyProjectMigration, deriveDbIdentifiers } from "./app-db.js";
import { dockerGetJson, dockerRequest, inspectDockerRuntime } from "./docker.js";
import { extractCommitToDir } from "./git.js";
import { demuxDockerLogs, SandboxRuntimeBlockedError } from "./sandbox.js";

const execFileAsync = promisify(execFile);

export interface ReleaseManagerConfig {
  socketPath: string;
  sandboxImage: string;
  appRuntimeImage: string;
  configuredRuntime: string;
  unsafeRuncAllowed: boolean;
  caddyContainerName: string;
  postgresAppsContainerName: string;
  appsDbAdminUrl?: string;
  gitBaseDir: string;
  backupsDir: string;
  memoryMb: number;
  cpus: number;
  pidsLimit: number;
}

interface DockerNetworkSummary {
  Id: string;
  Name: string;
  IPAM?: { Config?: Array<{ Subnet?: string }> };
}

interface DockerVolumeSummary {
  Name: string;
  Labels?: Record<string, string>;
}

export function appContainerName(slug: string): string {
  return `lf-app-${slug}`;
}

export function appNetworkName(slug: string): string {
  return `lf-app-net-${slug}`;
}

export function releaseVolumeName(releaseRef: string): string {
  return `lf-rel-${releaseRef}`;
}

/**
 * Choose an unused /24 subnet inside 10.201.0.0/16 for published apps, separate from
 * preview sandboxes (10.200.0.0/16). Caddy rejects traffic from both ranges.
 */
export function pickAppSubnet(usedSubnets: Iterable<string>): string {
  const used = new Set<string>(usedSubnets);
  for (let octet = 1; octet <= 254; octet++) {
    const candidate = `10.201.${octet}.0/24`;
    if (!used.has(candidate)) {
      return candidate;
    }
  }
  throw new Error("Exhausted published app network subnet pool (10.201.1-254.0/24)");
}

function getArchiveByName(socketPath: string, container: string, remotePath: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath,
        path: `/containers/${encodeURIComponent(container)}/archive?path=${encodeURIComponent(remotePath)}`,
        method: "GET",
        timeout: 120_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          if ((res.statusCode ?? 0) < 200 || (res.statusCode ?? 0) >= 300) {
            reject(new Error(`Docker getArchive(${container}:${remotePath}) failed: HTTP ${res.statusCode}`));
            return;
          }
          resolve(Buffer.concat(chunks));
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function putArchiveByName(
  socketPath: string,
  container: string,
  remotePath: string,
  tarBuffer: Buffer,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath,
        path: `/containers/${encodeURIComponent(container)}/archive?path=${encodeURIComponent(remotePath)}`,
        method: "PUT",
        headers: {
          "content-type": "application/x-tar",
          "content-length": tarBuffer.length,
        },
        timeout: 120_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          if ((res.statusCode ?? 0) < 200 || (res.statusCode ?? 0) >= 300) {
            reject(
              new Error(
                `Docker putArchive(${container}:${remotePath}) failed: HTTP ${res.statusCode} ${Buffer.concat(chunks).toString("utf8").slice(0, 200)}`,
              ),
            );
            return;
          }
          resolve();
        });
      },
    );
    req.on("error", reject);
    req.write(tarBuffer);
    req.end();
  });
}

async function execRaw(
  socketPath: string,
  container: string,
  cmd: string[],
  timeoutMs = 180_000,
  env?: string[],
): Promise<{ exitCode: number; output: string }> {
  const createRes = await dockerRequest(
    socketPath,
    "POST",
    `/containers/${encodeURIComponent(container)}/exec`,
    {
      AttachStdout: true,
      AttachStderr: true,
      Cmd: cmd,
      ...(env ? { Env: env } : {}),
    },
  );
  if (createRes.status < 200 || createRes.status >= 300) {
    throw new Error(`exec create on ${container} failed: HTTP ${createRes.status}`);
  }
  const { Id } = JSON.parse(createRes.body.toString("utf8")) as { Id: string };

  const startRes = await dockerRequest(
    socketPath,
    "POST",
    `/exec/${encodeURIComponent(Id)}/start`,
    { Detach: false, Tty: false },
    timeoutMs,
  );
  if (startRes.status < 200 || startRes.status >= 300) {
    throw new Error(`exec start on ${container} failed: HTTP ${startRes.status}`);
  }

  const info = await dockerGetJson<{ ExitCode?: number }>(
    socketPath,
    `/exec/${encodeURIComponent(Id)}/json`,
  );
  return {
    exitCode: info.ExitCode ?? 0,
    output: demuxDockerLogs(startRes.body).join("\n"),
  };
}

async function execRawStdoutBytes(
  socketPath: string,
  container: string,
  cmd: string[],
  timeoutMs = 60_000,
): Promise<{ exitCode: number; stdout: Buffer; stderr: string }> {
  const createRes = await dockerRequest(
    socketPath,
    "POST",
    `/containers/${encodeURIComponent(container)}/exec`,
    { AttachStdout: true, AttachStderr: true, Cmd: cmd },
  );
  if (createRes.status < 200 || createRes.status >= 300) {
    throw new Error(`exec create failed: HTTP ${createRes.status}`);
  }
  const { Id } = JSON.parse(createRes.body.toString("utf8")) as { Id: string };
  const startRes = await dockerRequest(
    socketPath,
    "POST",
    `/exec/${encodeURIComponent(Id)}/start`,
    { Detach: false, Tty: false },
    timeoutMs,
  );
  if (startRes.status < 200 || startRes.status >= 300) {
    throw new Error(`exec start failed: HTTP ${startRes.status}`);
  }
  const info = await dockerGetJson<{ ExitCode?: number }>(
    socketPath,
    `/exec/${encodeURIComponent(Id)}/json`,
  );
  const buf = startRes.body;
  const outParts: Buffer[] = [];
  const errParts: Buffer[] = [];
  let offset = 0;
  let framed = false;
  while (offset + 8 <= buf.length) {
    const t = buf[offset];
    if ((t === 1 || t === 2) && buf[offset + 1] === 0 && buf[offset + 2] === 0 && buf[offset + 3] === 0) {
      const size = buf.readUInt32BE(offset + 4);
      if (offset + 8 + size <= buf.length) {
        framed = true;
        const slice = buf.subarray(offset + 8, offset + 8 + size);
        if (t === 1) outParts.push(slice);
        else errParts.push(slice);
        offset += 8 + size;
        continue;
      }
    }
    break;
  }
  return {
    exitCode: info.ExitCode ?? 0,
    stdout: framed ? Buffer.concat(outParts) : buf,
    stderr: framed ? Buffer.concat(errParts).toString("utf8") : "",
  };
}

async function ensureEffectiveRuntime(config: ReleaseManagerConfig): Promise<"runsc" | "runc"> {
  const runtimeInfo = await inspectDockerRuntime({
    socketPath: config.socketPath,
    configuredRuntime: config.configuredRuntime,
    unsafeRuncAllowed: config.unsafeRuncAllowed,
  });
  if (!runtimeInfo.dockerAvailable) {
    throw new Error(runtimeInfo.warning ?? "Docker engine is unavailable");
  }
  if (
    !runtimeInfo.gvisorAvailable &&
    config.configuredRuntime === "runsc" &&
    !config.unsafeRuncAllowed
  ) {
    throw new SandboxRuntimeBlockedError(
      runtimeInfo.warning ??
        "gVisor (runsc) is unavailable and ALLOW_UNSAFE_RUNC=true is not enabled.",
    );
  }
  return runtimeInfo.gvisorAvailable ? "runsc" : "runc";
}

async function ensureAppNetwork(config: ReleaseManagerConfig, slug: string): Promise<string> {
  const name = appNetworkName(slug);
  const existing = await dockerRequest(
    config.socketPath,
    "GET",
    `/networks/${encodeURIComponent(name)}`,
  );
  if (existing.status === 200) {
    return (JSON.parse(existing.body.toString("utf8")) as DockerNetworkSummary).Id;
  }
  const list = await dockerGetJson<DockerNetworkSummary[]>(config.socketPath, "/networks");
  const used: string[] = [];
  for (const net of list) {
    for (const cfg of net.IPAM?.Config ?? []) {
      if (cfg.Subnet) used.push(cfg.Subnet);
    }
  }
  const subnet = pickAppSubnet(used);
  const res = await dockerRequest(config.socketPath, "POST", "/networks/create", {
    Name: name,
    Driver: "bridge",
    Internal: true,
    Attachable: false,
    IPAM: { Config: [{ Subnet: subnet }] },
    Labels: {
      "localforge.managed": "true",
      "localforge.slug": slug,
      "localforge.kind": "app-network",
    },
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Failed to create app network ${name}: HTTP ${res.status} ${res.body.toString("utf8")}`);
  }
  return (JSON.parse(res.body.toString("utf8")) as { Id: string }).Id;
}

async function connectContainerToNetwork(
  socketPath: string,
  netId: string,
  container: string,
  aliases?: string[],
): Promise<void> {
  const res = await dockerRequest(
    socketPath,
    "POST",
    `/networks/${encodeURIComponent(netId)}/connect`,
    {
      Container: container,
      ...(aliases ? { EndpointConfig: { Aliases: aliases } } : {}),
    },
  );
  if (res.status >= 200 && res.status < 300) return;
  const msg = res.body.toString("utf8").toLowerCase();
  if (msg.includes("already exists") || msg.includes("already connected")) return;
  throw new Error(`Failed to connect ${container} to network: HTTP ${res.status} ${msg}`);
}

async function removeContainerForce(socketPath: string, name: string): Promise<void> {
  await dockerRequest(socketPath, "POST", `/containers/${encodeURIComponent(name)}/stop?t=5`).catch(() => undefined);
  await dockerRequest(socketPath, "DELETE", `/containers/${encodeURIComponent(name)}?force=1`).catch(() => undefined);
}

/**
 * Backup the project's production database using pg_dump inside `postgres-apps`
 * so the dump tool always matches PostgreSQL 18.7 exactly.
 */
export async function backupProductionDatabase(
  config: ReleaseManagerConfig,
  projectId: string,
  releaseRef: string,
): Promise<{ backupRef: string; bytes: number }> {
  if (!config.appsDbAdminUrl) {
    throw new Error("APPS_DB_ADMIN_URL is not configured");
  }
  const adminUrl = new URL(config.appsDbAdminUrl);
  const adminUser = decodeURIComponent(adminUrl.username);
  const { dbName } = deriveDbIdentifiers(projectId, "production");

  const dump = await execRawStdoutBytes(
    config.socketPath,
    config.postgresAppsContainerName,
    ["pg_dump", "--clean", "--if-exists", "--no-owner", "--no-privileges", "-U", adminUser, "-d", dbName],
    120_000,
  );
  if (dump.exitCode !== 0) {
    throw new Error(`Production DB backup failed (exit ${dump.exitCode}): ${dump.stderr.slice(0, 300)}`);
  }

  const projectDir = path.join(config.backupsDir, projectId);
  fs.mkdirSync(projectDir, { recursive: true });
  const filename = `${releaseRef}.sql`;
  const fullPath = path.join(projectDir, filename);
  fs.writeFileSync(fullPath, dump.stdout);
  return { backupRef: `${projectId}/${filename}`, bytes: dump.stdout.length };
}

export async function listProjectBackups(backupsDir: string, projectId: string): Promise<string[]> {
  const dir = path.join(backupsDir, projectId);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .reverse();
}

async function probeContainerHealth(socketPath: string, container: string): Promise<boolean> {
  const script =
    "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1)))";
  const res = await execRaw(socketPath, container, ["node", "-e", script], 5_000).catch(() => ({
    exitCode: 1,
    output: "",
  }));
  return res.exitCode === 0;
}

async function waitForAppHealth(socketPath: string, container: string, attempts = 25): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    if (await probeContainerHealth(socketPath, container)) return true;
    await new Promise((r) => setTimeout(r, 1_000));
  }
  return false;
}

/**
 * Populate an immutable release volume with the built Next.js standalone tar bundle,
 * then remove the temporary loader container.
 */
async function populateReleaseVolume(
  config: ReleaseManagerConfig,
  projectId: string,
  releaseRef: string,
  standaloneTar: Buffer,
  effectiveRuntime: "runsc" | "runc",
): Promise<string> {
  const volName = releaseVolumeName(releaseRef);
  const createVol = await dockerRequest(config.socketPath, "POST", "/volumes/create", {
    Name: volName,
    Labels: {
      "localforge.managed": "true",
      "localforge.project": projectId,
      "localforge.release": releaseRef,
      "localforge.kind": "release-volume",
    },
  });
  if (createVol.status < 200 || createVol.status >= 300) {
    throw new Error(`Failed to create release volume ${volName}: HTTP ${createVol.status}`);
  }

  const loaderName = `lf-loader-${releaseRef}`;
  await removeContainerForce(config.socketPath, loaderName);
  const createLoader = await dockerRequest(
    config.socketPath,
    "POST",
    `/containers/create?name=${encodeURIComponent(loaderName)}`,
    {
      Image: config.appRuntimeImage,
      User: "10001:10001",
      Cmd: ["node", "-e", "process.exit(0)"],
      HostConfig: {
        Runtime: effectiveRuntime,
        NetworkMode: "none",
        CapDrop: ["ALL"],
        SecurityOpt: ["no-new-privileges:true"],
        ReadonlyRootfs: true,
        Mounts: [{ Type: "volume", Source: volName, Target: "/app" }],
      },
    },
  );
  if (createLoader.status < 200 || createLoader.status >= 300) {
    throw new Error(`Failed to create release loader container: HTTP ${createLoader.status}`);
  }

  try {
    await putArchiveByName(config.socketPath, loaderName, "/app", standaloneTar);
  } finally {
    await removeContainerForce(config.socketPath, loaderName);
  }
  return volName;
}

/**
 * Builds the checked-out commit inside an ephemeral hardened sandbox container
 * (no network access) and returns a tar buffer of `.next/standalone` contents
 * (with `.next/static` and `public/` merged in).
 */
async function buildStandaloneInSandbox(
  config: ReleaseManagerConfig,
  projectId: string,
  releaseRef: string,
  sourceDir: string,
  effectiveRuntime: "runsc" | "runc",
): Promise<Buffer> {
  const buildVol = `lf-bld-${releaseRef}`;
  const buildContainer = `lf-build-${releaseRef}`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lf-rel-src-"));
  const srcTarPath = path.join(tmpDir, "src.tar");

  await dockerRequest(config.socketPath, "POST", "/volumes/create", {
    Name: buildVol,
    Labels: { "localforge.managed": "true", "localforge.kind": "build-temp" },
  });

  try {
    // Pack source tree owned by 10001:10001 so unprivileged sandbox user owns it
    await execFileAsync("tar", ["--owner=10001", "--group=10001", "-cf", srcTarPath, "-C", sourceDir, "."]);

    const createRes = await dockerRequest(
      config.socketPath,
      "POST",
      `/containers/create?name=${encodeURIComponent(buildContainer)}`,
      {
        Image: config.sandboxImage,
        User: "10001:10001",
        WorkingDir: "/workspace",
        Cmd: ["sleep", "600"],
        Env: ["HOME=/home/sandbox", "NODE_ENV=production", "NEXT_TELEMETRY_DISABLED=1"],
        HostConfig: {
          Runtime: effectiveRuntime,
          NetworkMode: "none",
          CapDrop: ["ALL"],
          SecurityOpt: ["no-new-privileges:true"],
          ReadonlyRootfs: true,
          Tmpfs: {
            "/tmp": "rw,noexec,nosuid,size=256m",
            "/home/sandbox/.next": "rw,nosuid,size=64m",
          },
          NanoCpus: Math.round(config.cpus * 1_000_000_000),
          Memory: config.memoryMb * 1024 * 1024,
          PidsLimit: config.pidsLimit,
          Mounts: [{ Type: "volume", Source: buildVol, Target: "/workspace" }],
        },
        Labels: {
          "localforge.managed": "true",
          "localforge.project": projectId,
          "localforge.kind": "release-builder",
        },
      },
    );
    if (createRes.status < 200 || createRes.status >= 300) {
      throw new Error(`Failed to create build sandbox: HTTP ${createRes.status} ${createRes.body.toString("utf8")}`);
    }

    const startRes = await dockerRequest(
      config.socketPath,
      "POST",
      `/containers/${encodeURIComponent(buildContainer)}/start`,
    );
    if (startRes.status !== 204 && startRes.status !== 304 && (startRes.status < 200 || startRes.status >= 300)) {
      throw new Error(`Failed to start build sandbox: HTTP ${startRes.status}`);
    }

    await putArchiveByName(config.socketPath, buildContainer, "/workspace", fs.readFileSync(srcTarPath));

    const buildScript = [
      "set -e",
      "if [ ! -d /workspace/node_modules ]; then cp -a /opt/template/node_modules /workspace/node_modules; fi",
      "cd /workspace",
      "NODE_ENV=production ./node_modules/.bin/next build",
      "test -f .next/standalone/server.js",
      "rm -rf /tmp/rel-out && mkdir -p /tmp/rel-out/.next/static /tmp/rel-out/public",
      "cp -a .next/standalone/. /tmp/rel-out/",
      "if [ -d .next/static ]; then cp -a .next/static/. /tmp/rel-out/.next/static/; fi",
      "if [ -d public ]; then cp -a public/. /tmp/rel-out/public/; fi",
    ].join(" && ");

    const buildExec = await execRaw(config.socketPath, buildContainer, ["sh", "-c", buildScript], 240_000);
    if (buildExec.exitCode !== 0) {
      throw new Error(`Production build failed inside sandbox:\n${buildExec.output.slice(-2000)}`);
    }

    // Extract /tmp/rel-out and repack root contents cleanly (so server.js sits at /app/server.js)
    const relTarRaw = await getArchiveByName(config.socketPath, buildContainer, "/tmp/rel-out");
    const rawTarPath = path.join(tmpDir, "rel-raw.tar");
    const extractDir = path.join(tmpDir, "extract");
    const finalTarPath = path.join(tmpDir, "rel-final.tar");
    fs.writeFileSync(rawTarPath, relTarRaw);
    fs.mkdirSync(extractDir, { recursive: true });
    await execFileAsync("tar", ["--no-same-owner", "--no-same-permissions", "-xf", rawTarPath, "-C", extractDir]);
    await execFileAsync("tar", [
      "--owner=10001",
      "--group=10001",
      "-cf",
      finalTarPath,
      "-C",
      path.join(extractDir, "rel-out"),
      ".",
    ]);
    return fs.readFileSync(finalTarPath);
  } finally {
    await removeContainerForce(config.socketPath, buildContainer);
    await dockerRequest(config.socketPath, "DELETE", `/volumes/${encodeURIComponent(buildVol)}?force=1`).catch(() => undefined);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function launchAndSwapAppContainer(options: {
  config: ReleaseManagerConfig;
  projectId: string;
  slug: string;
  releaseRef: string;
  volName: string;
  env: Record<string, string>;
  attachAppsDb: boolean;
  effectiveRuntime: "runsc" | "runc";
}): Promise<void> {
  const { config, projectId, slug, releaseRef, volName, env, attachAppsDb, effectiveRuntime } = options;
  const netId = await ensureAppNetwork(config, slug);
  await connectContainerToNetwork(config.socketPath, netId, config.caddyContainerName);
  if (attachAppsDb) {
    await connectContainerToNetwork(
      config.socketPath,
      netId,
      config.postgresAppsContainerName,
      ["postgres-apps"],
    );
  }

  const shortNonce = crypto.randomBytes(3).toString("hex");
  const candidateName = `${appContainerName(slug)}-cand-${shortNonce}`;
  const liveName = appContainerName(slug);
  const envEntries = Object.entries(env).map(([k, v]) => `${k}=${v}`);

  const createRes = await dockerRequest(
    config.socketPath,
    "POST",
    `/containers/create?name=${encodeURIComponent(candidateName)}`,
    {
      Image: config.appRuntimeImage,
      User: "10001:10001",
      WorkingDir: "/app",
      Env: ["HOME=/home/app", "NODE_ENV=production", "NEXT_TELEMETRY_DISABLED=1", "HOSTNAME=0.0.0.0", "PORT=3000", ...envEntries],
      ExposedPorts: { "3000/tcp": {} },
      Labels: {
        "localforge.managed": "true",
        "localforge.project": projectId,
        "localforge.slug": slug,
        "localforge.release": releaseRef,
        "localforge.kind": "published-app",
      },
      HostConfig: {
        Runtime: effectiveRuntime,
        RestartPolicy: { Name: "unless-stopped" },
        CapDrop: ["ALL"],
        SecurityOpt: ["no-new-privileges:true"],
        ReadonlyRootfs: true,
        Tmpfs: { "/tmp": "rw,noexec,nosuid,size=128m" },
        NanoCpus: Math.round(config.cpus * 1_000_000_000),
        Memory: Math.min(config.memoryMb, 1024) * 1024 * 1024,
        PidsLimit: config.pidsLimit,
        NetworkMode: appNetworkName(slug),
        Mounts: [
          {
            Type: "volume",
            Source: volName,
            Target: "/app",
            ReadOnly: true,
          },
        ],
      },
    },
  );
  if (createRes.status < 200 || createRes.status >= 300) {
    throw new Error(`Failed to create app runtime container: HTTP ${createRes.status} ${createRes.body.toString("utf8")}`);
  }

  const startRes = await dockerRequest(
    config.socketPath,
    "POST",
    `/containers/${encodeURIComponent(candidateName)}/start`,
  );
  if (startRes.status !== 204 && startRes.status !== 304 && (startRes.status < 200 || startRes.status >= 300)) {
    await removeContainerForce(config.socketPath, candidateName);
    throw new Error(`Failed to start candidate app container: HTTP ${startRes.status}`);
  }

  const healthy = await waitForAppHealth(config.socketPath, candidateName, 25);
  if (!healthy) {
    const logsRes = await dockerRequest(
      config.socketPath,
      "GET",
      `/containers/${encodeURIComponent(candidateName)}/logs?stdout=1&stderr=1&tail=60`,
    ).catch(() => null);
    const tail = logsRes ? demuxDockerLogs(logsRes.body).join("\n").slice(-1000) : "";
    await removeContainerForce(config.socketPath, candidateName);
    throw new Error(`Health check failed for release ${releaseRef}. Previous live release left untouched.\n${tail}`);
  }

  // Switch traffic only after candidate passed health check
  await removeContainerForce(config.socketPath, liveName);
  const renameRes = await dockerRequest(
    config.socketPath,
    "POST",
    `/containers/${encodeURIComponent(candidateName)}/rename?name=${encodeURIComponent(liveName)}`,
  );
  if (renameRes.status !== 204 && (renameRes.status < 200 || renameRes.status >= 300)) {
    throw new Error(`Failed to swap candidate into ${liveName}: HTTP ${renameRes.status}`);
  }
}

export async function pruneReleaseVolumes(
  socketPath: string,
  projectId: string,
  retainReleaseRefs: string[],
): Promise<string[]> {
  const keep = new Set(retainReleaseRefs);
  const data = await dockerGetJson<{ Volumes?: DockerVolumeSummary[] }>(socketPath, "/volumes");
  const removed: string[] = [];
  for (const vol of data.Volumes ?? []) {
    if (
      vol.Labels?.["localforge.managed"] === "true" &&
      vol.Labels?.["localforge.kind"] === "release-volume" &&
      vol.Labels?.["localforge.project"] === projectId
    ) {
      const ref = vol.Labels["localforge.release"] ?? "";
      if (ref && !keep.has(ref)) {
        const res = await dockerRequest(socketPath, "DELETE", `/volumes/${encodeURIComponent(vol.Name)}?force=1`);
        if (res.status >= 200 && res.status < 300) removed.push(vol.Name);
      }
    }
  }
  return removed;
}

export interface PublishReleaseResult {
  releaseRef: string;
  commitSha: string;
  dbBackupRef: string | null;
  migrationsApplied: string[];
  prunedVolumes: string[];
  requiresApproval?: boolean;
  findings?: Array<{ rule: string; snippet: string }>;
  failedMigration?: string;
}

export async function publishProjectRelease(
  config: ReleaseManagerConfig,
  params: {
    projectId: string;
    slug: string;
    commitSha: string;
    releaseRef: string;
    env: Record<string, string>;
    prodDbUrl?: string;
    approvedDestructive?: boolean;
    retainReleaseRefs: string[];
  },
): Promise<PublishReleaseResult> {
  const effectiveRuntime = await ensureEffectiveRuntime(config);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lf-pub-"));
  try {
    // 1. Check out verified commit outside sandbox
    const { commitSha } = await extractCommitToDir(
      config.gitBaseDir,
      params.projectId,
      params.commitSha,
      tmpDir,
    );

    // 2. Check migrations before building/switching if a production DB exists
    const migDir = path.join(tmpDir, "migrations");
    const migFiles = fs.existsSync(migDir)
      ? fs.readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort()
      : [];

    // 3. Build Next.js standalone output inside an isolated, offline build sandbox
    const standaloneTar = await buildStandaloneInSandbox(
      config,
      params.projectId,
      params.releaseRef,
      tmpDir,
      effectiveRuntime,
    );

    // 4. Backup production database BEFORE applying migrations
    let dbBackupRef: string | null = null;
    const migrationsApplied: string[] = [];
    if (params.prodDbUrl) {
      const backup = await backupProductionDatabase(config, params.projectId, params.releaseRef);
      dbBackupRef = backup.backupRef;

      for (const file of migFiles) {
        const sqlText = fs.readFileSync(path.join(migDir, file), "utf8");
        const migRes = await applyProjectMigration({
          connectionUrl: params.prodDbUrl,
          name: file,
          sql: sqlText,
          approvedDestructive: params.approvedDestructive,
        });
        if (migRes.requiresApproval) {
          return {
            releaseRef: params.releaseRef,
            commitSha,
            dbBackupRef,
            migrationsApplied,
            prunedVolumes: [],
            requiresApproval: true,
            findings: migRes.findings,
            failedMigration: file,
          };
        }
        if (migRes.applied) migrationsApplied.push(file);
      }
    }

    // 5. Store immutable standalone bundle in release volume
    const volName = await populateReleaseVolume(
      config,
      params.projectId,
      params.releaseRef,
      standaloneTar,
      effectiveRuntime,
    );

    // 6. Start candidate container from fixed runtime image, health check, then swap traffic
    try {
      await launchAndSwapAppContainer({
        config,
        projectId: params.projectId,
        slug: params.slug,
        releaseRef: params.releaseRef,
        volName,
        env: params.env,
        attachAppsDb: Boolean(params.prodDbUrl),
        effectiveRuntime,
      });
    } catch (err) {
      await dockerRequest(config.socketPath, "DELETE", `/volumes/${encodeURIComponent(volName)}?force=1`).catch(() => undefined);
      throw err;
    }

    // 7. Keep only the last 3 retained release volumes
    const prunedVolumes = await pruneReleaseVolumes(
      config.socketPath,
      params.projectId,
      [params.releaseRef, ...params.retainReleaseRefs],
    );

    return {
      releaseRef: params.releaseRef,
      commitSha,
      dbBackupRef,
      migrationsApplied,
      prunedVolumes,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function rollbackProjectRelease(
  config: ReleaseManagerConfig,
  params: {
    projectId: string;
    slug: string;
    releaseRef: string;
    env: Record<string, string>;
    attachAppsDb: boolean;
  },
): Promise<{ releaseRef: string; warning: string }> {
  const effectiveRuntime = await ensureEffectiveRuntime(config);
  const volName = releaseVolumeName(params.releaseRef);
  const volCheck = await dockerRequest(config.socketPath, "GET", `/volumes/${encodeURIComponent(volName)}`);
  if (volCheck.status !== 200) {
    throw new Error(`Release artifact '${params.releaseRef}' is no longer retained.`);
  }

  await launchAndSwapAppContainer({
    config,
    projectId: params.projectId,
    slug: params.slug,
    releaseRef: params.releaseRef,
    volName,
    env: params.env,
    attachAppsDb: params.attachAppsDb,
    effectiveRuntime,
  });

  return {
    releaseRef: params.releaseRef,
    warning: "Code was rolled back. The production database was NOT rolled back.",
  };
}

export async function getPublishedAppStatus(
  socketPath: string,
  slug: string,
): Promise<{ running: boolean; healthy: boolean; releaseRef: string | null }> {
  const name = appContainerName(slug);
  const res = await dockerRequest(socketPath, "GET", `/containers/${encodeURIComponent(name)}/json`);
  if (res.status === 404) return { running: false, healthy: false, releaseRef: null };
  if (res.status < 200 || res.status >= 300) return { running: false, healthy: false, releaseRef: null };
  const info = JSON.parse(res.body.toString("utf8")) as {
    State?: { Running?: boolean };
    Config?: { Labels?: Record<string, string> };
  };
  const running = Boolean(info.State?.Running);
  const healthy = running ? await probeContainerHealth(socketPath, name) : false;
  return {
    running,
    healthy,
    releaseRef: info.Config?.Labels?.["localforge.release"] ?? null,
  };
}

export async function collectProjectExportFiles(
  config: ReleaseManagerConfig,
  projectId: string,
  commitSha?: string,
): Promise<{ commitSha: string | null; files: Array<{ path: string; contentBase64: string }> }> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lf-exp-"));
  try {
    let resolvedSha: string | null = null;
    try {
      const extracted = await extractCommitToDir(config.gitBaseDir, projectId, commitSha, tmpDir);
      resolvedSha = extracted.commitSha;
    } catch {
      // Fallback to live workspace archive when no Git commit exists yet
      const tarBuf = await getArchiveByName(config.socketPath, `lf-preview-${projectId}`, "/workspace");
      const tarPath = path.join(tmpDir, "ws.tar");
      const extDir = path.join(tmpDir, "ext");
      fs.mkdirSync(extDir, { recursive: true });
      fs.writeFileSync(tarPath, tarBuf);
      await execFileAsync("tar", [
        "--no-same-owner",
        "--no-same-permissions",
        "-xf",
        tarPath,
        "-C",
        extDir,
        "--exclude=workspace/node_modules",
        "--exclude=workspace/.next",
        "--exclude=workspace/.git",
      ]);
      const srcRoot = path.join(extDir, "workspace");
      return { commitSha: null, files: walkExportDir(srcRoot) };
    }
    return { commitSha: resolvedSha, files: walkExportDir(tmpDir) };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function walkExportDir(rootDir: string): Array<{ path: string; contentBase64: string }> {
  const files: Array<{ path: string; contentBase64: string }> = [];
  function walk(dir: string, rel: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (!isAllowedExportPath(nextRel)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, nextRel);
      } else if (entry.isFile()) {
        const buf = fs.readFileSync(full);
        files.push({ path: nextRel, contentBase64: buf.toString("base64") });
      }
    }
  }
  if (fs.existsSync(rootDir)) walk(rootDir, "");
  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}
