import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { templates } from "@localforge/db";
import { BUILTIN_TEMPLATES, createTemplateInputSchema } from "@localforge/shared";
import { generateDnsId } from "@localforge/shared/crypto";
import { getDb } from "@/lib/db";
import { guardMutation, requireUser, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const customRows = await getDb()
    .select()
    .from(templates)
    .where(eq(templates.ownerId, auth.user.id))
    .orderBy(desc(templates.updatedAt));

  return NextResponse.json({
    templates: [
      ...BUILTIN_TEMPLATES,
      ...customRows.map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description,
        builtin: false,
        definition: t.definition,
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
      })),
    ],
  });
}

export async function POST(req: Request) {
  const blocked = guardMutation(req, "templates:create", 20, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const parsed = createTemplateInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid template" }, { status: 400 });
  }

  const [created] = await getDb()
    .insert(templates)
    .values({
      id: generateDnsId("tpl"),
      ownerId: auth.user.id,
      name: parsed.data.name,
      description: parsed.data.description,
      definition: parsed.data.definition,
    })
    .returning();

  await writeAuditLog({
    userId: auth.user.id,
    action: "template.created",
    target: created?.id ?? "unknown",
    metadata: { name: parsed.data.name },
  });

  return NextResponse.json({ template: created }, { status: 201 });
}
