// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { loadPluginApp } from "@cloudroom/plugin-sdk/testing/app";

const app = await loadPluginApp(() => import("./app"));

describe("secrets plugin app", () => {
  it("registers the secret-request pending-interaction renderer", () => {
    expect(app.pendingInteractions.map((slot) => slot.id)).toContain(
      "secret-request",
    );
  });
});
