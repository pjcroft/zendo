import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DISCRETE_PLUGIN_SIGNAL_QUEUE_MAX,
  DISCRETE_PLUGIN_SIGNALS_PER_WINDOW,
  NotificationHub,
} from "../../src/ws/hub.js";
import { createMockHubSocket } from "../helpers/mock-hub-socket.js";

// Build 56: the numbers behind the coalescing claim. These are simulations
// with fake timers, not measurements from Paul's Mac — they prove the
// ceiling the hub enforces whatever an emitter does.
describe("NotificationHub broadcast coalescing (build 56)", () => {
  afterEach(() => vi.useRealTimers());

  it("turns 10,000 plugins-changed broadcasts spread over one second into at most 5 socket messages", async () => {
    vi.useFakeTimers();
    const hub = new NotificationHub();
    const socket = createMockHubSocket();
    hub.subscribe(socket, { kind: "system" });

    // 10,000 over 1s: 10 every millisecond.
    for (let ms = 0; ms < 1_000; ms += 1) {
      for (let i = 0; i < 10; i += 1) hub.notifySystem(["plugins-changed"]);
      await vi.advanceTimersByTimeAsync(1);
    }
    // Let the final trailing window close.
    await vi.advanceTimersByTimeAsync(1_000);

    // The leading message, one trailing message per 400 ms window, and
    // the final held one: 4, comfortably inside the ceiling of 5.
    expect(socket.messages.length).toBe(4);
    const counts = hub.takeBroadcastCounts();
    expect(counts["changed:system:plugins-changed"]?.received).toBe(10_000);
    expect(counts["changed:system:plugins-changed"]?.sent).toBe(
      socket.messages.length,
    );
  });

  it("sends the first change at once and merges the rest of the window, newest metadata winning", async () => {
    vi.useFakeTimers();
    const hub = new NotificationHub();
    const socket = createMockHubSocket();
    hub.subscribe(socket, { kind: "system" });

    hub.notifySystem(["plugins-changed"]);
    expect(socket.messages).toHaveLength(1);
    hub.notifySystem(["config-changed"]);
    hub.notifySystem(["plugins-changed", "ui-preferences-changed"]);
    expect(socket.messages).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(400);
    expect(socket.messages).toHaveLength(2);
    expect(JSON.parse(socket.messages[1]!).changes.sort()).toEqual([
      "config-changed",
      "plugins-changed",
      "ui-preferences-changed",
    ]);
  });

  it("keeps server-side listeners immediate while the socket write waits", async () => {
    vi.useFakeTimers();
    const hub = new NotificationHub();
    const socket = createMockHubSocket();
    hub.subscribe(socket, { kind: "system" });
    const heard: string[][] = [];
    hub.onChangedMessage((message) => heard.push([...message.changes]));

    hub.notifySystem(["plugins-changed"]);
    hub.notifySystem(["config-changed"]);
    hub.notifySystem(["config-changed"]);

    expect(heard).toHaveLength(3);
    expect(socket.messages).toHaveLength(1);
  });

  it("coalesces per-thread status patches but flushes a held status before fresher news", async () => {
    vi.useFakeTimers();
    const hub = new NotificationHub();
    const socket = createMockHubSocket();
    hub.subscribe(socket, { kind: "thread-detail", threadId: "t1" });

    for (let i = 0; i < 500; i += 1) hub.notifyThread("t1", ["status-changed"]);
    expect(socket.messages).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(400);
    expect(socket.messages).toHaveLength(2);

    // A held status must not land after a title change that came later.
    hub.notifyThread("t1", ["status-changed"]);
    hub.notifyThread("t1", ["title-changed"]);
    const kinds = socket.messages.map((m) => JSON.parse(m).changes.join(","));
    expect(kinds.at(-2)).toBe("status-changed");
    expect(kinds.at(-1)).toBe("title-changed");
  });

  it("keeps only the latest plugin signal per channel inside a window", async () => {
    vi.useFakeTimers();
    const hub = new NotificationHub();
    const socket = createMockHubSocket();
    hub.registerClient(socket);

    expect(hub.notifyPluginSignal("computer-use", "active-changed", { n: 0 })).toBe(1);
    for (let i = 1; i <= 1_000; i += 1) {
      hub.notifyPluginSignal("computer-use", "active-changed", { n: i });
    }
    await vi.advanceTimersByTimeAsync(400);
    expect(socket.messages).toHaveLength(2);
    expect(JSON.parse(socket.messages[1]!).payload).toEqual({ n: 1_000 });
  });

  it("does not let one loud host hold back another", async () => {
    vi.useFakeTimers();
    const hub = new NotificationHub();
    const socket = createMockHubSocket();
    hub.subscribe(socket, { kind: "host-list" });
    hub.notifyHost("h1", ["host-connected"]);
    hub.notifyHost("h1", ["host-connected"]);
    hub.notifyHost("h2", ["host-connected"]);
    expect(socket.messages).toHaveLength(2);
  });

  it("never coalesces notifications: three in one window all arrive, in order", async () => {
    vi.useFakeTimers();
    const hub = new NotificationHub();
    const socket = createMockHubSocket();
    hub.registerClient(socket);

    // The audit's exact shape. The middle one is a loop's "needs you",
    // which the plugin records as alerted the moment it publishes, so a
    // hub that overwrites it loses it for good.
    for (const id of ["a", "needs-you", "c"]) {
      expect(hub.notifyPluginSignal("push-notifications", "notification", { id })).toBe(1);
    }
    expect(socket.messages.map((m) => JSON.parse(m).payload.id)).toEqual(["a", "needs-you", "c"]);
  });

  it("keeps discrete signals a consumer filters on, collapsing only exact repeats", async () => {
    vi.useFakeTimers();
    const hub = new NotificationHub();
    const socket = createMockHubSocket();
    hub.registerClient(socket);

    hub.notifyPluginSignal("automations", "automations", { projectId: "p1", kind: "automations-changed" });
    hub.notifyPluginSignal("automations", "automations", { projectId: "p2", kind: "automations-changed" });
    hub.notifyPluginSignal("automations", "automations", { projectId: "p1", kind: "automation-runs-changed" });
    // Same refetch asked for again inside the window: that's the flood the
    // coalescer was for, and it still collapses.
    for (let i = 0; i < 500; i += 1) {
      hub.notifyPluginSignal("automations", "automations", { projectId: "p1", kind: "automations-changed" });
    }
    hub.notifyPluginSignal("director", "moved", { threadId: "t1" });
    hub.notifyPluginSignal("director", "moved", { threadId: "t2" });
    hub.notifyPluginSignal("connect", "session-connected", { label: "Phone", kind: "phone", at: 1 });
    hub.notifyPluginSignal("connect", "session-connected", { label: "Studio", kind: "mac", at: 2 });

    const payloads = socket.messages.map((m) => JSON.parse(m).payload);
    expect(payloads).toEqual([
      { projectId: "p1", kind: "automations-changed" },
      { projectId: "p2", kind: "automations-changed" },
      { projectId: "p1", kind: "automation-runs-changed" },
      { threadId: "t1" },
      { threadId: "t2" },
      { label: "Phone", kind: "phone", at: 1 },
      { label: "Studio", kind: "mac", at: 2 },
    ]);
    // A later window hears the same project again; suppression isn't sticky.
    await vi.advanceTimersByTimeAsync(400);
    hub.notifyPluginSignal("automations", "automations", { projectId: "p1", kind: "automations-changed" });
    expect(socket.messages).toHaveLength(8);
  });

  it("queues a discrete flood at a bounded rate and counts what a full queue drops", async () => {
    vi.useFakeTimers();
    const hub = new NotificationHub();
    const socket = createMockHubSocket();
    hub.registerClient(socket);

    const total = DISCRETE_PLUGIN_SIGNALS_PER_WINDOW + DISCRETE_PLUGIN_SIGNAL_QUEUE_MAX + 100;
    for (let i = 0; i < total; i += 1) {
      hub.notifyPluginSignal("some-plugin", "events", { i });
    }
    // One window's budget went at once, the queue holds its cap, and the
    // 100 past it are counted rather than silently overwritten.
    expect(socket.messages).toHaveLength(DISCRETE_PLUGIN_SIGNALS_PER_WINDOW);
    await vi.advanceTimersByTimeAsync(400);
    expect(socket.messages).toHaveLength(DISCRETE_PLUGIN_SIGNALS_PER_WINDOW * 2);
    // Order holds, and the survivors are the newest: the oldest queued
    // signals are the ones a full queue gave up.
    const seen = socket.messages.map((m) => JSON.parse(m).payload.i);
    expect(seen.slice(0, DISCRETE_PLUGIN_SIGNALS_PER_WINDOW)).toEqual(
      Array.from({ length: DISCRETE_PLUGIN_SIGNALS_PER_WINDOW }, (_, i) => i),
    );
    expect(seen[DISCRETE_PLUGIN_SIGNALS_PER_WINDOW]).toBe(DISCRETE_PLUGIN_SIGNALS_PER_WINDOW + 100);

    await vi.advanceTimersByTimeAsync(400 * 30);
    expect(socket.messages).toHaveLength(DISCRETE_PLUGIN_SIGNALS_PER_WINDOW + DISCRETE_PLUGIN_SIGNAL_QUEUE_MAX);
    const counts = hub.takeBroadcastCounts()["plugin-signal:some-plugin:events"];
    expect(counts).toEqual({
      received: total,
      sent: DISCRETE_PLUGIN_SIGNALS_PER_WINDOW + DISCRETE_PLUGIN_SIGNAL_QUEUE_MAX,
      dropped: 100,
    });
  });

  it("still coalesces state channels that aren't computer-use", async () => {
    vi.useFakeTimers();
    const hub = new NotificationHub();
    const socket = createMockHubSocket();
    hub.registerClient(socket);
    for (let i = 0; i < 200; i += 1) hub.notifyPluginSignal("director", "changed", { at: i });
    await vi.advanceTimersByTimeAsync(400);
    expect(socket.messages).toHaveLength(2);
    expect(JSON.parse(socket.messages[1]!).payload).toEqual({ at: 199 });
  });
});
