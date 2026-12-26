import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { projects } from "@localforge/db";
import { AppHeader } from "@/components/AppHeader";
import { ProjectWorkspaceClient } from "@/components/ProjectWorkspaceClient";
import { getDb } from "@/lib/db";
import { getSessionUser } from "@/lib/security";

export const dynamic = "force-dynamic";

export default async function ProjectDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const reqHeaders = await headers();
  const user = await getSessionUser(
    new Request("http://app.localhost:8080/projects", { headers: reqHeaders }),
  );
  if (!user) {
    redirect("/login");
  }

  const { id } = await params;
  const [project] = await getDb()
    .select({
      id: projects.id,
      name: projects.name,
      slug: projects.slug,
      status: projects.status,
    })
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.ownerId, user.id)))
    .limit(1);

  if (!project) {
    notFound();
  }

  return (
    <div className="min-h-screen">
      <AppHeader user={user} />
      <ProjectWorkspaceClient project={project} />
    </div>
  );
}
