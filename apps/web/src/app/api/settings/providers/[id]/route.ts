import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { providers } from "@localforge/db";
import { getDb } from "@/lib/db";
import { guardMutation, requireAdmin, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "providers:delete", 20, 60_000);
  if (blocked) return blocked;

  const auth = await requireAdmin(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const deleted = await getDb()
    .delete(providers)
    .where(eq(providers.id, id))
    .returning({ id: providers.id });

  if (deleted.length === 0) {
    return NextResponse.json({ error: "Provider not found" }, { status: 404 });
  }

  await writeAuditLog({
    userId: auth.user.id,
    action: "provider.deleted",
    target: id,
  });

  return NextResponse.json({ ok: true });
}
