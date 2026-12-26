import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { invites } from "@localforge/db";
import { createInviteInputSchema } from "@localforge/shared";
import { generateDnsId, generateOpaqueToken, hashToken } from "@localforge/shared/crypto";
import { getDb } from "@/lib/db";
import { guardMutation, requireAdmin, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if ("response" in auth) return auth.response;

  const rows = await getDb()
    .select({
      id: invites.id,
      email: invites.email,
      expiresAt: invites.expiresAt,
      usedAt: invites.usedAt,
      createdAt: invites.createdAt,
    })
    .from(invites)
    .orderBy(desc(invites.createdAt));

  return NextResponse.json({ invites: rows });
}

export async function POST(req: Request) {
  const blocked = guardMutation(req, "invites:create", 30, 60_000);
  if (blocked) return blocked;

  const auth = await requireAdmin(req);
  if ("response" in auth) return auth.response;

  let body: unknown = {};
  try {
    const text = await req.text();
    if (text.trim()) body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createInviteInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  const rawToken = generateOpaqueToken(32);
  const tokenHash = hashToken(rawToken);
  const inviteId = generateDnsId("inv");
  const expiresAt = new Date(Date.now() + parsed.data.expiresInHours * 3_600_000);

  await getDb().insert(invites).values({
    id: inviteId,
    tokenHash,
    email: parsed.data.email ?? null,
    createdByUserId: auth.user.id,
    expiresAt,
  });

  await writeAuditLog({
    userId: auth.user.id,
    action: "invite.created",
    target: inviteId,
    metadata: { email: parsed.data.email ?? null, expiresInHours: parsed.data.expiresInHours },
  });

  const appUrl = process.env.APP_URL ?? "http://app.localhost:8080";
  const inviteUrl = `${appUrl.replace(/\/$/, "")}/login?invite=${encodeURIComponent(rawToken)}`;

  return NextResponse.json(
    {
      invite: {
        id: inviteId,
        email: parsed.data.email ?? null,
        expiresAt: expiresAt.toISOString(),
        inviteUrl,
        token: rawToken,
      },
    },
    { status: 201 },
  );
}
