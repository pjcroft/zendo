// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

// War Room (Tweak #36): the boot reconcile summary in the server log pairs
// provider-usage's server-side status with the record the renderer actually
// collected for it (providerUsageRecord=), so one log line distinguishes
// "the server never listed it running" from "listed, but never collected".
const reconcileReports: string[] = [];
vi.mock("./perf", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./perf")>();
  return {
    ...actual,
    recordPluginFrontendReconcile: (detail: string) => {
      reconcileReports.push(detail);
    },
  };
});

import { bootPluginFrontends } from "./plugin-frontend";
import { makeInstalledPlugin } from "@/test/fixtures/plugins";

describe("plugin-frontend boot reconcile report", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("includes providerUsageRecord alongside the server status", async () => {
    const bundle = {
      // A data: URL evaluates instantly and its default export is not a
      // plugin app, so the bundle deterministically ends as a failed
      // record (setup phase) without any network or module-map effects.
      jsUrl:
        "data:text/javascript,export default { notAPluginApp: true }",
      cssUrl: null,
      jsBytes: 100,
      hash: "pu1",
      sdkMajor: 0,
      sdkVersion: "0.1.0",
      compatible: true,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          plugins: [
            makeInstalledPlugin({
              id: "provider-usage",
              status: "running",
              app: { hasApp: true, bundle },
            }),
          ],
        }),
      ),
    );

    await bootPluginFrontends();

    expect(reconcileReports).toHaveLength(1);
    expect(reconcileReports[0]).toContain("fetch=ok");
    expect(reconcileReports[0]).toContain("providerUsage=running");
    expect(reconcileReports[0]).toContain("providerUsageRecord=failed");
  });
});
