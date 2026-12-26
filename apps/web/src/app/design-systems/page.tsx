import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { designSystems } from "@localforge/db";
import { BUILTIN_DESIGN_SYSTEMS } from "@localforge/shared";
import { AppHeader } from "@/components/AppHeader";
import { DesignSystemsClient } from "@/components/DesignSystemsClient";
import { getDb } from "@/lib/db";
import { getSessionUser } from "@/lib/security";

export const dynamic = "force-dynamic";

export default async function DesignSystemsPage() {
  const reqHeaders = await headers();
  const user = await getSessionUser(
    new Request("http://app.localhost:8080/design-systems", { headers: reqHeaders }),
  );
  if (!user) redirect("/login");

  const customRows = await getDb()
    .select()
    .from(designSystems)
    .where(eq(designSystems.ownerId, user.id))
    .orderBy(desc(designSystems.updatedAt));

  const initial = [
    ...BUILTIN_DESIGN_SYSTEMS,
    ...customRows.map((d) => ({
      id: d.id,
      name: d.name,
      description: d.description,
      builtin: false,
      definition: d.definition,
    })),
  ];

  return (
    <div className="min-h-screen">
      <AppHeader user={user} />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Design systems
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Reusable colors, typography, spacing, radius, and style rules applied to projects and passed to the AI agent.
          </p>
        </div>
        <DesignSystemsClient initial={initial} />
      </main>
    </div>
  );
}
