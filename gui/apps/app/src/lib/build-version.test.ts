import { describe, expect, it } from "vitest";
import { formatBuildVersion } from "./build-version";

describe("formatBuildVersion", () => {
  it("says the build Paul is running, not a version code", () => {
    expect(formatBuildVersion("v58")).toBe("build 58");
    expect(formatBuildVersion("58.0.0")).toBe("build 58");
  });

  it("leaves anything that isn't a Zendo build alone", () => {
    for (const version of ["dev", "0.0.0", "0.0.0-dev", "1.2.3", "v1.2"]) {
      expect(formatBuildVersion(version), version).toBe(version);
    }
  });
});
