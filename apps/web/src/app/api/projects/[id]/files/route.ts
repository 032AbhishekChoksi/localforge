import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { projects } from "@localforge/db";
import { getDb } from "@/lib/db";
import { listProjectFilesViaRunner, RunnerHttpError } from "@/lib/runner-client";
import { requireUser } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const [project] = await getDb()
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.ownerId, auth.user.id)))
    .limit(1);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  try {
    const files = await listProjectFilesViaRunner(project.id);
    return NextResponse.json({ files });
  } catch (err) {
    if (err instanceof RunnerHttpError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to list files" },
      { status: 502 },
    );
  }
}
