import { dnsLabelSchema } from "@localforge/shared";
import { signPreviewToken } from "@localforge/shared/crypto";

export const PREVIEW_COOKIE_NAME = "lf_preview_session";

export function getPreviewDomain(): string {
  return (process.env.PREVIEW_DOMAIN ?? "preview.localhost").toLowerCase();
}

export function getPreviewPort(): string {
  const appUrl = process.env.APP_URL;
  if (appUrl) {
    try {
      const parsed = new URL(appUrl);
      if (parsed.port) return `:${parsed.port}`;
      return "";
    } catch {
      // fall through
    }
  }
  const port = process.env.HTTP_PORT ?? "8080";
  return port === "80" || port === "443" ? "" : `:${port}`;
}

export function getPreviewProtocol(): string {
  return (process.env.APP_URL ?? "http://app.localhost:8080").startsWith("https://")
    ? "https:"
    : "http:";
}

export function extractProjectIdFromHost(hostHeader: string | null): string | null {
  if (!hostHeader) return null;
  const hostname = hostHeader.split(":")[0]?.trim().toLowerCase();
  if (!hostname) return null;
  const suffix = `.${getPreviewDomain()}`;
  if (!hostname.endsWith(suffix)) return null;
  const label = hostname.slice(0, -suffix.length);
  const parsed = dnsLabelSchema.safeParse(label);
  return parsed.success ? parsed.data : null;
}

export function buildPreviewUrls(
  projectId: string,
  userId: string,
  encryptionKey: string,
): { previewOrigin: string; previewUrl: string } {
  const previewOrigin = `${getPreviewProtocol()}//${projectId}.${getPreviewDomain()}${getPreviewPort()}`;
  const exp = Math.floor(Date.now() / 1000) + 300; // 5-minute exchange token
  const token = signPreviewToken({ projectId, userId, exp, kind: "exchange" }, encryptionKey);
  return {
    previewOrigin,
    previewUrl: `${previewOrigin}/__lf_auth?token=${encodeURIComponent(token)}`,
  };
}
