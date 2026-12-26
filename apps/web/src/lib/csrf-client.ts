"use client";

let cachedToken: string | null = null;

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const parts = document.cookie.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export async function getCsrfToken(): Promise<string> {
  const fromCookie = readCookie("lf_csrf");
  if (fromCookie) {
    cachedToken = fromCookie;
    return fromCookie;
  }
  if (cachedToken) return cachedToken;
  const res = await fetch("/api/csrf", { cache: "no-store", credentials: "same-origin" });
  if (!res.ok) {
    throw new Error("Failed to obtain CSRF token");
  }
  const data = (await res.json()) as { csrfToken: string };
  cachedToken = data.csrfToken;
  return data.csrfToken;
}

export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  if (method !== "GET" && method !== "HEAD") {
    const token = await getCsrfToken();
    headers.set("x-csrf-token", token);
    if (init.body && !headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
  }
  return fetch(input, {
    ...init,
    headers,
    credentials: "same-origin",
  });
}
