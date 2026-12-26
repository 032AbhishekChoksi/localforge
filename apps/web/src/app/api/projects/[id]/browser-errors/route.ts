import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { projects } from "@localforge/db";
import { getDb } from "@/lib/db";
import { reportProjectBrowserErrorViaRunner } from "@/lib/runner-client";
import { guardMutation, requireUser } from "@/lib/security";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  message: z.string().trim().min(1).max(1000),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "browser-errors:report", 60, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const [project] = await getDb()
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.ownerId, auth.user.id)))
    .limit(1);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid error payload" }, { status: 400 });

  await reportProjectBrowserErrorViaRunner(project.id, parsed.data.message).catch(() => undefined);
  return NextResponse.json({ ok: true });
}
