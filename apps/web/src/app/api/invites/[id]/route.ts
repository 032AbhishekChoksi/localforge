import { NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { invites } from "@localforge/db";
import { getDb } from "@/lib/db";
import { guardMutation, requireAdmin, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "invites:delete", 30, 60_000);
  if (blocked) return blocked;

  const auth = await requireAdmin(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const deleted = await getDb()
    .delete(invites)
    .where(and(eq(invites.id, id), isNull(invites.usedAt)))
    .returning({ id: invites.id });

  if (deleted.length === 0) {
    return NextResponse.json({ error: "Invite not found or already used" }, { status: 404 });
  }

  await writeAuditLog({
    userId: auth.user.id,
    action: "invite.revoked",
    target: id,
  });

  return NextResponse.json({ ok: true });
}
