/**
 * Build 56 (R06): a dead renderer gets the window back, however it died.
 *
 * The old guard (reloadWhenRendererGone) only reloaded a page that had
 * finished loading, wasn't loading, and hadn't been recovered in the last
 * minute — so the shape Paul actually hit three times in one evening, a
 * reload that died again during loading or inside that minute, left a
 * white window with no timer and no second chance. Closing and reopening
 * the app was the only way out, even though the main process, the server
 * and every agent were fine.
 *
 * This controller keeps per-window state instead: the last valid app
 * route, the recent exit times, the attempt count and one timer. A crash
 * reloads the route at once, even mid-load; repeats back off to 5 s and
 * 20 s; five minutes alive clears the slate; and a window that keeps
 * dying lands on a local recovery page that says what happened and
 * offers Try again, rather than sitting white. Every exit is logged with
 * its reason, because the old guard logged nothing and the investigation
 * had to guess.
 */

export const RECOVERY_RETRY_DELAYS_MS = [0, 5_000, 20_000] as const;
export const RECOVERY_WINDOW_MS = 10 * 60_000;
export const RECOVERY_ALIVE_RESET_MS = 5 * 60_000;
export const UNRESPONSIVE_DIALOG_MS = 15_000;
export const RECOVERED_PARAM = "zendo-recovered";

/** Reasons a reload can't fix. These go straight to the recovery page. */
const UNRELOADABLE_REASONS = new Set(["launch-failed", "integrity-failure"]);

export interface RendererExitDetails {
  exitCode?: number;
  reason: string;
}

export interface RecoverableWindow {
  id: number;
  isDestroyed(): boolean;
  on(event: "unresponsive" | "responsive" | "closed", listener: () => void): unknown;
  webContents: {
    getURL(): string;
    isLoading(): boolean;
    loadURL(url: string): Promise<unknown> | unknown;
    on(event: "did-finish-load", listener: () => void): unknown;
    on(event: "did-navigate" | "did-navigate-in-page", listener: (event: unknown, url: string) => void): unknown;
    on(event: "render-process-gone", listener: (event: unknown, details: RendererExitDetails) => void): unknown;
    reload(): void;
    reloadIgnoringCache(): void;
  };
}

export interface RendererRecoveryDeps {
  beforeReload: () => void;
  clearTimeoutFn?: (timer: ReturnType<typeof setTimeout>) => void;
  /** Where a window with no route yet should go (the app's current URL).
   *  Without it, Try again on the recovery page would reload that page. */
  fallbackUrl?: () => string | null;
  isQuitting: () => boolean;
  log: (message: string) => void;
  /** Recent renderer/GPU memory, for the exit log line. */
  memorySummary?: () => string;
  now?: () => number;
  /** Builds the local recovery page URL for this window. With a delay, the
   *  page says a reload is coming rather than that Zendo gave up. */
  recoveryPageUrl: (reason: string, retryInMs?: number) => string;
  setTimeoutFn?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  /** Native Keep waiting / Reload dialog. Aborting the signal closes it. */
  showUnresponsiveDialog?: (signal: AbortSignal) => Promise<"reload" | "wait">;
}

export interface RendererRecovery {
  /** Cmd+R / Cmd+Shift+R: the user is in charge, so the guard resets. */
  manualReload(force: boolean): void;
  /** The recovery page URL currently shown, or null. Main validates IPC against it. */
  recoveryUrl(): string | null;
  /** The recovery page's Try again. */
  tryAgain(): void;
}

/** Only real app pages count as a route worth returning to; loading,
 *  error and recovery views are data: URLs. */
export function validAppRoute(url: string): string | null {
  if (!url.startsWith("http://") && !url.startsWith("https://")) return null;
  try {
    const parsed = new URL(url);
    parsed.searchParams.delete(RECOVERED_PARAM);
    return parsed.toString();
  } catch {
    return null;
  }
}

export function withRecoveredFlag(route: string): string {
  const parsed = new URL(route);
  parsed.searchParams.set(RECOVERED_PARAM, "1");
  return parsed.toString();
}

export function createRendererRecovery(
  window: RecoverableWindow,
  deps: RendererRecoveryDeps,
): RendererRecovery {
  const now = deps.now ?? Date.now;
  const setTimer = deps.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimeoutFn ?? ((timer) => clearTimeout(timer));
  const { webContents } = window;

  let route: string | null = null;
  let exits: number[] = [];
  let attempts = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let aliveTimer: ReturnType<typeof setTimeout> | null = null;
  let shownRecoveryUrl: string | null = null;
  let unresponsiveTimer: ReturnType<typeof setTimeout> | null = null;
  let unresponsiveDialog: AbortController | null = null;
  let cleanExitReloadUsed = false;
  let recoveryPageDeaths = 0;

  const stopTimer = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  const stopAliveTimer = () => {
    if (aliveTimer !== null) clearTimer(aliveTimer);
    aliveTimer = null;
  };
  const resetGuard = () => {
    exits = [];
    attempts = 0;
    cleanExitReloadUsed = false;
    recoveryPageDeaths = 0;
    stopTimer();
  };
  const gone = () => deps.isQuitting() || window.isDestroyed();

  const reloadRoute = (announce: boolean) => {
    if (gone()) return;
    stopTimer();
    shownRecoveryUrl = null;
    deps.beforeReload();
    const target = route ?? deps.fallbackUrl?.() ?? null;
    if (target !== null) {
      const url = announce && validAppRoute(target) !== null ? withRecoveredFlag(target) : target;
      // A down server or a superseded navigation rejects; the next death
      // or the recovery page handles it, not an unhandled rejection.
      void Promise.resolve(webContents.loadURL(url)).catch((error: unknown) =>
        deps.log(`[desktop-recovery] window ${window.id} reload didn't load: ${error instanceof Error ? error.message : String(error)}`),
      );
    } else {
      webContents.reload();
    }
  };

  const loadRecoveryPage = (reason: string, retryInMs?: number) => {
    shownRecoveryUrl = deps.recoveryPageUrl(reason, retryInMs);
    deps.log(
      `[desktop-recovery] window ${window.id} gets the recovery page (reason=${reason} attempts=${attempts} exits=${exits.length}${retryInMs ? ` retryInMs=${retryInMs}` : ""})`,
    );
    deps.beforeReload();
    void Promise.resolve(webContents.loadURL(shownRecoveryUrl)).catch(() => {});
  };
  const showRecoveryPage = (reason: string) => {
    if (gone()) return;
    stopTimer();
    loadRecoveryPage(reason);
  };

  const rememberRoute = (url: string) => {
    const valid = validAppRoute(url);
    if (valid !== null) {
      route = valid;
      shownRecoveryUrl = null;
    }
  };

  webContents.on("did-navigate", (_event, url) => rememberRoute(url));
  webContents.on("did-navigate-in-page", (_event, url) => rememberRoute(url));
  webContents.on("did-finish-load", () => {
    rememberRoute(webContents.getURL());
    // Five minutes alive and the slate is clean: a crash after a healthy
    // stretch is a first crash again, not the fourth.
    stopAliveTimer();
    if (shownRecoveryUrl !== null) return;
    aliveTimer = setTimer(() => {
      aliveTimer = null;
      resetGuard();
    }, RECOVERY_ALIVE_RESET_MS);
  });

  webContents.on("render-process-gone", (_event, details) => {
    const loading = webContents.isLoading();
    deps.log(
      `[desktop-recovery] renderer gone window=${window.id} reason=${details.reason} ` +
        `exitCode=${details.exitCode ?? "?"} loading=${loading} route=${route ?? "none"} ` +
        `attempts=${attempts}${deps.memorySummary ? ` ${deps.memorySummary()}` : ""}`,
    );
    stopAliveTimer();
    if (gone()) return;
    if (shownRecoveryUrl !== null && timer === null) {
      // The recovery page's own renderer died — GPU trouble is the
      // realistic case. Showing it again at once would loop as fast as the
      // renderer can die, so each repeat waits longer. Cmd+R still resets
      // everything, because Paul is in charge.
      recoveryPageDeaths += 1;
      shownRecoveryUrl = null;
      const delay = Math.min(20_000, 1_000 * 2 ** (recoveryPageDeaths - 1));
      deps.log(`[desktop-recovery] window ${window.id} recovery page died (${recoveryPageDeaths}); showing it again in ${delay}ms`);
      timer = setTimer(() => {
        timer = null;
        showRecoveryPage(details.reason);
      }, delay);
      return;
    }
    if (UNRELOADABLE_REASONS.has(details.reason)) {
      showRecoveryPage(details.reason);
      return;
    }
    if (details.reason === "clean-exit") {
      // The app isn't quitting, so a clean exit still leaves a blank
      // window. One reload; a second one means something keeps ending
      // the renderer, and the recovery page says so.
      if (cleanExitReloadUsed) {
        showRecoveryPage(details.reason);
        return;
      }
      cleanExitReloadUsed = true;
      attempts += 1;
      reloadRoute(true);
      return;
    }
    const at = now();
    // Deaths spread past ten minutes aren't one episode, even if no load
    // ever finished to arm the alive timer.
    if (exits.length > 0 && exits.every((exit) => at - exit >= RECOVERY_WINDOW_MS)) attempts = 0;
    exits = [...exits.filter((exit) => at - exit < RECOVERY_WINDOW_MS), at];
    if (attempts >= RECOVERY_RETRY_DELAYS_MS.length) {
      showRecoveryPage(details.reason);
      return;
    }
    const delay = RECOVERY_RETRY_DELAYS_MS[attempts] ?? 0;
    attempts += 1;
    if (delay === 0) {
      reloadRoute(true);
      return;
    }
    stopTimer();
    deps.log(
      `[desktop-recovery] window ${window.id} reloads in ${delay}ms (attempt ${attempts} of ${RECOVERY_RETRY_DELAYS_MS.length})`,
    );
    // The wait itself used to be a plain white window, with nothing saying
    // a reload was coming — the exact thing this build set out to kill.
    // Try again on the page skips the rest of the wait.
    loadRecoveryPage(details.reason, delay);
    timer = setTimer(() => {
      timer = null;
      reloadRoute(true);
    }, delay);
  });

  window.on("unresponsive", () => {
    deps.log(`[desktop-recovery] window ${window.id} unresponsive`);
    if (unresponsiveTimer !== null || unresponsiveDialog !== null || !deps.showUnresponsiveDialog) return;
    unresponsiveTimer = setTimer(() => {
      unresponsiveTimer = null;
      if (gone() || !deps.showUnresponsiveDialog) return;
      const controller = new AbortController();
      unresponsiveDialog = controller;
      deps.log(`[desktop-recovery] window ${window.id} still unresponsive after ${UNRESPONSIVE_DIALOG_MS}ms; asking`);
      void deps
        .showUnresponsiveDialog(controller.signal)
        .then((choice) => {
          if (choice === "reload" && !controller.signal.aborted) {
            deps.log(`[desktop-recovery] window ${window.id} reloaded by the user after hanging`);
            resetGuard();
            reloadRoute(true);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (unresponsiveDialog === controller) unresponsiveDialog = null;
        });
    }, UNRESPONSIVE_DIALOG_MS);
  });
  window.on("responsive", () => {
    if (unresponsiveTimer !== null) clearTimer(unresponsiveTimer);
    unresponsiveTimer = null;
    // It came back on its own; the dialog shouldn't outlive the hang.
    unresponsiveDialog?.abort();
    unresponsiveDialog = null;
  });
  window.on("closed", () => {
    stopTimer();
    stopAliveTimer();
    if (unresponsiveTimer !== null) clearTimer(unresponsiveTimer);
    unresponsiveDialog?.abort();
  });

  return {
    manualReload(force) {
      resetGuard();
      if (shownRecoveryUrl !== null) {
        reloadRoute(false);
        return;
      }
      shownRecoveryUrl = null;
      deps.beforeReload();
      if (force) webContents.reloadIgnoringCache();
      else webContents.reload();
    },
    recoveryUrl: () => shownRecoveryUrl,
    tryAgain() {
      resetGuard();
      reloadRoute(false);
    },
  };
}
