import { describe, expect, it } from "vitest";
import type { RoomDesktopInfo } from "@cloudroom/desktop-contract";
import { withoutUpstreamUpdate } from "./useDesktopUpdateInfo";

// Build 65 deleted the 15-minute poll of the upstream website. The scrub
// below is the second half of that promise: even a stale shell that still
// reports an upstream release can't make a banner, badge or About row
// claim one exists.
describe("withoutUpstreamUpdate", () => {
  it("erases every update claim while keeping the installed version", () => {
    const stale: RoomDesktopInfo = {
      lastCheckedAt: "2026-12-19T00:00:00Z",
      latestVersion: "v999",
      pendingVersion: "v999",
      platform: "macos",
      updateAvailable: true,
      updateDownloaded: true,
      version: "v65",
    };
    expect(withoutUpstreamUpdate(stale)).toMatchObject({
      latestVersion: null,
      pendingVersion: null,
      updateAvailable: false,
      updateDownloaded: false,
      version: "v65",
      platform: "macos",
    });
  });

  it("passes null through", () => {
    expect(withoutUpstreamUpdate(null)).toBeNull();
  });
});
