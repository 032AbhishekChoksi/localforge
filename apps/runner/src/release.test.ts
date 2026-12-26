import { describe, expect, it } from "vitest";
import { appContainerName, appNetworkName, pickAppSubnet, releaseVolumeName } from "./release.js";

describe("release manager helpers", () => {
  it("picks an unused /24 subnet inside 10.201.0.0/16", () => {
    expect(pickAppSubnet([])).toBe("10.201.1.0/24");
    expect(pickAppSubnet(["10.201.1.0/24", "10.201.2.0/24"])).toBe("10.201.3.0/24");
    expect(pickAppSubnet(["10.200.1.0/24"])).toBe("10.201.1.0/24");
  });

  it("derives DNS-safe container, network, and volume names", () => {
    expect(appContainerName("task-app")).toBe("lf-app-task-app");
    expect(appNetworkName("task-app")).toBe("lf-app-net-task-app");
    expect(releaseVolumeName("rel-abc123")).toBe("lf-rel-rel-abc123");
  });
});
