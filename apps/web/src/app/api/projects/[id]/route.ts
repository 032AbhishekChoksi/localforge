import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { projects } from "@localforge/db";
import { updateProjectInputSchema } from "@localforge/shared";
import { getDb } from "@/lib/db";
import { guardMutation, requireUser, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const [project] = await getDb()
    .select({
      id: projects.id,
      name: projects.name,
      slug: projects.slug,
      status: projects.status,
      designSystemId: projects.designSystemId,
      createdAt: projects.createdAt,
      updatedAt: projects.updatedAt,
    })
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.ownerId, auth.user.id)))
    .limit(1);

  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }
  return NextResponse.json({ project });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "projects:update", 60, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = updateProjectInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  const [updated] = await getDb()
    .update(projects)
    .set({ name: parsed.data.name, updatedAt: new Date() })
    .where(and(eq(projects.id, id), eq(projects.ownerId, auth.user.id)))
    .returning({
      id: projects.id,
      name: projects.name,
      slug: projects.slug,
      status: projects.status,
      designSystemId: projects.designSystemId,
      createdAt: projects.createdAt,
      updatedAt: projects.updatedAt,
    });

  if (!updated) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  await writeAuditLog({
    userId: auth.user.id,
    action: "project.renamed",
    target: id,
    metadata: { name: parsed.data.name },
  });

  return NextResponse.json({ project: updated });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "projects:delete", 30, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const deleted = await getDb()
    .delete(projects)
    .where(and(eq(projects.id, id), eq(projects.ownerId, auth.user.id)))
    .returning({ id: projects.id });

  if (deleted.length === 0) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  await writeAuditLog({
    userId: auth.user.id,
    action: "project.deleted",
    target: id,
  });

  return NextResponse.json({ ok: true });
}
