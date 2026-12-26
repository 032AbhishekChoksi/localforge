import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { projects } from "@localforge/db";
import { AppHeader } from "@/components/AppHeader";
import { ProjectsClient } from "@/components/ProjectsClient";
import { getDb } from "@/lib/db";
import { getSessionUser } from "@/lib/security";

export const dynamic = "force-dynamic";

export default async function ProjectsPage() {
  const reqHeaders = await headers();
  const user = await getSessionUser(
    new Request("http://app.localhost:8080/projects", { headers: reqHeaders }),
  );
  if (!user) {
    redirect("/login");
  }

  const rows = await getDb()
    .select({
      id: projects.id,
      name: projects.name,
      slug: projects.slug,
      status: projects.status,
      createdAt: projects.createdAt,
      updatedAt: projects.updatedAt,
    })
    .from(projects)
    .where(eq(projects.ownerId, user.id))
    .orderBy(desc(projects.updatedAt));

  const serialized = rows.map((r) => ({
    ...r,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));

  return (
    <div className="min-h-screen">
      <AppHeader user={user} />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Your projects
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Each project is strictly scoped to your account and receives a lowercase DNS-safe slug.
          </p>
        </div>
        <ProjectsClient initialProjects={serialized} />
      </main>
    </div>
  );
}
