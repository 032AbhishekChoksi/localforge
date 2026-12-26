import { describe, expect, it } from "vitest";
import { verifyBearerToken } from "./auth.js";

describe("verifyBearerToken", () => {
  it("accepts matching bearer token", () => {
    expect(verifyBearerToken("Bearer secret-token", "secret-token")).toBe(true);
  });

  it("rejects missing, malformed, or mismatched tokens", () => {
    expect(verifyBearerToken(undefined, "secret-token")).toBe(false);
    expect(verifyBearerToken("secret-token", "secret-token")).toBe(false);
    expect(verifyBearerToken("Bearer wrong", "secret-token")).toBe(false);
    expect(verifyBearerToken("Bearer secret-token", "")).toBe(false);
    expect(verifyBearerToken("Bearer short", "much-longer-secret")).toBe(false);
  });
});
