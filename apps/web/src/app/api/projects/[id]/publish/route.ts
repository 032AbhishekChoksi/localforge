import { NextResponse } from "next/server";
import { and, desc, eq, ne } from "drizzle-orm";
import { deployments, projects, versions } from "@localforge/db";
import { MAX_RETAINED_RELEASES, publishInputSchema } from "@localforge/shared";
import { generateDnsId, redactSecrets } from "@localforge/shared/crypto";
import { getDb } from "@/lib/db";
import { loadProductionEnvAndSecrets } from "@/lib/project-secrets";
import { publishProjectViaRunner } from "@/lib/runner-client";
import { guardMutation, requireUser, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

function buildPublishedAppUrl(slug: string): string {
  const appUrl = process.env.APP_URL ?? "http://app.localhost:8080";
  const appsDomain = process.env.APPS_DOMAIN ?? "apps.localhost";
  try {
    const parsed = new URL(appUrl);
    const port = parsed.port ? `:${parsed.port}` : "";
    return `${parsed.protocol}//${slug}.${appsDomain}${port}`;
  } catch {
    return `http://${slug}.${appsDomain}:8080`;
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "projects:publish", 10, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const db = getDb();
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.ownerId, auth.user.id)))
    .limit(1);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const encKey = process.env.APP_ENCRYPTION_KEY;
  if (!encKey) {
    return NextResponse.json({ error: "APP_ENCRYPTION_KEY is not configured" }, { status: 500 });
  }

  const parsed = publishInputSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid publish payload" }, { status: 400 });
  }

  // Only verified commits may be published (section 8.9)
  const targetVersion = parsed.data.versionId
    ? (
        await db
          .select()
          .from(versions)
          .where(and(eq(versions.id, parsed.data.versionId), eq(versions.projectId, project.id)))
          .limit(1)
      )[0]
    : (
        await db
          .select()
          .from(versions)
          .where(and(eq(versions.projectId, project.id), eq(versions.verified, true)))
          .orderBy(desc(versions.createdAt))
          .limit(1)
      )[0];

  if (!targetVersion) {
    return NextResponse.json(
      { error: "No verified version found to publish. Run a verified agent build first." },
      { status: 400 },
    );
  }
  if (!targetVersion.verified) {
    return NextResponse.json(
      { error: "Only verified versions can be published." },
      { status: 400 },
    );
  }

  const releaseRef = generateDnsId("rel");
  const depId = generateDnsId("dep");
  const url = buildPublishedAppUrl(project.slug);

  const priorRows = await db
    .select({ releaseRef: deployments.releaseRef })
    .from(deployments)
    .where(and(eq(deployments.projectId, project.id), ne(deployments.status, "failed")))
    .orderBy(desc(deployments.createdAt))
    .limit(MAX_RETAINED_RELEASES - 1);
  const retainReleaseRefs = priorRows.map((r) => r.releaseRef);

  await db.insert(deployments).values({
    id: depId,
    projectId: project.id,
    versionId: targetVersion.id,
    slug: project.slug,
    commitSha: targetVersion.commitSha,
    releaseRef,
    url,
    status: "building",
    isActive: false,
  });

  const { env, secrets, prodDbUrl } = await loadProductionEnvAndSecrets(project.id, encKey);

  try {
    const result = await publishProjectViaRunner(project.id, {
      slug: project.slug,
      commitSha: targetVersion.commitSha,
      releaseRef,
      env,
      prodDbUrl,
      approvedDestructive: parsed.data.approvedDestructive,
      retainReleaseRefs,
    });

    if (result.status === 409 && result.body.requiresApproval) {
      await db
        .update(deployments)
        .set({
          status: "failed",
          dbBackupRef: result.body.dbBackupRef ?? null,
          error: `Destructive production migration requires approval (${result.body.failedMigration ?? "migration"}).`,
          updatedAt: new Date(),
        })
        .where(eq(deployments.id, depId));
      return NextResponse.json(result.body, { status: 409 });
    }

    if (result.status < 200 || result.status >= 300) {
      const safeErr = redactSecrets(result.body.error ?? `Runner HTTP ${result.status}`, secrets).slice(0, 2000);
      await db
        .update(deployments)
        .set({ status: "failed", error: safeErr, updatedAt: new Date() })
        .where(eq(deployments.id, depId));
      return NextResponse.json({ error: safeErr, code: result.body.code }, { status: result.status });
    }

    // Mark previous active deployments inactive and promote the new one
    await db
      .update(deployments)
      .set({ isActive: false, status: "inactive", updatedAt: new Date() })
      .where(and(eq(deployments.projectId, project.id), eq(deployments.isActive, true)));

    const [updated] = await db
      .update(deployments)
      .set({
        status: "active",
        isActive: true,
        dbBackupRef: result.body.dbBackupRef ?? null,
        error: null,
        updatedAt: new Date(),
      })
      .where(eq(deployments.id, depId))
      .returning();

    await db
      .update(projects)
      .set({ status: "published", updatedAt: new Date() })
      .where(eq(projects.id, project.id));

    await writeAuditLog({
      userId: auth.user.id,
      action: "project.published",
      target: project.id,
      metadata: {
        deploymentId: depId,
        releaseRef,
        commitSha: targetVersion.commitSha,
        dbBackupRef: result.body.dbBackupRef ?? null,
        migrationsApplied: result.body.migrationsApplied ?? [],
      },
    });

    return NextResponse.json(
      {
        deployment: updated,
        migrationsApplied: result.body.migrationsApplied ?? [],
        prunedVolumes: result.body.prunedVolumes ?? [],
      },
      { status: 201 },
    );
  } catch (err) {
    const safeErr = redactSecrets(err instanceof Error ? err.message : "Publish failed", secrets).slice(0, 2000);
    await db
      .update(deployments)
      .set({ status: "failed", error: safeErr, updatedAt: new Date() })
      .where(eq(deployments.id, depId));
    return NextResponse.json({ error: safeErr }, { status: 502 });
  }
}
