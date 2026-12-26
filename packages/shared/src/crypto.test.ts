import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  decryptSecret,
  deriveInternalToken,
  encryptSecret,
  generateDnsId,
  hashToken,
  redactSecrets,
  signPreviewToken,
  timingSafeEqualStrings,
  verifyPreviewToken,
} from "./crypto.js";

const KEY = crypto.randomBytes(32).toString("hex");
const OTHER_KEY = crypto.randomBytes(32).toString("hex");

describe("AES-256-GCM secret encryption", () => {
  it("round-trips secrets with unique IVs", () => {
    const a = encryptSecret("sk-test-secret-123456", KEY);
    const b = encryptSecret("sk-test-secret-123456", KEY);
    expect(a).not.toBe(b);
    expect(a.startsWith("v1:")).toBe(true);
    expect(decryptSecret(a, KEY)).toBe("sk-test-secret-123456");
    expect(decryptSecret(b, KEY)).toBe("sk-test-secret-123456");
  });

  it("rejects wrong key and tampered ciphertext", () => {
    const enc = encryptSecret("top-secret-value", KEY);
    expect(() => decryptSecret(enc, OTHER_KEY)).toThrow();
    const parts = enc.split(":");
    const raw = Buffer.from(parts[3]!, "base64url");
    raw[0] = raw[0]! ^ 0xff;
    parts[3] = raw.toString("base64url");
    expect(() => decryptSecret(parts.join(":"), KEY)).toThrow();
  });
});

describe("tokens and redaction", () => {
  it("hashes tokens deterministically and compares timing-safely", () => {
    expect(hashToken("abc")).toBe(hashToken("abc"));
    expect(hashToken("abc")).not.toBe(hashToken("abd"));
    expect(timingSafeEqualStrings("abc", "abc")).toBe(true);
    expect(timingSafeEqualStrings("abc", "abcd")).toBe(false);
  });

  it("derives distinct HKDF internal tokens per purpose", () => {
    const a = deriveInternalToken(KEY, "worker-v1");
    const b = deriveInternalToken(KEY, "preview-v1");
    expect(a).not.toBe(b);
    expect(a).toHaveLength(64);
  });

  it("redacts secrets from log text", () => {
    const redacted = redactSecrets("Authorization: Bearer sk-live-999999 failed", [
      "sk-live-999999",
      null,
      "x",
    ]);
    expect(redacted).toBe("Authorization: Bearer [REDACTED] failed");
  });

  it("generates lowercase DNS-safe IDs", () => {
    const id = generateDnsId("proj");
    expect(id).toMatch(/^proj-[0-9a-f]{12}$/);
  });

  it("signs and verifies preview tokens with project, kind, and expiry checks", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const token = signPreviewToken(
      { projectId: "proj-abcdef123456", userId: "usr-1", exp: nowSec + 300, kind: "exchange" },
      KEY,
    );
    expect(
      verifyPreviewToken(token, KEY, { projectId: "proj-abcdef123456", kind: "exchange" }),
    ).not.toBeNull();
    expect(
      verifyPreviewToken(token, KEY, { projectId: "proj-other0000000", kind: "exchange" }),
    ).toBeNull();
    expect(
      verifyPreviewToken(token, KEY, { projectId: "proj-abcdef123456", kind: "session" }),
    ).toBeNull();
    expect(
      verifyPreviewToken(token, OTHER_KEY, { projectId: "proj-abcdef123456", kind: "exchange" }),
    ).toBeNull();
    const expired = signPreviewToken(
      { projectId: "proj-abcdef123456", userId: "usr-1", exp: nowSec - 1, kind: "exchange" },
      KEY,
    );
    expect(
      verifyPreviewToken(expired, KEY, { projectId: "proj-abcdef123456", kind: "exchange" }),
    ).toBeNull();
  });
});
