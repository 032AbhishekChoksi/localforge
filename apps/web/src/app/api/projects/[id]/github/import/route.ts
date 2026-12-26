import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { githubConnections, projects, versions } from "@localforge/db";
import { decryptSecret, generateDnsId } from "@localforge/shared/crypto";
import { getDb } from "@/lib/db";
import { seedProjectGitViaRunner } from "@/lib/runner-client";
import { guardMutation, requireUser, writeAuditLog } from "@/lib/security";
import { importGithubViaWorker } from "@/lib/worker-github-client";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "github:import", 10, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const db = getDb();
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.ownerId, auth.user.id)))
    .limit(1);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const [conn] = await db
    .select()
    .from(githubConnections)
    .where(eq(githubConnections.projectId, project.id))
    .limit(1);
  if (!conn) {
    return NextResponse.json({ error: "Connect a GitHub repository first." }, { status: 400 });
  }

  const encKey = process.env.APP_ENCRYPTION_KEY;
  const token =
    conn.encryptedToken && encKey ? decryptSecret(conn.encryptedToken, encKey) : undefined;

  try {
    const imported = await importGithubViaWorker({
      repoOwner: conn.repoOwner,
      repoName: conn.repoName,
      defaultBranch: conn.defaultBranch,
      token,
    });

    if (!imported.validation.supported) {
      return NextResponse.json(
        {
          supported: false,
          error: imported.validation.reason ?? "Repository is not a supported Next.js web app.",
          warnings: imported.validation.warnings,
        },
        { status: 422 },
      );
    }

    const seeded = await seedProjectGitViaRunner(project.id, {
      files: imported.files,
      message: `Import from GitHub ${conn.repoOwner}/${conn.repoName}`,
      preserveExisting: false,
    });

    await db.insert(versions).values({
      id: generateDnsId("ver"),
      projectId: project.id,
      runId: null,
      commitSha: seeded.commitSha,
      verified: false,
      summary: `Imported from ${conn.repoOwner}/${conn.repoName} (${Object.keys(imported.files).length} files)`,
    });

    await db
      .update(githubConnections)
      .set({ defaultBranch: imported.defaultBranch, lastSyncedAt: new Date(), updatedAt: new Date() })
      .where(eq(githubConnections.id, conn.id));

    await writeAuditLog({
      userId: auth.user.id,
      action: "github.imported",
      target: project.id,
      metadata: { repo: `${conn.repoOwner}/${conn.repoName}`, fileCount: Object.keys(imported.files).length },
    });

    return NextResponse.json({
      supported: true,
      commitSha: seeded.commitSha,
      fileCount: Object.keys(imported.files).length,
      skippedCount: imported.skippedCount,
      warnings: imported.validation.warnings,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "GitHub import failed" },
      { status: 502 },
    );
  }
}
