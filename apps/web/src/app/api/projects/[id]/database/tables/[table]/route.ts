import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { projects } from "@localforge/db";
import { sqlIdentifierSchema } from "@localforge/shared";
import { getDb } from "@/lib/db";
import { getPreviewDatabaseUrl } from "@/lib/project-secrets";
import { readProjectTableRowsViaRunner, RunnerHttpError } from "@/lib/runner-client";
import { requireUser } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string; table: string }> },
) {
  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id, table } = await context.params;
  const parsedTable = sqlIdentifierSchema.safeParse(table);
  if (!parsedTable.success) {
    return NextResponse.json({ error: "Invalid table name" }, { status: 400 });
  }

  const [project] = await getDb()
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.ownerId, auth.user.id)))
    .limit(1);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const encKey = process.env.APP_ENCRYPTION_KEY;
  if (!encKey) return NextResponse.json({ error: "APP_ENCRYPTION_KEY not configured" }, { status: 500 });

  const connUrl = await getPreviewDatabaseUrl(id, encKey);
  if (!connUrl) return NextResponse.json({ error: "Preview database not provisioned" }, { status: 404 });

  const u = new URL(req.url);
  const limit = Math.min(100, Math.max(1, Number(u.searchParams.get("limit") ?? "50") || 50));
  const offset = Math.max(0, Number(u.searchParams.get("offset") ?? "0") || 0);

  try {
    const data = await readProjectTableRowsViaRunner(id, connUrl, parsedTable.data, limit, offset);
    return NextResponse.json(data);
  } catch (err) {
    if (err instanceof RunnerHttpError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to read table" },
      { status: 502 },
    );
  }
}
