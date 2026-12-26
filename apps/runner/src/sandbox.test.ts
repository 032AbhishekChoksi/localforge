import { describe, expect, it } from "vitest";
import { demuxDockerLogs, pickSandboxSubnet } from "./sandbox.js";

describe("demuxDockerLogs", () => {
  it("parses multiplexed stdout and stderr frames", () => {
    const msg1 = Buffer.from("line one\nline two\n", "utf8");
    const hdr1 = Buffer.alloc(8);
    hdr1[0] = 1;
    hdr1.writeUInt32BE(msg1.length, 4);

    const msg2 = Buffer.from("warn: test\n", "utf8");
    const hdr2 = Buffer.alloc(8);
    hdr2[0] = 2;
    hdr2.writeUInt32BE(msg2.length, 4);

    const lines = demuxDockerLogs(Buffer.concat([hdr1, msg1, hdr2, msg2]));
    expect(lines).toEqual(["line one", "line two", "warn: test"]);
  });

  it("falls back to raw text lines when unframed", () => {
    expect(demuxDockerLogs(Buffer.from("raw A\nraw B\n"))).toEqual(["raw A", "raw B"]);
  });
});

describe("pickSandboxSubnet", () => {
  it("picks the first unused /24 in 10.200.0.0/16", () => {
    expect(pickSandboxSubnet([])).toBe("10.200.1.0/24");
    expect(pickSandboxSubnet(["10.200.1.0/24", "10.200.2.0/24"])).toBe("10.200.3.0/24");
  });
});
