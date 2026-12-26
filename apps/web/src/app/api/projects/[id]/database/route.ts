import { NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { envVars, projectDatabases, projects } from "@localforge/db";
import { encryptSecret, generateDnsId, generateOpaqueToken } from "@localforge/shared/crypto";
import { getDb } from "@/lib/db";
import { provisionProjectDatabaseViaRunner, RunnerHttpError } from "@/lib/runner-client";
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

  const rows = await getDb()
    .select({
      environment: projectDatabases.environment,
      dbName: projectDatabases.dbName,
      dbUser: projectDatabases.dbUser,
      createdAt: projectDatabases.createdAt,
    })
    .from(projectDatabases)
    .where(eq(projectDatabases.projectId, id))
    .orderBy(asc(projectDatabases.environment));

  return NextResponse.json({
    databases: rows.map((r) => ({
      environment: r.environment,
      dbName: r.dbName,
      dbUser: r.dbUser,
      createdAt: r.createdAt.toISOString(),
    })),
  });
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardMutation(req, "db:provision", 10, 60_000);
  if (blocked) return blocked;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  if (!(await findOwnedProject(id, auth.user.id))) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const encKey = process.env.APP_ENCRYPTION_KEY;
  if (!encKey) return NextResponse.json({ error: "APP_ENCRYPTION_KEY not configured" }, { status: 500 });

  const db = getDb();
  const created: Array<{ environment: "preview" | "production"; dbName: string; dbUser: string; createdAt: string }> = [];

  try {
    for (const environment of ["preview", "production"] as const) {
      const info = await provisionProjectDatabaseViaRunner(id, environment);
      const now = new Date();
      const encPass = encryptSecret(info.password, encKey);

      await db
        .insert(projectDatabases)
        .values({
          id: generateDnsId("pdb"),
          projectId: id,
          environment,
          dbName: info.dbName,
          dbUser: info.dbUser,
          encryptedPassword: encPass,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [projectDatabases.projectId, projectDatabases.environment],
          set: { dbName: info.dbName, dbUser: info.dbUser, encryptedPassword: encPass, updatedAt: now },
        });

      // Store DATABASE_URL & BETTER_AUTH_SECRET encrypted per environment
      await db
        .insert(envVars)
        .values({
          id: generateDnsId("env"),
          projectId: id,
          environment,
          key: "DATABASE_URL",
          encryptedValue: encryptSecret(info.connectionUrl, encKey),
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [envVars.projectId, envVars.environment, envVars.key],
          set: { encryptedValue: encryptSecret(info.connectionUrl, encKey), updatedAt: now },
        });

      await db
        .insert(envVars)
        .values({
          id: generateDnsId("env"),
          projectId: id,
          environment,
          key: "BETTER_AUTH_SECRET",
          encryptedValue: encryptSecret(generateOpaqueToken(32), encKey),
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing();

      created.push({
        environment,
        dbName: info.dbName,
        dbUser: info.dbUser,
        createdAt: now.toISOString(),
      });
    }

    await writeAuditLog({
      userId: auth.user.id,
      action: "database.provisioned",
      target: id,
      metadata: { environments: ["preview", "production"] },
    });

    return NextResponse.json({ databases: created }, { status: 201 });
  } catch (err) {
    if (err instanceof RunnerHttpError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Database provisioning failed" },
      { status: 502 },
    );
  }
}
