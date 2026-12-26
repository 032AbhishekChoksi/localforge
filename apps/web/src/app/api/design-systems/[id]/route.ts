import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { designSystems } from "@localforge/db";
import { getDb } from "@/lib/db";
import { guardMutation, requireUser } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "design-systems:delete", 20, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const [deleted] = await getDb()
    .delete(designSystems)
    .where(and(eq(designSystems.id, id), eq(designSystems.ownerId, auth.user.id)))
    .returning({ id: designSystems.id });

  if (!deleted) {
    return NextResponse.json({ error: "Design system not found" }, { status: 404 });
  }
  return NextResponse.json({ deleted: true, id: deleted.id });
}
