import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { strToU8, zipSync, type Zippable } from "fflate";
import { envVars, projectDatabases, projects } from "@localforge/db";
import {
  generateExportDockerfile,
  generateExportEnvExample,
  generateExportReadme,
  isAllowedExportPath,
} from "@localforge/shared";
import { getDb } from "@/lib/db";
import { collectProjectExportViaRunner, RunnerHttpError } from "@/lib/runner-client";
import { requireUser, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const db = getDb();
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.ownerId, auth.user.id)))
    .limit(1);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const url = new URL(req.url);
  const commitSha = url.searchParams.get("commitSha") ?? undefined;
  if (commitSha && !/^[0-9a-f]{7,40}$/.test(commitSha)) {
    return NextResponse.json({ error: "Invalid commitSha" }, { status: 400 });
  }

  try {
    const [exported, envKeyRows, dbRows] = await Promise.all([
      collectProjectExportViaRunner(project.id, commitSha),
      db
        .select({ key: envVars.key })
        .from(envVars)
        .where(eq(envVars.projectId, project.id)),
      db
        .select({ id: projectDatabases.id })
        .from(projectDatabases)
        .where(eq(projectDatabases.projectId, project.id))
        .limit(1),
    ]);

    const archiveEntries: Zippable = {};
    let hasDockerfile = false;
    let hasReadme = false;
    let hasEnvExample = false;

    for (const file of exported.files) {
      if (!isAllowedExportPath(file.path)) continue;
      if (file.path === "Dockerfile") hasDockerfile = true;
      if (file.path === "README.md") hasReadme = true;
      if (file.path === ".env.example") hasEnvExample = true;
      archiveEntries[file.path] = Buffer.from(file.contentBase64, "base64");
    }

    // Always ensure Dockerfile, README.md, and key-only .env.example exist in export
    if (!hasDockerfile) {
      archiveEntries["Dockerfile"] = strToU8(generateExportDockerfile());
    }
    if (!hasReadme) {
      archiveEntries["README.md"] = strToU8(generateExportReadme(project.name, project.slug));
    }
    if (!hasEnvExample) {
      archiveEntries[".env.example"] = strToU8(
        generateExportEnvExample({
          existingKeys: envKeyRows.map((r) => r.key),
          hasDatabase: dbRows.length > 0,
        }),
      );
    }

    const zipBytes = zipSync(archiveEntries, { level: 6 });

    await writeAuditLog({
      userId: auth.user.id,
      action: "project.exported",
      target: project.id,
      metadata: { commitSha: exported.commitSha, fileCount: Object.keys(archiveEntries).length },
    });

    return new Response(Buffer.from(zipBytes), {
      status: 200,
      headers: {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="${project.slug}.zip"`,
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    if (err instanceof RunnerHttpError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Export failed" },
      { status: 502 },
    );
  }
}
