import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { projects, runs } from "@localforge/db";
import { answerRunInputSchema } from "@localforge/shared";
import { getDb } from "@/lib/db";
import { guardMutation, requireUser } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "runs:answer", 30, 60_000);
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
  const parsed = answerRunInputSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid answer" }, { status: 400 });

  const [found] = await getDb()
    .select({ id: runs.id, status: runs.status })
    .from(runs)
    .innerJoin(projects, eq(runs.projectId, projects.id))
    .where(and(eq(runs.id, id), eq(projects.ownerId, auth.user.id)))
    .limit(1);

  if (!found) return NextResponse.json({ error: "Run not found" }, { status: 404 });
  if (found.status !== "awaiting_approval") {
    return NextResponse.json({ error: "Run is not awaiting an answer" }, { status: 409 });
  }

  // Pass reply through pendingQuestion column and resume building
  await getDb()
    .update(runs)
    .set({ status: "building", pendingQuestion: parsed.data.answer, updatedAt: new Date() })
    .where(eq(runs.id, id));

  return NextResponse.json({ ok: true, status: "building" });
}
