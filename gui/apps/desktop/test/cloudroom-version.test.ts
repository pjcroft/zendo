import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  cloudroomBundleVersion,
  parseZendoBuild,
  resolveZendoVersion,
  zendoBuildPath,
} from "../scripts/cloudroom-version.mjs";

describe("Zendo build number", () => {
  it("reads the committed build, the same on every machine", async () => {
    const fileText = await readFile(zendoBuildPath, "utf8");
    // The file arrived with build 58 — the corner of build 57 said "v4"
    // because the old script counted packaging runs on one Mac. This
    // expectation moves with each build's bump, on purpose: a tree whose
    // number nobody bumped should fail here, not in Paul's corner.
    expect(resolveZendoVersion({ fileText })).toBe("v59");
    expect(resolveZendoVersion({ fileText })).toBe("v59");
    expect(cloudroomBundleVersion("v59")).toBe("59.0.0");
  });

  it("lets packaging set the build deterministically", () => {
    expect(resolveZendoVersion({ explicit: "60", fileText: "59\n" })).toBe(
      "v60",
    );
    expect(resolveZendoVersion({ explicit: "v60" })).toBe("v60");
    expect(resolveZendoVersion({ explicit: "build 60" })).toBe("v60");
    // An empty environment variable is not a choice.
    expect(resolveZendoVersion({ explicit: "", fileText: "59\n" })).toBe("v59");
  });

  it("stops rather than stamping a guess", () => {
    for (const bad of ["", "0", "-1", "5.8", "latest", "v"]) {
      expect(() => parseZendoBuild(bad, "ZENDO_BUILD"), bad).toThrow(
        /Invalid Zendo build number/u,
      );
    }
  });
});
