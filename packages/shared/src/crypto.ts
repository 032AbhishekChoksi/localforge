import crypto from "node:crypto";

const CIPHER_PREFIX = "v1";
const IV_BYTES = 12;
const KEY_BYTES = 32;

function parseKeyMaterial(rawKey: string): Buffer {
  const trimmed = rawKey.trim();
  if (!trimmed) {
    throw new Error("APP_ENCRYPTION_KEY is required");
  }
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  const b64 = Buffer.from(trimmed, "base64");
  if (b64.length === KEY_BYTES) {
    return b64;
  }
  throw new Error("APP_ENCRYPTION_KEY must be 32 bytes (64 hex chars or base64)");
}

export function encryptSecret(plaintext: string, rawKey: string): string {
  const key = parseKeyMaterial(rawKey);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [
    CIPHER_PREFIX,
    iv.toString("base64url"),
    authTag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(":");
}

export function decryptSecret(encoded: string, rawKey: string): string {
  const key = parseKeyMaterial(rawKey);
  const parts = encoded.split(":");
  if (parts.length !== 4 || parts[0] !== CIPHER_PREFIX) {
    throw new Error("Unsupported encrypted secret format");
  }
  const [, ivB64, tagB64, dataB64] = parts;
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error("Malformed encrypted secret payload");
  }
  const iv = Buffer.from(ivB64, "base64url");
  const authTag = Buffer.from(tagB64, "base64url");
  const ciphertext = Buffer.from(dataB64, "base64url");
  if (iv.length !== IV_BYTES) {
    throw new Error("Invalid IV length");
  }
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plaintext.toString("utf8");
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Derive a purpose-bound internal token from APP_ENCRYPTION_KEY using HKDF-SHA256
 * so internal services (web <-> worker) share a dedicated token without requiring
 * extra manual env setup on existing .env files.
 */
export function deriveInternalToken(rawKey: string, purpose: string): string {
  const key = parseKeyMaterial(rawKey);
  const derived = crypto.hkdfSync(
    "sha256",
    key,
    Buffer.from("localforge-hkdf-salt-v1", "utf8"),
    Buffer.from(purpose, "utf8"),
    32,
  );
  return Buffer.from(derived).toString("hex");
}

export function redactSecrets(input: string, secrets: Array<string | null | undefined>): string {
  let output = input;
  for (const secret of secrets) {
    if (secret && secret.length >= 6) {
      output = output.split(secret).join("[REDACTED]");
    }
  }
  return output;
}

export function generateDnsId(prefix: string): string {
  const suffix = crypto.randomBytes(6).toString("hex");
  const cleanPrefix = prefix.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6) || "id";
  return `${cleanPrefix}-${suffix}`;
}

export interface PreviewTokenPayload {
  projectId: string;
  userId: string;
  exp: number;
  kind: "exchange" | "session";
}

/**
 * Sign a short-lived preview token or host-only session cookie value with HMAC-SHA256
 * using a key derived from APP_ENCRYPTION_KEY via HKDF-SHA256.
 */
export function signPreviewToken(
  payload: PreviewTokenPayload,
  rawAppKey: string,
): string {
  const signingKey = deriveInternalToken(rawAppKey, "localforge-preview-hmac-v1");
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", signingKey)
    .update(body, "utf8")
    .digest("base64url");
  return `${body}.${sig}`;
}

export function verifyPreviewToken(
  token: string,
  rawAppKey: string,
  expected: { projectId: string; kind: "exchange" | "session" },
  nowMs = Date.now(),
): PreviewTokenPayload | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const signingKey = deriveInternalToken(rawAppKey, "localforge-preview-hmac-v1");
  const expectedSig = crypto
    .createHmac("sha256", signingKey)
    .update(body, "utf8")
    .digest("base64url");
  if (!timingSafeEqualStrings(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as Partial<PreviewTokenPayload>;
    if (
      parsed.kind !== expected.kind ||
      parsed.projectId !== expected.projectId ||
      typeof parsed.userId !== "string" ||
      typeof parsed.exp !== "number"
    ) {
      return null;
    }
    if (parsed.exp <= Math.floor(nowMs / 1000)) {
      return null;
    }
    return parsed as PreviewTokenPayload;
  } catch {
    return null;
  }
}
