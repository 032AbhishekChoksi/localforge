import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { projects } from "@localforge/db";
import { toDnsSlug } from "@localforge/shared";
import { generateDnsId } from "@localforge/shared/crypto";
import { getDb } from "@/lib/db";
import { guardMutation, requireUser, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "projects:duplicate", 20, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const [source] = await getDb()
    .select()
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.ownerId, auth.user.id)))
    .limit(1);

  if (!source) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const newId = generateDnsId("proj");
  const copyName = `${source.name} (Copy)`.slice(0, 80);
  const newSlug = `${toDnsSlug(source.name).slice(0, 30)}-copy-${newId.slice(-6)}`;

  const [created] = await getDb()
    .insert(projects)
    .values({
      id: newId,
      ownerId: auth.user.id,
      name: copyName,
      slug: newSlug,
      status: "idle",
      designSystemId: source.designSystemId,
    })
    .returning({
      id: projects.id,
      name: projects.name,
      slug: projects.slug,
      status: projects.status,
      designSystemId: projects.designSystemId,
      createdAt: projects.createdAt,
      updatedAt: projects.updatedAt,
    });

  await writeAuditLog({
    userId: auth.user.id,
    action: "project.duplicated",
    target: newId,
    metadata: { sourceId: source.id },
  });

  return NextResponse.json({ project: created }, { status: 201 });
}
