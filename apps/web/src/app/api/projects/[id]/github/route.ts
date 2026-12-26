import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { githubConnections, projects } from "@localforge/db";
import { githubConnectInputSchema } from "@localforge/shared";
import { encryptSecret, generateDnsId } from "@localforge/shared/crypto";
import { getDb } from "@/lib/db";
import { guardMutation, requireUser, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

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
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const project = await findOwnedProject(id, auth.user.id);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const [conn] = await getDb()
    .select({
      id: githubConnections.id,
      repoOwner: githubConnections.repoOwner,
      repoName: githubConnections.repoName,
      defaultBranch: githubConnections.defaultBranch,
      encryptedToken: githubConnections.encryptedToken,
      lastBranch: githubConnections.lastBranch,
      lastPrUrl: githubConnections.lastPrUrl,
      lastSyncedAt: githubConnections.lastSyncedAt,
    })
    .from(githubConnections)
    .where(eq(githubConnections.projectId, project.id))
    .limit(1);

  if (!conn) return NextResponse.json({ connection: null });
  return NextResponse.json({
    connection: {
      id: conn.id,
      repoOwner: conn.repoOwner,
      repoName: conn.repoName,
      defaultBranch: conn.defaultBranch,
      hasToken: Boolean(conn.encryptedToken),
      lastBranch: conn.lastBranch,
      lastPrUrl: conn.lastPrUrl,
      lastSyncedAt: conn.lastSyncedAt?.toISOString() ?? null,
    },
  });
}

export async function PUT(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "github:connect", 20, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const project = await findOwnedProject(id, auth.user.id);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const encKey = process.env.APP_ENCRYPTION_KEY;
  if (!encKey) return NextResponse.json({ error: "APP_ENCRYPTION_KEY is not configured" }, { status: 500 });

  const parsed = githubConnectInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid GitHub config" }, { status: 400 });
  }

  const db = getDb();
  const [existing] = await db
    .select()
    .from(githubConnections)
    .where(eq(githubConnections.projectId, project.id))
    .limit(1);

  const encryptedToken = parsed.data.token
    ? encryptSecret(parsed.data.token, encKey)
    : existing?.encryptedToken ?? null;

  if (existing) {
    await db
      .update(githubConnections)
      .set({
        repoOwner: parsed.data.repoOwner,
        repoName: parsed.data.repoName,
        defaultBranch: parsed.data.defaultBranch,
        encryptedToken,
        updatedAt: new Date(),
      })
      .where(eq(githubConnections.id, existing.id));
  } else {
    await db.insert(githubConnections).values({
      id: generateDnsId("gh"),
      projectId: project.id,
      repoOwner: parsed.data.repoOwner,
      repoName: parsed.data.repoName,
      defaultBranch: parsed.data.defaultBranch,
      encryptedToken,
    });
  }

  await writeAuditLog({
    userId: auth.user.id,
    action: "github.connected",
    target: project.id,
    metadata: { repo: `${parsed.data.repoOwner}/${parsed.data.repoName}`, defaultBranch: parsed.data.defaultBranch },
  });

  return NextResponse.json({
    connection: {
      repoOwner: parsed.data.repoOwner,
      repoName: parsed.data.repoName,
      defaultBranch: parsed.data.defaultBranch,
      hasToken: Boolean(encryptedToken),
    },
  });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "github:disconnect", 20, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const project = await findOwnedProject(id, auth.user.id);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  await getDb().delete(githubConnections).where(eq(githubConnections.projectId, project.id));
  return NextResponse.json({ disconnected: true });
}
