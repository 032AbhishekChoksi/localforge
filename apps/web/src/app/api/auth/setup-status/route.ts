import { NextResponse } from "next/server";
import { count } from "drizzle-orm";
import { user } from "@localforge/db";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [row] = await getDb().select({ total: count() }).from(user);
    const total = Number(row?.total ?? 0);
    return NextResponse.json({ hasUsers: total > 0, registrationMode: total > 0 ? "invite" : "bootstrap-admin" });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Database unavailable" },
      { status: 503 },
    );
  }
}
