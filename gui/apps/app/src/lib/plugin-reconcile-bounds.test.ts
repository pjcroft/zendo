// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createPluginFrontendFollowUpScheduler,
  createPluginFrontendReconcileScheduler,
  pluginFrontendWorkLeftUndone,
} from "./plugin-frontend";

// Build 56 simulations with fake timers: the ceilings the scheduler
// enforces, not measurements from Paul's Mac.
describe("plugin reconcile bounds (build 56)", () => {
  afterEach(() => vi.useRealTimers());

  it("bounds fourteen minutes of triggers every 250 ms", async () => {
    vi.useFakeTimers();
    let runs = 0;
    const scheduler = createPluginFrontendReconcileScheduler({
      run: async () => {
        runs += 1;
        // A pass that takes two seconds, like a real list fetch plus work.
        await new Promise((resolve) => setTimeout(resolve, 2_000));
      },
    });
    for (let t = 0; t < 14 * 60_000; t += 250) {
      scheduler.schedule();
      await vi.advanceTimersByTimeAsync(250);
    }
    // 3,360 triggers. One start per five seconds is the ceiling, so at
    // most 169 passes — where the old immediate queued rerun kept the
    // reconcile running back to back for the whole fourteen minutes.
    expect(runs).toBeLessThanOrEqual(169);
    expect(runs).toBe(168);
    console.info("reconcile simulation", { triggers: 3_360, runs });
  });

  it("waits longer after a failed pass, and a queued rerun never jumps the interval", async () => {
    vi.useFakeTimers();
    const starts: number[] = [];
    let fail = true;
    const scheduler = createPluginFrontendReconcileScheduler({
      run: async () => {
        starts.push(Date.now());
        return !fail;
      },
    });
    scheduler.schedule();
    await vi.advanceTimersByTimeAsync(250);
    expect(starts).toHaveLength(1);
    for (let i = 0; i < 40; i += 1) {
      scheduler.schedule();
      await vi.advanceTimersByTimeAsync(250);
    }
    // Ten seconds of triggers after a failure: still one start.
    expect(starts).toHaveLength(1);
    fail = false;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(starts).toHaveLength(2);
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(20_000);
  });

  it("doesn't restart the follow-up ladder for a duplicate trigger", () => {
    vi.useFakeTimers();
    const timers: number[] = [];
    const scheduler = createPluginFrontendFollowUpScheduler({
      needsFollowUp: () => true,
      run: vi.fn(),
      delaysMs: [1_000, 2_000, 4_000],
      setTimeout: (callback, ms) => {
        timers.push(ms);
        return setTimeout(callback, ms);
      },
    });
    scheduler.reset();
    scheduler.afterReconcile();
    vi.advanceTimersByTime(1_000);
    // A broadcast loop: every trigger used to reset the ladder to 1s.
    for (let i = 0; i < 20; i += 1) scheduler.reset();
    scheduler.afterReconcile();
    expect(timers).toEqual([1_000, 2_000]);
    // A minute later a trigger is fresh news again.
    vi.advanceTimersByTime(61_000);
    scheduler.reset();
    scheduler.afterReconcile();
    expect(timers.at(-1)).toBe(1_000);
  });

  it("treats a permanently skipped plugin as settled, not undone", () => {
    const base = {
      tornDown: false,
      lastReconcileFailed: false,
      serverPluginsStarting: false,
      records: [{ status: "loaded" }],
    };
    expect(
      pluginFrontendWorkLeftUndone({
        ...base,
        lastFetch: {
          outcome: "ok",
          candidateCount: 1,
          providerUsageStatus: "running",
          skipped: [{ pluginId: "broken", hasApp: true, reason: "status=error" }],
        },
      }),
    ).toBe(false);
    expect(
      pluginFrontendWorkLeftUndone({
        ...base,
        lastFetch: {
          outcome: "ok",
          candidateCount: 1,
          providerUsageStatus: "running",
          skipped: [{ pluginId: "slow", hasApp: true, reason: "status=starting" }],
        },
      }),
    ).toBe(true);
  });
});
