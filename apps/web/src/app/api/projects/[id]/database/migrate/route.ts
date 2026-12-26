import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { projects } from "@localforge/db";
import { getDb } from "@/lib/db";
import { getPreviewDatabaseUrl } from "@/lib/project-secrets";
import { applyProjectMigrationViaRunner } from "@/lib/runner-client";
import { guardMutation, requireUser, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  name: z.string().trim().min(1).max(128),
  sql: z.string().trim().min(1).max(200_000),
  approvedDestructive: z.boolean().default(false),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "db:migrate", 20, 60_000);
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

  const encKey = process.env.APP_ENCRYPTION_KEY;
  if (!encKey) return NextResponse.json({ error: "APP_ENCRYPTION_KEY not configured" }, { status: 500 });

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(rawBody);
  if (!parsed.success) return NextResponse.json({ error: "Invalid migration input" }, { status: 400 });

  const connUrl = await getPreviewDatabaseUrl(id, encKey);
  if (!connUrl) return NextResponse.json({ error: "Preview database not provisioned" }, { status: 404 });

  const res = await applyProjectMigrationViaRunner(id, {
    connectionUrl: connUrl,
    name: parsed.data.name,
    sql: parsed.data.sql,
    approvedDestructive: parsed.data.approvedDestructive,
  });

  if (res.status === 200 && res.body.applied) {
    await writeAuditLog({
      userId: auth.user.id,
      action: "database.migrated",
      target: id,
      metadata: { name: parsed.data.name, approvedDestructive: parsed.data.approvedDestructive },
    });
  }

  return NextResponse.json(res.body, { status: res.status });
}
