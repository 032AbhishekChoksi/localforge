import { NextResponse } from "next/server";
import { hashPassword } from "better-auth/crypto";
import { and, count, eq, gt, isNull, sql } from "drizzle-orm";
import { account, invites, user } from "@localforge/db";
import { registerInputSchema, type UserRole } from "@localforge/shared";
import { generateDnsId, hashToken } from "@localforge/shared/crypto";
import { getDb } from "@/lib/db";
import { guardMutation, writeAuditLog } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const blocked = guardMutation(req, "auth:register", 15, 60_000);
  if (blocked) return blocked;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = registerInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  const { name, email, password, inviteToken } = parsed.data;
  const passwordHash = await hashPassword(password);
  const db = getDb();

  try {
    const created = await db.transaction(async (tx) => {
      // Serialize concurrent signups so only the very first user becomes admin.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(71001)`);

      const [existingEmail] = await tx
        .select({ id: user.id })
        .from(user)
        .where(eq(user.email, email))
        .limit(1);
      if (existingEmail) {
        return { error: "An account with this email already exists", status: 409 as const };
      }

      const [totalRow] = await tx.select({ total: count() }).from(user);
      const isBootstrapAdmin = Number(totalRow?.total ?? 0) === 0;
      let role: UserRole = "user";
      let inviteId: string | null = null;

      if (isBootstrapAdmin) {
        role = "admin";
      } else {
        if (!inviteToken) {
          return {
            error: "Open registration is closed. A valid invite link is required.",
            status: 403 as const,
          };
        }
        const tokenHash = hashToken(inviteToken);
        const now = new Date();
        const [invite] = await tx
          .select()
          .from(invites)
          .where(
            and(
              eq(invites.tokenHash, tokenHash),
              isNull(invites.usedAt),
              gt(invites.expiresAt, now),
            ),
          )
          .limit(1);

        if (!invite) {
          return {
            error: "Invite token is invalid, expired, or already used.",
            status: 403 as const,
          };
        }
        if (invite.email && invite.email.toLowerCase() !== email) {
          return {
            error: "This invite link is restricted to a different email address.",
            status: 403 as const,
          };
        }
        inviteId = invite.id;
      }

      const userId = generateDnsId("usr");
      const accountId = generateDnsId("acc");
      const now = new Date();

      await tx.insert(user).values({
        id: userId,
        name,
        email,
        emailVerified: true,
        role,
        createdAt: now,
        updatedAt: now,
      });

      await tx.insert(account).values({
        id: accountId,
        accountId: userId,
        providerId: "credential",
        userId,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      });

      if (inviteId) {
        await tx
          .update(invites)
          .set({ usedAt: now, usedByUserId: userId, updatedAt: now })
          .where(eq(invites.id, inviteId));
      }

      return {
        status: 201 as const,
        user: { id: userId, name, email, role },
        inviteId,
      };
    });

    if ("error" in created) {
      return NextResponse.json({ error: created.error }, { status: created.status });
    }

    await writeAuditLog({
      userId: created.user.id,
      action: created.user.role === "admin" ? "user.bootstrap_admin" : "user.register_invite",
      target: created.user.id,
      metadata: { role: created.user.role, inviteId: created.inviteId },
    });

    return NextResponse.json({ ok: true, user: created.user }, { status: 201 });
  } catch (err) {
    console.error("[auth:register] error:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Registration failed" }, { status: 500 });
  }
}
