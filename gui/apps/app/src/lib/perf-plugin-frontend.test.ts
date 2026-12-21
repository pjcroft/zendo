// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

// War Room (Tweak #36): the perf channel must not lose the plugin-frontend
// instrumentation it now carries. A failed flush re-queues its entries
// plugin-frontend entries carry a bigger cap of their own, and flushes
// are chunked to the server's
// 100-entry batch limit.
vi.stubGlobal(
  "PerformanceObserver",
  class {
    static supportedEntryTypes: string[] = [];
    observe(): void {}
  },
);

import {
  installPerfMonitor,
  recordPluginFrontendWatchdog,
  recordThreadScrollJump,
} from "./perf";

interface SentBatch {
  entries: { metric: string; detail?: string }[];
}

describe("perf channel plugin-frontend delivery", () => {
  const sent: SentBatch[] = [];
  let fetchStatus = 204;

  function stubFetch() {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: unknown, init?: { body?: string }) => {
        sent.push(JSON.parse(init?.body ?? "{}") as SentBatch);
        return new Response(null, { status: fetchStatus });
      }),
    );
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("re-queues plugin-frontend entries when a flush fails", async () => {
    vi.useFakeTimers();
    stubFetch();
    installPerfMonitor();
    sent.length = 0;
    fetchStatus = 500;

    recordPluginFrontendWatchdog("boot afterMs=30000 inFlight=provider-usage");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.entries.map((entry) => entry.metric)).toEqual([
      "plugin_frontend_watchdog",
    ]);

    // The failed batch comes back at the front of the queue and is
    // delivered by the next flush once the endpoint recovers.
    fetchStatus = 204;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.entries.map((entry) => entry.metric)).toEqual([
      "plugin_frontend_watchdog",
    ]);
  });

  it("exempts plugin-frontend entries from the queue cap and chunks flushes at 100", async () => {
    vi.useFakeTimers();
    stubFetch();
    installPerfMonitor();
    sent.length = 0;
    fetchStatus = 204;

    // Fill the queue to the cap with ordinary metrics.
    for (let i = 0; i < 100; i++) {
      recordThreadScrollJump({ detail: `jump-${i}` });
    }
    // Over the cap: an ordinary entry is dropped, a plugin-frontend entry
    // is still queued.
    recordThreadScrollJump({ detail: "jump-dropped" });
    recordPluginFrontendWatchdog("boot afterMs=30000 inFlight=none");
    await vi.advanceTimersByTimeAsync(10_000);

    const all = sent.flatMap((batch) => batch.entries);
    expect(sent.length).toBeGreaterThanOrEqual(2);
    for (const batch of sent) {
      expect(batch.entries.length).toBeLessThanOrEqual(100);
    }
    expect(
      all.filter((entry) => entry.metric === "thread_scroll_jump"),
    ).toHaveLength(100);
    expect(
      all.filter((entry) => entry.metric === "plugin_frontend_watchdog"),
    ).toHaveLength(1);
  });

  it("caps plugin-frontend entries too, keeping the newest and the ordinary ones", async () => {
    vi.useFakeTimers();
    stubFetch();
    installPerfMonitor();
    sent.length = 0;
    fetchStatus = 204;

    // A down server and a reconciling plugin used to grow this without bound.
    for (let i = 0; i < 1_000; i++) recordPluginFrontendWatchdog(`line-${i}`);
    recordThreadScrollJump({ detail: "still-queued" });
    await vi.advanceTimersByTimeAsync(10_000);

    const all = sent.flatMap((batch) => batch.entries);
    const plugin = all.filter((entry) => entry.metric === "plugin_frontend_watchdog");
    expect(plugin).toHaveLength(300);
    expect(plugin[0]!.detail).toBe("line-700");
    expect(plugin.at(-1)!.detail).toBe("line-999");
    expect(all.some((entry) => entry.detail === "still-queued")).toBe(true);
  });

  it("stops a flush at the first failed chunk instead of trying them all", async () => {
    vi.useFakeTimers();
    stubFetch();
    installPerfMonitor();
    sent.length = 0;
    fetchStatus = 500;

    for (let i = 0; i < 300; i++) recordPluginFrontendWatchdog(`line-${i}`);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toHaveLength(1);

    // Everything's still queued for the flush that finds a live server.
    fetchStatus = 204;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent.slice(1).flatMap((batch) => batch.entries)).toHaveLength(300);
  });
});
