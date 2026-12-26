import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { designSystems, projects, versions } from "@localforge/db";
import {
  applyDesignSystemInputSchema,
  BUILTIN_DESIGN_SYSTEMS,
  renderDesignSystemMarkdown,
} from "@localforge/shared";
import { generateDnsId } from "@localforge/shared/crypto";
import { getDb } from "@/lib/db";
import { seedProjectGitViaRunner } from "@/lib/runner-client";
import { guardMutation, requireUser, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "projects:design-system", 30, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const db = getDb();
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.ownerId, auth.user.id)))
    .limit(1);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const parsed = applyDesignSystemInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid design system selection" }, { status: 400 });
  }

  let dsName: string | null = null;
  let dsMd: string | null = null;

  if (parsed.data.designSystemId) {
    const builtin = BUILTIN_DESIGN_SYSTEMS.find((d) => d.id === parsed.data.designSystemId);
    if (builtin) {
      dsName = builtin.name;
      dsMd = renderDesignSystemMarkdown(builtin.name, builtin.definition);
    } else {
      const [custom] = await db
        .select()
        .from(designSystems)
        .where(
          and(
            eq(designSystems.id, parsed.data.designSystemId),
            eq(designSystems.ownerId, auth.user.id),
          ),
        )
        .limit(1);
      if (!custom) {
        return NextResponse.json({ error: "Design system not found" }, { status: 404 });
      }
      dsName = custom.name;
      dsMd = renderDesignSystemMarkdown(custom.name, custom.definition);
    }
  }

  await db
    .update(projects)
    .set({ designSystemId: parsed.data.designSystemId, updatedAt: new Date() })
    .where(eq(projects.id, project.id));

  let commitSha: string | null = null;
  if (dsMd && dsName) {
    try {
      const seeded = await seedProjectGitViaRunner(project.id, {
        files: { "DESIGN.md": dsMd },
        message: `Apply design system: ${dsName}`,
        preserveExisting: true,
      });
      if (seeded.changed) {
        commitSha = seeded.commitSha;
        await db.insert(versions).values({
          id: generateDnsId("ver"),
          projectId: project.id,
          runId: null,
          commitSha: seeded.commitSha,
          verified: false,
          summary: `Applied design system: ${dsName}`,
        });
      }
    } catch {
      // runner unavailable is non-fatal for saving project metadata
    }
  }

  await writeAuditLog({
    userId: auth.user.id,
    action: "project.design_system_applied",
    target: project.id,
    metadata: { designSystemId: parsed.data.designSystemId, commitSha },
  });

  return NextResponse.json({ designSystemId: parsed.data.designSystemId, name: dsName, commitSha });
}
