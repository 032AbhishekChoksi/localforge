import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { designSystems, projects, templates, versions } from "@localforge/db";
import {
  BUILTIN_DESIGN_SYSTEMS,
  BUILTIN_TEMPLATES,
  createProjectInputSchema,
  renderDesignSystemMarkdown,
  toDnsSlug,
} from "@localforge/shared";
import { generateDnsId } from "@localforge/shared/crypto";
import { getDb } from "@/lib/db";
import { seedProjectGitViaRunner } from "@/lib/runner-client";
import { guardMutation, requireUser, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const rows = await getDb()
    .select({
      id: projects.id,
      name: projects.name,
      slug: projects.slug,
      status: projects.status,
      designSystemId: projects.designSystemId,
      createdAt: projects.createdAt,
      updatedAt: projects.updatedAt,
    })
    .from(projects)
    .where(eq(projects.ownerId, auth.user.id))
    .orderBy(desc(projects.updatedAt));

  return NextResponse.json({ projects: rows });
}

export async function POST(req: Request) {
  const blocked = guardMutation(req, "projects:create", 30, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createProjectInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  const projectId = generateDnsId("proj");
  const slugBase = parsed.data.slug ?? toDnsSlug(parsed.data.name);
  const slugSuffix = projectId.slice(-6);
  const slug = parsed.data.slug ? parsed.data.slug : `${slugBase}-${slugSuffix}`;

  try {
    const db = getDb();
    const [created] = await db
      .insert(projects)
      .values({
        id: projectId,
        ownerId: auth.user.id,
        name: parsed.data.name,
        slug,
        status: "idle",
        templateId: parsed.data.templateId ?? null,
        designSystemId: parsed.data.designSystemId ?? null,
      })
      .returning({
        id: projects.id,
        name: projects.name,
        slug: projects.slug,
        status: projects.status,
        templateId: projects.templateId,
        designSystemId: projects.designSystemId,
        createdAt: projects.createdAt,
        updatedAt: projects.updatedAt,
      });

    // Seed starter template and/or DESIGN.md into external bare Git repo (best-effort)
    const seedFiles: Record<string, string> = {};
    let seedLabel = "";
    if (parsed.data.templateId) {
      const builtinTpl = BUILTIN_TEMPLATES.find((t) => t.id === parsed.data.templateId);
      if (builtinTpl) {
        Object.assign(seedFiles, builtinTpl.definition.files);
        seedLabel = builtinTpl.name;
      } else {
        const [customTpl] = await db
          .select()
          .from(templates)
          .where(and(eq(templates.id, parsed.data.templateId), eq(templates.ownerId, auth.user.id)))
          .limit(1);
        if (customTpl) {
          Object.assign(seedFiles, customTpl.definition.files);
          seedLabel = customTpl.name;
        }
      }
    }
    if (parsed.data.designSystemId) {
      const builtinDs = BUILTIN_DESIGN_SYSTEMS.find((d) => d.id === parsed.data.designSystemId);
      if (builtinDs) {
        seedFiles["DESIGN.md"] = renderDesignSystemMarkdown(builtinDs.name, builtinDs.definition);
      } else {
        const [customDs] = await db
          .select()
          .from(designSystems)
          .where(and(eq(designSystems.id, parsed.data.designSystemId), eq(designSystems.ownerId, auth.user.id)))
          .limit(1);
        if (customDs) {
          seedFiles["DESIGN.md"] = renderDesignSystemMarkdown(customDs.name, customDs.definition);
        }
      }
    }
    if (Object.keys(seedFiles).length > 0) {
      try {
        const seeded = await seedProjectGitViaRunner(projectId, {
          files: seedFiles,
          message: seedLabel ? `Initial template: ${seedLabel}` : "Initial project design system",
          preserveExisting: false,
        });
        await db.insert(versions).values({
          id: generateDnsId("ver"),
          projectId,
          runId: null,
          commitSha: seeded.commitSha,
          verified: false,
          summary: seedLabel ? `Seeded from template: ${seedLabel}` : "Seeded DESIGN.md",
        });
      } catch {
        // non-fatal if runner is temporarily unavailable
      }
    }

    await writeAuditLog({
      userId: auth.user.id,
      action: "project.created",
      target: projectId,
      metadata: { slug, templateId: parsed.data.templateId ?? null, designSystemId: parsed.data.designSystemId ?? null },
    });

    return NextResponse.json({ project: created }, { status: 201 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("unique") || msg.includes("duplicate")) {
      return NextResponse.json({ error: "A project with that slug already exists" }, { status: 409 });
    }
    console.error("[projects:create] error:", msg);
    return NextResponse.json({ error: "Failed to create project" }, { status: 500 });
  }
}
