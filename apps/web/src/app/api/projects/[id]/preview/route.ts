import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { projects } from "@localforge/db";
import { getDb } from "@/lib/db";
import { buildPreviewUrls } from "@/lib/preview-auth";
import { loadPreviewEnvAndSecrets } from "@/lib/project-secrets";
import {
  getProjectSandboxStatus,
  RunnerHttpError,
  startProjectSandbox,
  stopProjectSandbox,
} from "@/lib/runner-client";
import { guardMutation, requireUser, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

async function findOwnedProject(projectId: string, userId: string) {
  const [project] = await getDb()
    .select({ id: projects.id, name: projects.name, slug: projects.slug })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.ownerId, userId)))
    .limit(1);
  return project ?? null;
}

function getConfiguredAppOrigin(): string {
  try {
    return new URL(process.env.APP_URL ?? "http://app.localhost:8080").origin;
  } catch {
    return "http://app.localhost:8080";
  }
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const project = await findOwnedProject(id, auth.user.id);
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  try {
    const sandbox = await getProjectSandboxStatus(project.id);
    const encKey = process.env.APP_ENCRYPTION_KEY;
    const urls = sandbox.running && encKey
      ? buildPreviewUrls(project.id, auth.user.id, encKey)
      : null;
    return NextResponse.json({ sandbox, appOrigin: getConfiguredAppOrigin(), ...(urls ?? {}) });
  } catch (err) {
    if (err instanceof RunnerHttpError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to inspect preview" },
      { status: 502 },
    );
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "preview:start", 20, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const project = await findOwnedProject(id, auth.user.id);
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const encKey = process.env.APP_ENCRYPTION_KEY;
  if (!encKey) {
    return NextResponse.json({ error: "APP_ENCRYPTION_KEY is not configured" }, { status: 500 });
  }

  try {
    const { env: previewEnv, hasDatabase } = await loadPreviewEnvAndSecrets(project.id, encKey);
    const appOrigin = getConfiguredAppOrigin();
    const sandbox = await startProjectSandbox(project.id, {
      env: { ...previewEnv, NEXT_PUBLIC_LOCALFORGE_ORIGIN: appOrigin },
      attachAppsDb: hasDatabase,
    });
    await getDb()
      .update(projects)
      .set({
        status: sandbox.running ? "preview_running" : "idle",
        updatedAt: new Date(),
      })
      .where(and(eq(projects.id, project.id), eq(projects.ownerId, auth.user.id)));

    await writeAuditLog({
      userId: auth.user.id,
      action: "preview.started",
      target: project.id,
      metadata: { runtime: sandbox.runtime, previewReady: sandbox.previewReady },
    });

    const urls = buildPreviewUrls(project.id, auth.user.id, encKey);
    return NextResponse.json({ sandbox, appOrigin, ...urls });
  } catch (err) {
    if (err instanceof RunnerHttpError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to start preview" },
      { status: 502 },
    );
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "preview:stop", 20, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const project = await findOwnedProject(id, auth.user.id);
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  try {
    const sandbox = await stopProjectSandbox(project.id);
    await getDb()
      .update(projects)
      .set({ status: "idle", updatedAt: new Date() })
      .where(and(eq(projects.id, project.id), eq(projects.ownerId, auth.user.id)));

    await writeAuditLog({
      userId: auth.user.id,
      action: "preview.stopped",
      target: project.id,
    });

    return NextResponse.json({ sandbox });
  } catch (err) {
    if (err instanceof RunnerHttpError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to stop preview" },
      { status: 502 },
    );
  }
}
