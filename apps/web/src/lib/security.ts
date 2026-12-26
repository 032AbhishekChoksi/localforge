import { NextResponse } from "next/server";
import { auditLog } from "@localforge/db";
import {
  generateDnsId,
  generateOpaqueToken,
  timingSafeEqualStrings,
} from "@localforge/shared/crypto";
import type { UserRole } from "@localforge/shared";
import { getAuth } from "./auth";
import { getDb } from "./db";

export const CSRF_COOKIE_NAME = "lf_csrf";
export const CSRF_HEADER_NAME = "x-csrf-token";

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): { ok: boolean; remaining: number; retryAfterSeconds: number } {
  const now = Date.now();
  const existing = rateBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    if (rateBuckets.size > 5_000) {
      for (const [k, v] of rateBuckets) {
        if (v.resetAt <= now) rateBuckets.delete(k);
      }
    }
    return { ok: true, remaining: limit - 1, retryAfterSeconds: 0 };
  }
  existing.count += 1;
  if (existing.count > limit) {
    return {
      ok: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }
  return { ok: true, remaining: limit - existing.count, retryAfterSeconds: 0 };
}

export function resetRateLimitsForTest(): void {
  rateBuckets.clear();
}

export function getAllowedOrigins(): Set<string> {
  const origins = new Set<string>();
  const appUrl = process.env.APP_URL ?? "http://app.localhost:8080";
  try {
    const parsed = new URL(appUrl);
    origins.add(parsed.origin);
    const port = parsed.port ? `:${parsed.port}` : "";
    origins.add(`${parsed.protocol}//localhost${port}`);
    origins.add(`${parsed.protocol}//app.localhost${port}`);
  } catch {
    origins.add("http://app.localhost:8080");
    origins.add("http://localhost:8080");
  }
  return origins;
}

export function verifyRequestOrigin(req: Request): boolean {
  const originHeader = req.headers.get("origin");
  const refererHeader = req.headers.get("referer");
  const allowed = getAllowedOrigins();

  if (originHeader) {
    return allowed.has(originHeader);
  }
  if (refererHeader) {
    try {
      return allowed.has(new URL(refererHeader).origin);
    } catch {
      return false;
    }
  }
  return false;
}

function parseCookieHeader(header: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!header) return map;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    map.set(key, decodeURIComponent(val));
  }
  return map;
}

export function verifyCsrfToken(req: Request): boolean {
  const headerToken = req.headers.get(CSRF_HEADER_NAME);
  const cookies = parseCookieHeader(req.headers.get("cookie"));
  const cookieToken = cookies.get(CSRF_COOKIE_NAME);
  if (!headerToken || !cookieToken) {
    return false;
  }
  return timingSafeEqualStrings(headerToken, cookieToken);
}

export function createCsrfToken(): string {
  return generateOpaqueToken(24);
}

export function getClientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const first = fwd.split(",")[0]?.trim();
    if (first) return first;
  }
  return "local";
}

export function guardMutation(
  req: Request,
  bucketName: string,
  limit = 60,
  windowMs = 60_000,
): NextResponse | null {
  if (!verifyRequestOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }
  if (!verifyCsrfToken(req)) {
    return NextResponse.json({ error: "Invalid or missing CSRF token" }, { status: 403 });
  }
  const rl = checkRateLimit(`${bucketName}:${getClientIp(req)}`, limit, windowMs);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "retry-after": String(rl.retryAfterSeconds) } },
    );
  }
  return null;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export async function getSessionUser(req: Request): Promise<AuthenticatedUser | null> {
  try {
    const session = await getAuth().api.getSession({ headers: req.headers });
    if (!session?.user) {
      return null;
    }
    const rawRole = (session.user as { role?: string }).role;
    return {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
      role: rawRole === "admin" ? "admin" : "user",
    };
  } catch {
    return null;
  }
}

export async function requireUser(
  req: Request,
): Promise<{ user: AuthenticatedUser } | { response: NextResponse }> {
  const user = await getSessionUser(req);
  if (!user) {
    return { response: NextResponse.json({ error: "Authentication required" }, { status: 401 }) };
  }
  return { user };
}

export async function requireAdmin(
  req: Request,
): Promise<{ user: AuthenticatedUser } | { response: NextResponse }> {
  const result = await requireUser(req);
  if ("response" in result) return result;
  if (result.user.role !== "admin") {
    return { response: NextResponse.json({ error: "Admin access required" }, { status: 403 }) };
  }
  return result;
}

export async function writeAuditLog(entry: {
  userId: string | null;
  action: string;
  target: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    await getDb().insert(auditLog).values({
      id: generateDnsId("aud"),
      userId: entry.userId,
      action: entry.action,
      target: entry.target,
      metadata: entry.metadata ?? {},
    });
  } catch (err) {
    console.error("[audit] failed to write audit log:", err instanceof Error ? err.message : err);
  }
}
