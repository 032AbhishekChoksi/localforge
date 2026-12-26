import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { projects, runs } from "@localforge/db";
import { getDb } from "@/lib/db";
import { guardMutation, requireUser } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "runs:cancel", 30, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const [found] = await getDb()
    .select({ id: runs.id })
    .from(runs)
    .innerJoin(projects, eq(runs.projectId, projects.id))
    .where(and(eq(runs.id, id), eq(projects.ownerId, auth.user.id)))
    .limit(1);

  if (!found) return NextResponse.json({ error: "Run not found" }, { status: 404 });

  await getDb().update(runs).set({ status: "cancelled", updatedAt: new Date() }).where(eq(runs.id, id));
  return NextResponse.json({ ok: true, status: "cancelled" });
}
