import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { projects } from "@localforge/db";
import { getDb } from "@/lib/db";
import { loadPreviewEnvAndSecrets } from "@/lib/project-secrets";
import { getProjectSandboxLogs, RunnerHttpError } from "@/lib/runner-client";
import { requireUser } from "@/lib/security";
import { redactSecrets } from "@localforge/shared/crypto";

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

  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const url = new URL(req.url);
  const tail = Number(url.searchParams.get("tail") ?? "200");
  try {
    const logs = await getProjectSandboxLogs(project.id, Number.isFinite(tail) ? tail : 200);
    const encKey = process.env.APP_ENCRYPTION_KEY;
    if (encKey) {
      const { secrets } = await loadPreviewEnvAndSecrets(project.id, encKey);
      return NextResponse.json({
        projectId: logs.projectId,
        lines: logs.lines.map((line) => redactSecrets(line, secrets)),
      });
    }
    return NextResponse.json(logs);
  } catch (err) {
    if (err instanceof RunnerHttpError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to read logs" },
      { status: 502 },
    );
  }
}
