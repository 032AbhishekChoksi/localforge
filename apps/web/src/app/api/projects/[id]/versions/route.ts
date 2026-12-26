import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { projects, versions } from "@localforge/db";
import { getDb } from "@/lib/db";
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

  const rows = await getDb()
    .select()
    .from(versions)
    .where(eq(versions.projectId, project.id))
    .orderBy(desc(versions.createdAt));

  return NextResponse.json({ versions: rows });
}
