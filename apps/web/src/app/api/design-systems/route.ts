import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { designSystems } from "@localforge/db";
import { BUILTIN_DESIGN_SYSTEMS, createDesignSystemInputSchema } from "@localforge/shared";
import { generateDnsId } from "@localforge/shared/crypto";
import { getDb } from "@/lib/db";
import { guardMutation, requireUser, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const customRows = await getDb()
    .select()
    .from(designSystems)
    .where(eq(designSystems.ownerId, auth.user.id))
    .orderBy(desc(designSystems.updatedAt));

  return NextResponse.json({
    designSystems: [
      ...BUILTIN_DESIGN_SYSTEMS,
      ...customRows.map((d) => ({
        id: d.id,
        name: d.name,
        description: d.description,
        builtin: false,
        definition: d.definition,
        createdAt: d.createdAt.toISOString(),
        updatedAt: d.updatedAt.toISOString(),
      })),
    ],
  });
}

export async function POST(req: Request) {
  const blocked = guardMutation(req, "design-systems:create", 20, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const parsed = createDesignSystemInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid design system" }, { status: 400 });
  }

  const [created] = await getDb()
    .insert(designSystems)
    .values({
      id: generateDnsId("ds"),
      ownerId: auth.user.id,
      name: parsed.data.name,
      description: parsed.data.description,
      definition: parsed.data.definition,
    })
    .returning();

  await writeAuditLog({
    userId: auth.user.id,
    action: "design_system.created",
    target: created?.id ?? "unknown",
    metadata: { name: parsed.data.name },
  });

  return NextResponse.json({ designSystem: created }, { status: 201 });
}
