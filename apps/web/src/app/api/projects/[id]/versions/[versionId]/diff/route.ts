import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { projects, versions } from "@localforge/db";
import { getDb } from "@/lib/db";
import { getProjectCommitDiffViaRunner, RunnerHttpError } from "@/lib/runner-client";
import { requireUser } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string; versionId: string }> },
) {
  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id, versionId } = await context.params;
  const [found] = await getDb()
    .select({ version: versions })
    .from(versions)
    .innerJoin(projects, eq(versions.projectId, projects.id))
    .where(and(eq(versions.id, versionId), eq(projects.ownerId, auth.user.id), eq(projects.id, id)))
    .limit(1);

  if (!found) {
    return NextResponse.json({ error: "Version not found" }, { status: 404 });
  }

  const url = new URL(req.url);
  const compareToVersionId = url.searchParams.get("baseVersionId");
  let baseSha: string | undefined;

  if (compareToVersionId) {
    const [baseVer] = await getDb()
      .select({ commitSha: versions.commitSha })
      .from(versions)
      .where(and(eq(versions.id, compareToVersionId), eq(versions.projectId, id)))
      .limit(1);
    if (!baseVer) {
      return NextResponse.json({ error: "Base version not found" }, { status: 404 });
    }
    baseSha = baseVer.commitSha;
  }

  try {
    const result = await getProjectCommitDiffViaRunner(
      found.version.projectId,
      found.version.commitSha,
      baseSha,
    );
    return NextResponse.json({
      version: found.version,
      ...result,
    });
  } catch (err) {
    if (err instanceof RunnerHttpError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load diff" },
      { status: 502 },
    );
  }
}
