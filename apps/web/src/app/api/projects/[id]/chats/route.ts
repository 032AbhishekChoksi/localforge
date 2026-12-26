import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { chats, projects } from "@localforge/db";
import { createChatInputSchema } from "@localforge/shared";
import { generateDnsId } from "@localforge/shared/crypto";
import { getDb } from "@/lib/db";
import { guardMutation, requireUser } from "@/lib/security";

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
    .from(chats)
    .where(eq(chats.projectId, project.id))
    .orderBy(desc(chats.updatedAt));

  return NextResponse.json({ chats: rows });
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "chats:create", 30, 60_000);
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

  let body: unknown = {};
  try {
    const raw = await req.text();
    if (raw.trim()) body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = createChatInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const [created] = await getDb()
    .insert(chats)
    .values({
      id: generateDnsId("cht"),
      projectId: project.id,
      title: parsed.data.title ?? "New chat",
      mode: parsed.data.mode,
    })
    .returning();

  return NextResponse.json({ chat: created }, { status: 201 });
}
