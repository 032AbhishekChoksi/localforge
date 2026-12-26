import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { projects } from "@localforge/db";
import { renameFileInputSchema } from "@localforge/shared";
import { getDb } from "@/lib/db";
import { renameProjectFileViaRunner, RunnerHttpError } from "@/lib/runner-client";
import { guardMutation, requireUser, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "files:rename", 60, 60_000);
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

  const parsed = renameFileInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid rename payload" }, { status: 400 });
  }

  try {
    const result = await renameProjectFileViaRunner(project.id, parsed.data.from, parsed.data.to);
    await writeAuditLog({
      userId: auth.user.id,
      action: "file.renamed",
      target: project.id,
      metadata: result,
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof RunnerHttpError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to rename file" },
      { status: 502 },
    );
  }
}
