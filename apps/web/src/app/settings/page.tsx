import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { desc } from "drizzle-orm";
import { invites, providers } from "@localforge/db";
import { AppHeader } from "@/components/AppHeader";
import { SettingsClient } from "@/components/SettingsClient";
import { getDb } from "@/lib/db";
import { getSessionUser } from "@/lib/security";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const reqHeaders = await headers();
  const user = await getSessionUser(
    new Request("http://app.localhost:8080/settings", { headers: reqHeaders }),
  );
  if (!user) {
    redirect("/login");
  }
  if (user.role !== "admin") {
    redirect("/projects");
  }

  const db = getDb();
  const [inviteRows, providerRows] = await Promise.all([
    db
      .select({
        id: invites.id,
        email: invites.email,
        expiresAt: invites.expiresAt,
        usedAt: invites.usedAt,
        createdAt: invites.createdAt,
      })
      .from(invites)
      .orderBy(desc(invites.createdAt)),
    db.select().from(providers).orderBy(desc(providers.createdAt)),
  ]);

  return (
    <div className="min-h-screen">
      <AppHeader user={user} />
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Admin settings
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Manage invited users and verified AI provider configurations.
          </p>
        </div>
        <SettingsClient
          initialInvites={inviteRows.map((i) => ({
            id: i.id,
            email: i.email,
            expiresAt: i.expiresAt.toISOString(),
            usedAt: i.usedAt ? i.usedAt.toISOString() : null,
            createdAt: i.createdAt.toISOString(),
          }))}
          initialProviders={providerRows.map((p) => ({
            id: p.id,
            name: p.name,
            type: p.type,
            baseUrl: p.baseUrl,
            hasApiKey: Boolean(p.encryptedKey),
            modelRoles: p.modelRoles,
            defaultTokenLimit: p.defaultTokenLimit,
            isActive: p.isActive,
            lastTestedAt: p.lastTestedAt ? p.lastTestedAt.toISOString() : null,
            lastTestStatus: p.lastTestStatus,
            createdAt: p.createdAt.toISOString(),
            updatedAt: p.updatedAt.toISOString(),
          }))}
        />
      </main>
    </div>
  );
}
