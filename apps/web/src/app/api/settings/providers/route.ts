import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { providers } from "@localforge/db";
import {
  providerConfigInputSchema,
  providerTestResultSchema,
  type PublicProvider,
} from "@localforge/shared";
import {
  deriveInternalToken,
  encryptSecret,
  generateDnsId,
  redactSecrets,
} from "@localforge/shared/crypto";
import { getDb } from "@/lib/db";
import { guardMutation, requireAdmin, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

function getWorkerBaseUrl(): string {
  if (process.env.WORKER_URL) return process.env.WORKER_URL.replace(/\/$/, "");
  const healthUrl = process.env.WORKER_HEALTH_URL ?? "http://worker:4200/health";
  return healthUrl.replace(/\/health\/?$/, "");
}

function toPublicProvider(row: typeof providers.$inferSelect): PublicProvider {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    baseUrl: row.baseUrl,
    hasApiKey: Boolean(row.encryptedKey),
    modelRoles: row.modelRoles,
    defaultTokenLimit: row.defaultTokenLimit,
    isActive: row.isActive,
    lastTestedAt: row.lastTestedAt ? row.lastTestedAt.toISOString() : null,
    lastTestStatus: row.lastTestStatus,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if ("response" in auth) return auth.response;

  const rows = await getDb().select().from(providers).orderBy(desc(providers.createdAt));
  return NextResponse.json({ providers: rows.map(toPublicProvider) });
}

export async function POST(req: Request) {
  const blocked = guardMutation(req, "providers:save", 15, 60_000);
  if (blocked) return blocked;

  const auth = await requireAdmin(req);
  if ("response" in auth) return auth.response;

  const encryptionKey = process.env.APP_ENCRYPTION_KEY;
  if (!encryptionKey) {
    return NextResponse.json({ error: "APP_ENCRYPTION_KEY is not configured" }, { status: 500 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = providerConfigInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  const workerUrl = getWorkerBaseUrl();
  const internalToken = deriveInternalToken(encryptionKey, "localforge-worker-v1");

  let testResult;
  try {
    const res = await fetch(`${workerUrl}/v1/providers/test`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${internalToken}`,
      },
      body: JSON.stringify({
        type: parsed.data.type,
        baseUrl: parsed.data.baseUrl,
        apiKey: parsed.data.apiKey,
        modelRoles: parsed.data.modelRoles,
      }),
      signal: AbortSignal.timeout(70_000),
    });
    const json: unknown = await res.json();
    if (!res.ok) {
      return NextResponse.json(
        { error: "Provider verification service returned an error", details: json },
        { status: 502 },
      );
    }
    testResult = providerTestResultSchema.parse(json);
  } catch (err) {
    const safeMsg = redactSecrets(
      err instanceof Error ? err.message : "Worker unreachable",
      [parsed.data.apiKey],
    );
    return NextResponse.json(
      { error: `Failed to run provider verification: ${safeMsg}` },
      { status: 502 },
    );
  }

  if (!testResult.ok || testResult.coderRefused) {
    return NextResponse.json(
      {
        error: testResult.error ?? "Provider verification failed",
        testResult,
      },
      { status: 422 },
    );
  }

  const encryptedKey = parsed.data.apiKey
    ? encryptSecret(parsed.data.apiKey, encryptionKey)
    : null;
  const providerId = generateDnsId("prv");
  const now = new Date();
  const db = getDb();

  const created = await db.transaction(async (tx) => {
    if (parsed.data.setActive) {
      await tx.update(providers).set({ isActive: false, updatedAt: now });
    }
    const [row] = await tx
      .insert(providers)
      .values({
        id: providerId,
        name: parsed.data.name,
        type: parsed.data.type,
        baseUrl: parsed.data.baseUrl ?? null,
        encryptedKey,
        modelRoles: parsed.data.modelRoles,
        defaultTokenLimit: parsed.data.defaultTokenLimit,
        isActive: parsed.data.setActive,
        lastTestedAt: now,
        lastTestStatus: "passed",
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return row;
  });

  await writeAuditLog({
    userId: auth.user.id,
    action: "provider.saved",
    target: providerId,
    metadata: {
      type: parsed.data.type,
      modelRoles: parsed.data.modelRoles,
      defaultTokenLimit: parsed.data.defaultTokenLimit,
      hasApiKey: Boolean(encryptedKey),
    },
  });

  return NextResponse.json(
    {
      provider: created ? toPublicProvider(created) : null,
      testResult,
    },
    { status: 201 },
  );
}
