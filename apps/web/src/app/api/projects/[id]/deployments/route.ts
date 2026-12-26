import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { deployments, projects } from "@localforge/db";
import { MAX_RETAINED_RELEASES } from "@localforge/shared";
import { getDb } from "@/lib/db";
import { getPublishedStatusViaRunner } from "@/lib/runner-client";
import { requireUser } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const [project] = await getDb()
    .select({ id: projects.id, slug: projects.slug })
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.ownerId, auth.user.id)))
    .limit(1);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const rows = await getDb()
    .select()
    .from(deployments)
    .where(eq(deployments.projectId, project.id))
    .orderBy(desc(deployments.createdAt));

  const retainedRefs = rows
    .filter((r) => r.status !== "failed")
    .slice(0, MAX_RETAINED_RELEASES)
    .map((r) => r.releaseRef);

  const liveStatus = await getPublishedStatusViaRunner(project.id, project.slug).catch(() => ({
    running: false,
    healthy: false,
    releaseRef: null,
  }));

  return NextResponse.json({
    deployments: rows.map((d) => ({
      ...d,
      retained: retainedRefs.includes(d.releaseRef),
      createdAt: d.createdAt.toISOString(),
      updatedAt: d.updatedAt.toISOString(),
    })),
    liveStatus,
    appsDomain: process.env.APPS_DOMAIN ?? "apps.localhost",
  });
}
