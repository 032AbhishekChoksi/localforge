import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { projects, versions } from "@localforge/db";
import { commitBatchInputSchema } from "@localforge/shared";
import { generateDnsId } from "@localforge/shared/crypto";
import { getDb } from "@/lib/db";
import { commitProjectWorkspaceViaRunner, RunnerHttpError } from "@/lib/runner-client";
import { guardMutation, requireUser, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "files:commit", 30, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const [project] = await getDb()
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.ownerId, auth.user.id)))
    .limit(1);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const parsed = commitBatchInputSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid commit message" }, { status: 400 });
  }

  try {
    const committed = await commitProjectWorkspaceViaRunner(project.id, parsed.data.message);
    let version = null;
    if (committed.changed) {
      const [created] = await getDb()
        .insert(versions)
        .values({
          id: generateDnsId("ver"),
          projectId: project.id,
          runId: null,
          commitSha: committed.commitSha,
          verified: false,
          summary: parsed.data.message,
        })
        .returning();
      version = created ?? null;

      await writeAuditLog({
        userId: auth.user.id,
        action: "version.manual_commit",
        target: project.id,
        metadata: { commitSha: committed.commitSha, message: parsed.data.message },
      });
    }
    return NextResponse.json({ ...committed, version });
  } catch (err) {
    if (err instanceof RunnerHttpError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Commit failed" },
      { status: 502 },
    );
  }
}
