import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { projects, versions } from "@localforge/db";
import { generateDnsId } from "@localforge/shared/crypto";
import { getDb } from "@/lib/db";
import { restoreProjectVersion, RunnerHttpError } from "@/lib/runner-client";
import { guardMutation, requireUser, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "versions:restore", 20, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const [found] = await getDb()
    .select({ version: versions })
    .from(versions)
    .innerJoin(projects, eq(versions.projectId, projects.id))
    .where(and(eq(versions.id, id), eq(projects.ownerId, auth.user.id)))
    .limit(1);

  if (!found) return NextResponse.json({ error: "Version not found" }, { status: 404 });

  try {
    const restored = await restoreProjectVersion(
      found.version.projectId,
      found.version.commitSha,
      `Restore version ${found.version.commitSha.slice(0, 7)}`,
    );

    const [created] = await getDb()
      .insert(versions)
      .values({
        id: generateDnsId("ver"),
        projectId: found.version.projectId,
        runId: null,
        commitSha: restored.commitSha,
        verified: found.version.verified,
        summary: `Restored from ${found.version.commitSha.slice(0, 7)}`,
      })
      .returning();

    await writeAuditLog({
      userId: auth.user.id,
      action: "version.restored",
      target: found.version.projectId,
      metadata: { fromSha: found.version.commitSha, newSha: restored.commitSha },
    });

    return NextResponse.json({ version: created }, { status: 201 });
  } catch (err) {
    if (err instanceof RunnerHttpError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Restore failed" },
      { status: 502 },
    );
  }
}
