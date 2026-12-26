import { NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { envVars, projects } from "@localforge/db";
import {
  deleteEnvVarInputSchema,
  environmentSchema,
  upsertEnvVarInputSchema,
} from "@localforge/shared";
import { encryptSecret, generateDnsId } from "@localforge/shared/crypto";
import { getDb } from "@/lib/db";
import { guardMutation, requireUser, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

async function findOwnedProject(projectId: string, userId: string) {
  const [p] = await getDb()
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.ownerId, userId)))
    .limit(1);
  return p ?? null;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  if (!(await findOwnedProject(id, auth.user.id))) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const url = new URL(req.url);
  const envFilter = url.searchParams.get("environment");
  const parsedEnv = envFilter ? environmentSchema.safeParse(envFilter) : null;

  const rows = await getDb()
    .select({
      id: envVars.id,
      environment: envVars.environment,
      key: envVars.key,
      updatedAt: envVars.updatedAt,
    })
    .from(envVars)
    .where(
      parsedEnv?.success
        ? and(eq(envVars.projectId, id), eq(envVars.environment, parsedEnv.data))
        : eq(envVars.projectId, id),
    )
    .orderBy(asc(envVars.environment), asc(envVars.key));

  // Never return decrypted secret values after saving (section 8.7)
  return NextResponse.json({
    envVars: rows.map((r) => ({
      id: r.id,
      environment: r.environment,
      key: r.key,
      hasValue: true,
      updatedAt: r.updatedAt.toISOString(),
    })),
  });
}

export async function PUT(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "env:put", 40, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  if (!(await findOwnedProject(id, auth.user.id))) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const encKey = process.env.APP_ENCRYPTION_KEY;
  if (!encKey) return NextResponse.json({ error: "APP_ENCRYPTION_KEY not configured" }, { status: 500 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = upsertEnvVarInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  const encryptedValue = encryptSecret(parsed.data.value, encKey);
  const now = new Date();
  const db = getDb();

  await db
    .insert(envVars)
    .values({
      id: generateDnsId("env"),
      projectId: id,
      environment: parsed.data.environment,
      key: parsed.data.key,
      encryptedValue,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [envVars.projectId, envVars.environment, envVars.key],
      set: { encryptedValue, updatedAt: now },
    });

  await writeAuditLog({
    userId: auth.user.id,
    action: "env.upserted",
    target: id,
    metadata: { environment: parsed.data.environment, key: parsed.data.key },
  });

  return NextResponse.json({
    ok: true,
    envVar: {
      environment: parsed.data.environment,
      key: parsed.data.key,
      hasValue: true,
      updatedAt: now.toISOString(),
    },
  });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "env:delete", 40, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  if (!(await findOwnedProject(id, auth.user.id))) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = deleteEnvVarInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }

  await getDb()
    .delete(envVars)
    .where(
      and(
        eq(envVars.projectId, id),
        eq(envVars.environment, parsed.data.environment),
        eq(envVars.key, parsed.data.key),
      ),
    );

  await writeAuditLog({
    userId: auth.user.id,
    action: "env.deleted",
    target: id,
    metadata: { environment: parsed.data.environment, key: parsed.data.key },
  });

  return NextResponse.json({ ok: true });
}
