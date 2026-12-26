import { NextResponse } from "next/server";
import { verifyPreviewToken } from "@localforge/shared/crypto";
import { extractProjectIdFromHost, PREVIEW_COOKIE_NAME } from "@/lib/preview-auth";

export const dynamic = "force-dynamic";

function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export async function GET(req: Request) {
  const encKey = process.env.APP_ENCRYPTION_KEY;
  if (!encKey) {
    return new NextResponse("Server misconfigured", { status: 500 });
  }

  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const projectId = extractProjectIdFromHost(host);
  if (!projectId) {
    return new NextResponse("Invalid preview host", { status: 400 });
  }

  const cookieToken = readCookie(req.headers.get("cookie"), PREVIEW_COOKIE_NAME);
  if (!cookieToken) {
    return new NextResponse("Preview authorization required", { status: 401 });
  }

  const verified = verifyPreviewToken(cookieToken, encKey, { projectId, kind: "session" });
  if (!verified) {
    return new NextResponse("Preview session invalid or expired", { status: 401 });
  }

  return new NextResponse(null, {
    status: 200,
    headers: {
      "X-LocalForge-Project": projectId,
      "Cache-Control": "no-store",
    },
  });
}
