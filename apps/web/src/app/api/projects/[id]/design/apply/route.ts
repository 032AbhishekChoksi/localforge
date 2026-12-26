import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { projects, versions } from "@localforge/db";
import { applyDesignEditInputSchema, applyDesignEditToSource } from "@localforge/shared";
import { generateDnsId } from "@localforge/shared/crypto";
import { getDb } from "@/lib/db";
import {
  commitProjectWorkspaceViaRunner,
  readProjectFileViaRunner,
  RunnerHttpError,
  writeProjectFileViaRunner,
} from "@/lib/runner-client";
import { guardMutation, requireUser, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "design:apply", 60, 60_000);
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

  const parsed = applyDesignEditInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid design edit payload" },
      { status: 400 },
    );
  }

  try {
    const existing = await readProjectFileViaRunner(project.id, parsed.data.path);
    const updated = applyDesignEditToSource(
      existing.content,
      parsed.data.line,
      parsed.data.changes,
      parsed.data.column,
    );

    if (!updated.applied) {
      return NextResponse.json(
        { error: updated.error ?? "Could not apply design edit to source", warnings: updated.warnings },
        { status: 422 },
      );
    }

    if (!updated.changed) {
      return NextResponse.json({
        applied: true,
        changed: false,
        path: existing.path,
        tagName: updated.tagName,
        updatedClasses: updated.updatedClasses,
        warnings: updated.warnings,
        commitSha: null,
      });
    }

    const saved = await writeProjectFileViaRunner(
      project.id,
      existing.path,
      updated.source,
      parsed.data.expectedHash ?? existing.hash,
    );

    let commitSha: string | null = null;
    if (parsed.data.commit) {
      const summary = `Design edit: <${updated.tagName ?? "element"}> in ${existing.path}:${parsed.data.line}`;
      const committed = await commitProjectWorkspaceViaRunner(project.id, summary);
      if (committed.changed) {
        commitSha = committed.commitSha;
        await getDb().insert(versions).values({
          id: generateDnsId("ver"),
          projectId: project.id,
          runId: null,
          commitSha: committed.commitSha,
          verified: false,
          summary,
        });
      }
    }

    await writeAuditLog({
      userId: auth.user.id,
      action: "design.applied",
      target: project.id,
      metadata: { path: existing.path, line: parsed.data.line, tagName: updated.tagName, commitSha },
    });

    return NextResponse.json({
      applied: true,
      changed: true,
      path: saved.path,
      hash: saved.hash,
      tagName: updated.tagName,
      updatedClasses: updated.updatedClasses,
      warnings: updated.warnings,
      commitSha,
    });
  } catch (err) {
    if (err instanceof RunnerHttpError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to apply design edit" },
      { status: 502 },
    );
  }
}
