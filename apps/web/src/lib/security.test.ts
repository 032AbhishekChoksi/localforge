import { describe, expect, it } from "vitest";
import {
  checkRateLimit,
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  resetRateLimitsForTest,
  verifyCsrfToken,
  verifyRequestOrigin,
} from "./security";

describe("security helpers", () => {
  it("validates Origin strictly", () => {
    const ok = new Request("http://app.localhost:8080/api/projects", {
      method: "POST",
      headers: { origin: "http://app.localhost:8080" },
    });
    const bad = new Request("http://app.localhost:8080/api/projects", {
      method: "POST",
      headers: { origin: "https://evil.example" },
    });
    const missing = new Request("http://app.localhost:8080/api/projects", {
      method: "POST",
    });
    expect(verifyRequestOrigin(ok)).toBe(true);
    expect(verifyRequestOrigin(bad)).toBe(false);
    expect(verifyRequestOrigin(missing)).toBe(false);
  });

  it("enforces double-submit CSRF token", () => {
    const ok = new Request("http://app.localhost:8080/api/projects", {
      method: "POST",
      headers: {
        cookie: `${CSRF_COOKIE_NAME}=tok123`,
        [CSRF_HEADER_NAME]: "tok123",
      },
    });
    const bad = new Request("http://app.localhost:8080/api/projects", {
      method: "POST",
      headers: {
        cookie: `${CSRF_COOKIE_NAME}=tok123`,
        [CSRF_HEADER_NAME]: "wrong",
      },
    });
    expect(verifyCsrfToken(ok)).toBe(true);
    expect(verifyCsrfToken(bad)).toBe(false);
  });

  it("enforces sliding-window rate limits", () => {
    resetRateLimitsForTest();
    expect(checkRateLimit("k1", 2, 10_000).ok).toBe(true);
    expect(checkRateLimit("k1", 2, 10_000).ok).toBe(true);
    expect(checkRateLimit("k1", 2, 10_000).ok).toBe(false);
  });
});
