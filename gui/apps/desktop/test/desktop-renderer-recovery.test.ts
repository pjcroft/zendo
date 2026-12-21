import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRendererRecovery } from "../src/desktop-renderer-recovery.js";

function harness(overrides: { quitting?: boolean; dialog?: "reload" | "wait"; fallback?: string } = {}) {
  const wc: Record<string, (...args: never[]) => void> = {};
  const win: Record<string, (...args: never[]) => void> = {};
  const state = {
    destroyed: false,
    loading: false,
    quitting: overrides.quitting ?? false,
    url: "http://127.0.0.1:5173/threads/thr_1",
  };
  const loadURL = vi.fn((url: string) => {
    state.url = url;
  });
  const reload = vi.fn();
  const reloadIgnoringCache = vi.fn();
  const logs: string[] = [];
  const dialogSignals: AbortSignal[] = [];
  const recovery = createRendererRecovery(
    {
      id: 7,
      isDestroyed: () => state.destroyed,
      on: (name: string, listener: (...args: never[]) => void) => (win[name] = listener),
      webContents: {
        getURL: () => state.url,
        isLoading: () => state.loading,
        loadURL,
        on: (name: string, listener: (...args: never[]) => void) => (wc[name] = listener),
        reload,
        reloadIgnoringCache,
      },
    } as never,
    {
      beforeReload: () => {},
      fallbackUrl: () => overrides.fallback ?? null,
      isQuitting: () => state.quitting,
      log: (message) => logs.push(message),
      memorySummary: () => "rendererMB=2029",
      recoveryPageUrl: (reason, retryInMs) => retryInMs ? `data:text/html,waiting-${reason}-${retryInMs}` : `data:text/html,recovery-${reason}`,
      showUnresponsiveDialog: async (signal) => {
        dialogSignals.push(signal);
        return overrides.dialog ?? "wait";
      },
    },
  );
  const navigate = (url = state.url) => {
    state.url = url;
    (wc["did-navigate"] as (e: unknown, u: string) => void)({}, url);
  };
  const finishLoad = () => (wc["did-finish-load"] as () => void)();
  const die = (reason = "crashed") =>
    (wc["render-process-gone"] as (e: unknown, d: object) => void)({}, { reason, exitCode: 5 });
  return { state, loadURL, reload, reloadIgnoringCache, logs, dialogSignals, recovery, navigate, finishLoad, die, win };
}

describe("createRendererRecovery", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("reloads at once even when the renderer dies during loading, keeping the route", () => {
    const h = harness();
    h.navigate();
    h.state.loading = true; // never finished — the old guard refused exactly this
    h.die("oom");
    expect(h.loadURL).toHaveBeenCalledTimes(1);
    expect(h.loadURL.mock.calls[0]![0]).toContain("/threads/thr_1");
    expect(h.loadURL.mock.calls[0]![0]).toContain("zendo-recovered=1");
    expect(h.logs.join("\n")).toContain("reason=oom");
    expect(h.logs.join("\n")).toContain("loading=true");
    expect(h.logs.join("\n")).toContain("rendererMB=2029");
  });

  it("a second death inside a minute still gets a reload, on a 5s backoff, then 20s", () => {
    const h = harness();
    h.navigate();
    h.die();
    vi.advanceTimersByTime(10_000);
    h.die(); // inside the old 60s guard
    // The wait shows a page that says a reload is coming, not a white window.
    expect(h.loadURL.mock.calls.at(-1)![0]).toBe("data:text/html,waiting-crashed-5000");
    expect(h.recovery.recoveryUrl()).toBe("data:text/html,waiting-crashed-5000");
    vi.advanceTimersByTime(5_000);
    expect(h.loadURL.mock.calls.at(-1)![0]).toContain("/threads/thr_1");
    const calls = h.loadURL.mock.calls.length;
    h.die();
    expect(h.loadURL.mock.calls.at(-1)![0]).toBe("data:text/html,waiting-crashed-20000");
    vi.advanceTimersByTime(19_000);
    expect(h.loadURL).toHaveBeenCalledTimes(calls + 1);
    vi.advanceTimersByTime(1_000);
    expect(h.loadURL.mock.calls.at(-1)![0]).toContain("/threads/thr_1");
  });

  it("gives up to the recovery page after three failed reloads, and Try again resets", () => {
    const h = harness();
    h.navigate();
    h.die();
    h.die();
    vi.advanceTimersByTime(5_000);
    h.die();
    vi.advanceTimersByTime(20_000);
    h.die();
    expect(h.loadURL.mock.calls.at(-1)![0]).toBe("data:text/html,recovery-crashed");
    expect(h.recovery.recoveryUrl()).toBe("data:text/html,recovery-crashed");
    h.recovery.tryAgain();
    expect(h.loadURL.mock.calls.at(-1)![0]).toContain("/threads/thr_1");
    // The guard is fresh: the next crash reloads immediately again.
    const calls = h.loadURL.mock.calls.length;
    h.die();
    expect(h.loadURL.mock.calls.length).toBe(calls + 1);
  });

  it("five minutes alive clears the slate", () => {
    const h = harness();
    h.navigate();
    h.die();
    h.die();
    vi.advanceTimersByTime(5_000);
    h.finishLoad();
    vi.advanceTimersByTime(5 * 60_000);
    const calls = h.loadURL.mock.calls.length;
    h.die();
    expect(h.loadURL.mock.calls.length).toBe(calls + 1); // immediate, not 20s
  });

  it("Cmd+R resets the guard and leaves the recovery page for the route", () => {
    const h = harness();
    h.navigate();
    h.die("launch-failed");
    expect(h.recovery.recoveryUrl()).not.toBeNull();
    h.recovery.manualReload(false);
    expect(h.loadURL.mock.calls.at(-1)![0]).toContain("/threads/thr_1");
    h.recovery.manualReload(true);
    expect(h.reloadIgnoringCache).toHaveBeenCalled();
  });

  it("launch-failed and integrity-failure go straight to the recovery page", () => {
    for (const reason of ["launch-failed", "integrity-failure"]) {
      const h = harness();
      h.navigate();
      h.die(reason);
      expect(h.loadURL.mock.calls.at(-1)![0]).toBe(`data:text/html,recovery-${reason}`);
    }
  });

  it("a clean exit that isn't a quit gets one reload, then the page", () => {
    const h = harness();
    h.navigate();
    h.die("clean-exit");
    expect(h.loadURL.mock.calls.at(-1)![0]).toContain("/threads/thr_1");
    h.die("clean-exit");
    expect(h.loadURL.mock.calls.at(-1)![0]).toBe("data:text/html,recovery-clean-exit");
  });

  it("does nothing while quitting or after the window is destroyed", () => {
    const quitting = harness({ quitting: true });
    quitting.navigate();
    quitting.die();
    expect(quitting.loadURL).not.toHaveBeenCalled();
    expect(quitting.logs.length).toBeGreaterThan(0); // still logged

    const h = harness();
    h.navigate();
    h.die();
    h.die(); // 5s timer armed, waiting page shown
    const calls = h.loadURL.mock.calls.length;
    h.state.destroyed = true;
    vi.advanceTimersByTime(60_000);
    expect(h.loadURL).toHaveBeenCalledTimes(calls);
    h.die();
    expect(h.loadURL).toHaveBeenCalledTimes(calls);
  });

  it("data: pages never become the route, and no route falls back to reload()", () => {
    const h = harness();
    h.navigate("data:text/html,loading");
    h.die();
    expect(h.reload).toHaveBeenCalled();
    h.navigate("http://127.0.0.1:5173/threads/thr_2?zendo-recovered=1");
    h.die();
    vi.advanceTimersByTime(5_000);
    const url = h.loadURL.mock.calls.at(-1)![0] as string;
    expect(url).toContain("/threads/thr_2");
    expect(url.match(/zendo-recovered/g)).toHaveLength(1);
  });

  it("Try again escapes the recovery page even with no route yet", () => {
    const h = harness({ fallback: "http://127.0.0.1:5173/" });
    h.navigate("data:text/html,loading");
    h.die("launch-failed");
    expect(h.recovery.recoveryUrl()).not.toBeNull();
    h.recovery.tryAgain();
    expect(h.loadURL.mock.calls.at(-1)![0]).toBe("http://127.0.0.1:5173/");
    expect(h.reload).not.toHaveBeenCalled();
  });

  it("asks after 15s unresponsive, closes the dialog on recovery, reloads on request", async () => {
    const h = harness({ dialog: "reload" });
    h.navigate();
    (h.win["unresponsive"] as () => void)();
    vi.advanceTimersByTime(14_000);
    expect(h.dialogSignals).toHaveLength(0);
    (h.win["responsive"] as () => void)();
    vi.advanceTimersByTime(60_000);
    expect(h.dialogSignals).toHaveLength(0); // recovered before the dialog

    (h.win["unresponsive"] as () => void)();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(h.dialogSignals).toHaveLength(1);
    expect(h.loadURL.mock.calls.at(-1)![0]).toContain("/threads/thr_1");
  });

  it("Try again skips a backed-off wait", () => {
    const h = harness();
    h.navigate();
    h.die();
    h.die();
    expect(h.loadURL.mock.calls.at(-1)![0]).toBe("data:text/html,waiting-crashed-5000");
    h.recovery.tryAgain();
    expect(h.loadURL.mock.calls.at(-1)![0]).toContain("/threads/thr_1");
    const calls = h.loadURL.mock.calls.length;
    vi.advanceTimersByTime(60_000);
    expect(h.loadURL).toHaveBeenCalledTimes(calls); // the old timer doesn't fire a second reload
  });

  it("backs off when the recovery page's own renderer keeps dying", () => {
    const h = harness();
    h.navigate();
    h.die("launch-failed");
    expect(h.recovery.recoveryUrl()).not.toBeNull();
    const calls = h.loadURL.mock.calls.length;

    h.die();
    expect(h.loadURL).toHaveBeenCalledTimes(calls); // not an instant loop
    vi.advanceTimersByTime(1_000);
    expect(h.loadURL.mock.calls.at(-1)![0]).toBe("data:text/html,recovery-crashed");

    h.die();
    vi.advanceTimersByTime(1_000);
    expect(h.loadURL).toHaveBeenCalledTimes(calls + 1); // second death waits longer
    vi.advanceTimersByTime(1_000);
    expect(h.loadURL).toHaveBeenCalledTimes(calls + 2);
  });
});
