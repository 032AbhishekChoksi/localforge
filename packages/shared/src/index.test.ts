import { describe, expect, it } from "vitest";
import { dnsLabelSchema, runEventSchema, serviceHealthSchema } from "./index.js";

describe("dnsLabelSchema", () => {
  it("accepts valid lowercase DNS-safe labels", () => {
    expect(dnsLabelSchema.parse("my-app-1")).toBe("my-app-1");
    expect(dnsLabelSchema.parse("abc")).toBe("abc");
  });

  it("rejects uppercase, traversal, leading hyphens, and short labels", () => {
    expect(dnsLabelSchema.safeParse("MyApp").success).toBe(false);
    expect(dnsLabelSchema.safeParse("../evil").success).toBe(false);
    expect(dnsLabelSchema.safeParse("-leading").success).toBe(false);
    expect(dnsLabelSchema.safeParse("trailing-").success).toBe(false);
    expect(dnsLabelSchema.safeParse("ab").success).toBe(false);
  });
});

describe("serviceHealthSchema", () => {
  it("validates well-formed health responses", () => {
    const parsed = serviceHealthSchema.parse({
      service: "web",
      status: "ok",
      timestamp: new Date().toISOString(),
      details: { database: "ok" },
    });
    expect(parsed.status).toBe("ok");
  });
});

describe("runEventSchema", () => {
  it("validates streaming event contract", () => {
    const parsed = runEventSchema.parse({
      id: "evt_1",
      runId: "run_1",
      seq: 0,
      type: "run.status",
      payload: { status: "queued" },
      createdAt: new Date().toISOString(),
    });
    expect(parsed.type).toBe("run.status");
  });
});
