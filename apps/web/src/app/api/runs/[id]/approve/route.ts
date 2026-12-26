import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { projects, runs } from "@localforge/db";
import { approveRunInputSchema } from "@localforge/shared";
import { getDb } from "@/lib/db";
import { guardMutation, requireUser } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "runs:approve", 30, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  let body: unknown = { approved: true };
  try {
    const raw = await req.text();
    if (raw.trim()) body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = approveRunInputSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const [found] = await getDb()
    .select({ id: runs.id, status: runs.status })
    .from(runs)
    .innerJoin(projects, eq(runs.projectId, projects.id))
    .where(and(eq(runs.id, id), eq(projects.ownerId, auth.user.id)))
    .limit(1);

  if (!found) return NextResponse.json({ error: "Run not found" }, { status: 404 });
  if (found.status !== "awaiting_approval") {
    return NextResponse.json({ error: "Run is not awaiting approval" }, { status: 409 });
  }

  const nextStatus = parsed.data.approved ? "building" : "cancelled";
  await getDb().update(runs).set({ status: nextStatus, updatedAt: new Date() }).where(eq(runs.id, id));
  return NextResponse.json({ ok: true, status: nextStatus });
}
