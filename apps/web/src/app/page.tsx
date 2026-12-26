import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/security";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const reqHeaders = await headers();
  const user = await getSessionUser(
    new Request("http://app.localhost:8080/", { headers: reqHeaders }),
  );
  redirect(user ? "/projects" : "/login");
}
