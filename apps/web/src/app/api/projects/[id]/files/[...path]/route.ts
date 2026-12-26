import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { projects, versions } from "@localforge/db";
import { generateDnsId } from "@localforge/shared/crypto";
import { getDb } from "@/lib/db";
import {
  commitProjectWorkspaceViaRunner,
  deleteProjectFileViaRunner,
  readProjectFileViaRunner,
  RunnerHttpError,
  writeProjectFileViaRunner,
} from "@/lib/runner-client";
import { guardMutation, requireUser, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

const putBodySchema = z.object({
  content: z.string().max(512_000),
  expectedHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  commitMessage: z.string().trim().min(1).max(200).optional(),
});

function extractRelPath(segments: string[]): string | null {
  if (!segments || segments.length === 0) return null;
  const decoded = segments.map((s) => decodeURIComponent(s));
  for (const part of decoded) {
    if (!part || part === ".." || part === "." || part === ".git" || part.includes("\0") || part.includes("\\")) {
      return null;
    }
  }
  return decoded.join("/");
}

async function findOwnedProject(projectId: string, userId: string) {
  const [project] = await getDb()
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.ownerId, userId)))
    .limit(1);
  return project ?? null;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string; path: string[] }> },
) {
  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id, path } = await context.params;
  const relPath = extractRelPath(path);
  if (!relPath) return NextResponse.json({ error: "Invalid file path" }, { status: 400 });

  const project = await findOwnedProject(id, auth.user.id);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  try {
    const file = await readProjectFileViaRunner(project.id, relPath);
    return NextResponse.json(file);
  } catch (err) {
    if (err instanceof RunnerHttpError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to read file" },
      { status: 502 },
    );
  }
}

export async function PUT(
  req: Request,
  context: { params: Promise<{ id: string; path: string[] }> },
) {
  const blocked = guardMutation(req, "files:write", 120, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id, path } = await context.params;
  const relPath = extractRelPath(path);
  if (!relPath) return NextResponse.json({ error: "Invalid file path" }, { status: 400 });

  const project = await findOwnedProject(id, auth.user.id);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const parsed = putBodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid payload" },
      { status: 400 },
    );
  }

  try {
    const saved = await writeProjectFileViaRunner(
      project.id,
      relPath,
      parsed.data.content,
      parsed.data.expectedHash,
    );

    let commitSha: string | null = null;
    if (parsed.data.commitMessage) {
      const committed = await commitProjectWorkspaceViaRunner(project.id, parsed.data.commitMessage);
      if (committed.changed) {
        commitSha = committed.commitSha;
        await getDb().insert(versions).values({
          id: generateDnsId("ver"),
          projectId: project.id,
          runId: null,
          commitSha: committed.commitSha,
          verified: false,
          summary: parsed.data.commitMessage,
        });
      }
    }

    await writeAuditLog({
      userId: auth.user.id,
      action: "file.saved",
      target: project.id,
      metadata: { path: relPath, bytes: saved.bytes, commitSha },
    });

    return NextResponse.json({ ...saved, commitSha });
  } catch (err) {
    if (err instanceof RunnerHttpError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save file" },
      { status: 502 },
    );
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string; path: string[] }> },
) {
  const blocked = guardMutation(req, "files:delete", 60, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id, path } = await context.params;
  const relPath = extractRelPath(path);
  if (!relPath) return NextResponse.json({ error: "Invalid file path" }, { status: 400 });

  const project = await findOwnedProject(id, auth.user.id);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  try {
    const res = await deleteProjectFileViaRunner(project.id, relPath);
    await writeAuditLog({
      userId: auth.user.id,
      action: "file.deleted",
      target: project.id,
      metadata: { path: relPath },
    });
    return NextResponse.json(res);
  } catch (err) {
    if (err instanceof RunnerHttpError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete file" },
      { status: 502 },
    );
  }
}
