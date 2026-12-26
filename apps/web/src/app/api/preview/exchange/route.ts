import { NextResponse } from "next/server";
import { signPreviewToken, verifyPreviewToken } from "@localforge/shared/crypto";
import {
  extractProjectIdFromHost,
  getPreviewProtocol,
  PREVIEW_COOKIE_NAME,
} from "@/lib/preview-auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const encKey = process.env.APP_ENCRYPTION_KEY;
  if (!encKey) {
    return NextResponse.json({ error: "Server misconfigured" }, { status: 500 });
  }

  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const projectId = extractProjectIdFromHost(host);
  if (!projectId) {
    return NextResponse.json({ error: "Invalid preview host" }, { status: 400 });
  }

  const url = new URL(req.url);
  const token = url.searchParams.get("token");
  if (!token) {
    return NextResponse.json({ error: "Missing preview token" }, { status: 401 });
  }

  const verified = verifyPreviewToken(token, encKey, { projectId, kind: "exchange" });
  if (!verified) {
    return NextResponse.json({ error: "Invalid or expired preview token" }, { status: 401 });
  }

  const nextParam = url.searchParams.get("next") ?? "/";
  const safePath = nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : "/";

  const sessionExp = Math.floor(Date.now() / 1000) + 3_600; // 1 hour
  const sessionValue = signPreviewToken(
    { projectId, userId: verified.userId, exp: sessionExp, kind: "session" },
    encKey,
  );

  const redirectTarget = `${getPreviewProtocol()}//${host}${safePath}`;
  const res = NextResponse.redirect(redirectTarget, { status: 302 });
  // Host-only cookie (no Domain attribute) so it is bound strictly to <projectId>.preview.localhost
  res.cookies.set({
    name: PREVIEW_COOKIE_NAME,
    value: sessionValue,
    httpOnly: true,
    sameSite: "lax",
    secure: getPreviewProtocol() === "https:",
    path: "/",
    maxAge: 3_600,
  });
  return res;
}
