import { describe, expect, it, vi } from "vitest";
import { takePerfWsCountsForTest } from "./perf";
import { WebSocketManager } from "./ws";

// Build 56: the health entry used to carry one aggregate websocket total,
// which is why the investigation couldn't name a single emitter. Every
// message now lands in exactly one typed bucket.
describe("websocket counts by type (build 56)", () => {
  it("buckets every message once, so the types sum exactly to the total", () => {
    takePerfWsCountsForTest();
    const manager = new WebSocketManager();
    const send = (value: unknown) =>
      manager.handleIncomingMessage(JSON.stringify(value));

    for (let i = 0; i < 300; i += 1)
      send({ type: "changed", entity: "system", changes: ["plugins-changed"] });
    for (let i = 0; i < 40; i += 1)
      send({
        type: "changed",
        entity: "thread",
        id: "t1",
        changes: ["status-changed", "events-appended"],
      });
    for (let i = 0; i < 25; i += 1)
      send({
        type: "plugin-signal",
        pluginId: "computer-use",
        channel: "active-changed",
        payload: { active: [] },
      });
    send({ type: "pong" });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    send({ type: "changed", entity: "nope", changes: [] });
    error.mockRestore();

    const { total, byType } = takePerfWsCountsForTest();
    expect(total).toBe(366);
    expect(Object.values(byType).reduce((a, b) => a + b, 0)).toBe(total);
    expect(byType).toEqual({
      "changed:system:plugins-changed": 300,
      "changed:thread:events-appended,status-changed": 40,
      "plugin-signal:computer-use:active-changed": 25,
      invalid: 1,
    });
  });
});
