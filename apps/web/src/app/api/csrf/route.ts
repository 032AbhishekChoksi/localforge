import { NextResponse } from "next/server";
import { createCsrfToken, CSRF_COOKIE_NAME } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET() {
  const token = createCsrfToken();
  const isSecure = (process.env.APP_URL ?? "").startsWith("https://");
  const res = NextResponse.json({ csrfToken: token });
  res.cookies.set({
    name: CSRF_COOKIE_NAME,
    value: token,
    httpOnly: false, // readable by same-origin client code for double-submit CSRF header
    sameSite: "lax",
    secure: isSecure,
    path: "/",
    maxAge: 60 * 60 * 24,
  });
  return res;
}
