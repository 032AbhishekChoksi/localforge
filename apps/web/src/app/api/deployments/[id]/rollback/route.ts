import { NextResponse } from "next/server";
import { and, desc, eq, ne } from "drizzle-orm";
import { deployments, projects } from "@localforge/db";
import { MAX_RETAINED_RELEASES, rollbackInputSchema } from "@localforge/shared";
import { redactSecrets } from "@localforge/shared/crypto";
import { getDb } from "@/lib/db";
import { loadProductionEnvAndSecrets } from "@/lib/project-secrets";
import { rollbackProjectViaRunner, RunnerHttpError } from "@/lib/runner-client";
import { guardMutation, requireUser, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "deployments:rollback", 15, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const db = getDb();
  const [found] = await db
    .select({ deployment: deployments, project: projects })
    .from(deployments)
    .innerJoin(projects, eq(deployments.projectId, projects.id))
    .where(and(eq(deployments.id, id), eq(projects.ownerId, auth.user.id)))
    .limit(1);

  if (!found) {
    return NextResponse.json({ error: "Deployment not found" }, { status: 404 });
  }
  if (found.deployment.status === "failed") {
    return NextResponse.json({ error: "Cannot roll back to a failed deployment." }, { status: 400 });
  }

  const parsed = rollbackInputSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid rollback request" }, { status: 400 });
  }

  // Enforce retention window (last 3 successful releases)
  const retainedRows = await db
    .select({ id: deployments.id })
    .from(deployments)
    .where(and(eq(deployments.projectId, found.project.id), ne(deployments.status, "failed")))
    .orderBy(desc(deployments.createdAt))
    .limit(MAX_RETAINED_RELEASES);

  if (!retainedRows.some((r) => r.id === found.deployment.id)) {
    return NextResponse.json(
      { error: `Only the last ${MAX_RETAINED_RELEASES} releases are retained for rollback.` },
      { status: 409 },
    );
  }

  const encKey = process.env.APP_ENCRYPTION_KEY;
  if (!encKey) {
    return NextResponse.json({ error: "APP_ENCRYPTION_KEY is not configured" }, { status: 500 });
  }

  const { env, secrets, hasDatabase } = await loadProductionEnvAndSecrets(found.project.id, encKey);

  try {
    const result = await rollbackProjectViaRunner(found.project.id, {
      slug: found.project.slug,
      releaseRef: found.deployment.releaseRef,
      env,
      attachAppsDb: hasDatabase,
    });

    await db
      .update(deployments)
      .set({ isActive: false, status: "rolled_back", updatedAt: new Date() })
      .where(and(eq(deployments.projectId, found.project.id), eq(deployments.isActive, true)));

    const [active] = await db
      .update(deployments)
      .set({ isActive: true, status: "active", updatedAt: new Date() })
      .where(eq(deployments.id, found.deployment.id))
      .returning();

    await writeAuditLog({
      userId: auth.user.id,
      action: "deployment.rolled_back",
      target: found.project.id,
      metadata: {
        deploymentId: found.deployment.id,
        releaseRef: found.deployment.releaseRef,
        dbRolledBack: false,
      },
    });

    return NextResponse.json({
      deployment: active,
      warning: result.warning,
    });
  } catch (err) {
    if (err instanceof RunnerHttpError) {
      return NextResponse.json({ error: redactSecrets(err.message, secrets), code: err.code }, { status: err.status });
    }
    return NextResponse.json(
      { error: redactSecrets(err instanceof Error ? err.message : "Rollback failed", secrets) },
      { status: 502 },
    );
  }
}
