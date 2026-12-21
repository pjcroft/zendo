// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query";
import { RoomHttpError } from "@cloudroom/sdk/browser";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createPluginFrontendFollowUpScheduler,
  createPluginFrontendReconcileState,
  fetchFrontendCandidates,
  getLastPluginFrontendFetchDetail,
  pluginFrontendWorkLeftUndone,
  raceBootAgainstWatchdog,
  reconcilePluginFrontends,
  type PluginFrontendCandidate,
  type PluginFrontendFetchResult,
  type PluginFrontendReconcileDeps,
} from "./plugin-frontend";
import { definePluginApp } from "./plugin-app-definition";
import { makeInstalledPlugin } from "@/test/fixtures/plugins";

// War Room: a plugin frontend missed by the launch reconcile (plugin still
// "starting" on the server, bundle load failed, candidate fetch threw) must be
// retried on a timer, not only on the next `plugins-changed` broadcast.
describe("createPluginFrontendFollowUpScheduler", () => {
  function harness(needs: () => boolean, delaysMs = [10, 20, 40]) {
    const timers: { ms: number; fire: () => void }[] = [];
    const run = vi.fn();
    const scheduler = createPluginFrontendFollowUpScheduler({
      needsFollowUp: needs,
      run,
      delaysMs,
      setTimeout: (callback, ms) => {
        timers.push({ ms, fire: callback });
        return timers.length;
      },
    });
    return { scheduler, timers, run };
  }

  it("schedules nothing when the last reconcile left no work", () => {
    const { scheduler, timers, run } = harness(() => false);
    scheduler.afterReconcile();
    expect(timers).toHaveLength(0);
    expect(run).not.toHaveBeenCalled();
  });

  it("retries with backoff while work remains, then stops at the cap", () => {
    const { scheduler, timers, run } = harness(() => true);
    scheduler.afterReconcile();
    expect(timers.map((t) => t.ms)).toEqual([10]);
    scheduler.afterReconcile(); // already pending: no duplicate timer
    expect(timers).toHaveLength(1);
    timers[0]!.fire();
    expect(run).toHaveBeenCalledTimes(1);
    scheduler.afterReconcile();
    timers[1]!.fire();
    scheduler.afterReconcile();
    timers[2]!.fire();
    scheduler.afterReconcile(); // delays exhausted
    expect(timers.map((t) => t.ms)).toEqual([10, 20, 40]);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("resets the backoff once a reconcile completes with nothing left", () => {
    let needs = true;
    const { scheduler, timers } = harness(() => needs);
    scheduler.afterReconcile();
    timers[0]!.fire();
    scheduler.afterReconcile();
    timers[1]!.fire();
    needs = false;
    scheduler.afterReconcile();
    needs = true;
    scheduler.afterReconcile();
    expect(timers.map((t) => t.ms)).toEqual([10, 20, 10]);
  });

  // War Room (Tweak #35): when the ladder runs out with work still undone,
  // onExhausted fires exactly once per ladder run (the module uses it to
  // restore the pre-#34 teardown when the list fetch keeps failing auth).
  it("notifies exhaustion once when the delays run out with work undone", () => {
    const timers: { ms: number; fire: () => void }[] = [];
    const onExhausted = vi.fn();
    let needs = true;
    const scheduler = createPluginFrontendFollowUpScheduler({
      needsFollowUp: () => needs,
      run: vi.fn(),
      onExhausted,
      delaysMs: [10],
      setTimeout: (callback, ms) => {
        timers.push({ ms, fire: callback });
        return timers.length;
      },
    });
    scheduler.afterReconcile();
    timers[0]!.fire();
    scheduler.afterReconcile(); // delays exhausted
    expect(onExhausted).toHaveBeenCalledTimes(1);
    scheduler.afterReconcile(); // still exhausted: no repeat notification
    expect(onExhausted).toHaveBeenCalledTimes(1);
    needs = false;
    scheduler.afterReconcile(); // ladder resets
    needs = true;
    scheduler.afterReconcile();
    timers[1]!.fire();
    scheduler.afterReconcile(); // exhausted again: notified again
    expect(onExhausted).toHaveBeenCalledTimes(2);
  });

  // War Room (Tweak #36): an external trigger (plugins-changed, page
  // restore) re-arms the ladder via reset(), so one permanently-skipped
  // plugin cannot leave it exhausted for the whole session.
  it("reset() re-arms the ladder after exhaustion", () => {
    const timers: { ms: number; fire: () => void }[] = [];
    const onExhausted = vi.fn();
    const scheduler = createPluginFrontendFollowUpScheduler({
      needsFollowUp: () => true,
      run: vi.fn(),
      onExhausted,
      delaysMs: [10],
      setTimeout: (callback, ms) => {
        timers.push({ ms, fire: callback });
        return timers.length;
      },
    });
    scheduler.afterReconcile();
    timers[0]!.fire();
    scheduler.afterReconcile(); // exhausted
    expect(onExhausted).toHaveBeenCalledTimes(1);
    scheduler.afterReconcile(); // still exhausted: nothing new
    expect(timers).toHaveLength(1);
    scheduler.reset();
    scheduler.afterReconcile(); // fresh ladder: first delay again
    expect(timers.map((t) => t.ms)).toEqual([10, 10]);
    timers[1]!.fire();
    scheduler.afterReconcile(); // exhausted again: notified again
    expect(onExhausted).toHaveBeenCalledTimes(2);
  });
});

// War Room (Tweak #35): a boot promise that never settles (wedged bundle
// import) must not block live reconciles forever — the watchdog race lets
// the caller proceed and mark the boot failed.
describe("raceBootAgainstWatchdog", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves 'settled' when the boot finishes in time", async () => {
    vi.useFakeTimers();
    const outcome = raceBootAgainstWatchdog(Promise.resolve(), 30_000);
    await expect(outcome).resolves.toBe("settled");
  });

  it("resolves 'timed-out' when the boot never settles", async () => {
    vi.useFakeTimers();
    const outcome = raceBootAgainstWatchdog(
      new Promise<void>(() => {}),
      30_000,
    );
    let resolved: string | null = null;
    void outcome.then((value) => {
      resolved = value;
    });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(resolved).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(resolved).toBe("timed-out");
  });
});

// War Room (Tweak #34): the boot plugin-list fetch 401'd before caller proof
// was established, and fetchFrontendCandidates swallowed it into an empty
// candidate list — the reconcile "succeeded", no follow-up armed, and the
// Provider Usage footer button never appeared. The fetch outcome must be a
// failure the retry ladder can see.
describe("fetchFrontendCandidates failure visibility", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function queryClient(): QueryClient {
    return new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
  }

  // War Room (Tweak #35): 401 and 403 split. A 401 is the transient
  // caller-proof race, so it rejects and the ladder retries; a 403 used
  // to return [] so the reconcile tore down every active frontend.
  // War Room (Item 0): that teardown is gone — a failed fetch never
  // unmounts what is on screen, so a 403 now rejects like a 401 and the
  // ladder retries it the same way.
  it("rejects with the RoomHttpError on 401 instead of returning []", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              code: "caller_proof_required",
              message: "Unauthorized",
            }),
            { status: 401, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    await expect(fetchFrontendCandidates(queryClient())).rejects.toMatchObject(
      { name: "RoomHttpError", status: 401 },
    );
    expect(getLastPluginFrontendFetchDetail()).toEqual({
      outcome: "401",
      // War Room (Tweak #48): the detail now carries the error message.
      message: "HTTP 401: Unauthorized",
      candidateCount: 0,
      providerUsageStatus: "absent",
      skipped: [],
    });
  });

  it("rejects with the RoomHttpError on 403 instead of returning [] (Item 0)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ code: "forbidden", message: "Forbidden" }),
            { status: 403, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    await expect(fetchFrontendCandidates(queryClient())).rejects.toMatchObject(
      { name: "RoomHttpError", status: 403 },
    );
    expect(getLastPluginFrontendFetchDetail()).toEqual({
      outcome: "403",
      // War Room (Tweak #48): the detail now carries the error message.
      message: "HTTP 403: Forbidden",
      candidateCount: 0,
      providerUsageStatus: "absent",
      skipped: [],
    });
  });

  it("records the fetch detail on success, including provider-usage's status", async () => {
    const bundle = {
      jsUrl: "/plugins/provider-usage.js",
      cssUrl: null,
      jsBytes: 100,
      hash: "pu",
      sdkMajor: 0,
      sdkVersion: "0.1.0",
      compatible: true,
    };
    const plugins = [
      makeInstalledPlugin({
        id: "provider-usage",
        status: "running",
        app: { hasApp: true, bundle },
      }),
      makeInstalledPlugin({
        id: "other",
        status: "running",
        app: {
          hasApp: true,
          bundle: { ...bundle, jsUrl: "/plugins/other.js", hash: "ot" },
        },
      }),
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ plugins })),
    );
    const fetched = await fetchFrontendCandidates(queryClient());
    expect(fetched.candidates.map((candidate) => candidate.pluginId)).toEqual([
      "provider-usage",
      "other",
    ]);
    // War Room (F2): both are listed, neither is transient.
    expect(fetched.listedPluginIds).toEqual(
      new Set(["provider-usage", "other"]),
    );
    expect(fetched.transientPluginIds).toEqual(new Set());
    expect(getLastPluginFrontendFetchDetail()).toEqual({
      outcome: "ok",
      candidateCount: 2,
      providerUsageStatus: "running",
      skipped: [],
    });
  });

  // War Room (Tweak #35): the fetch detail records why enabled plugins were
  // skipped by the candidate filter, and the undone check treats an enabled
  // plugin that HAS an app (non-loadable status, or bundle not built) as
  // work left undone — while a plugin with no app at all is legitimately
  // frontend-less.
  it("records candidate-filter skips and arms the follow-up for app plugins", async () => {
    const bundle = {
      jsUrl: "/plugins/ready.js",
      cssUrl: null,
      jsBytes: 100,
      hash: "r1",
      sdkMajor: 0,
      sdkVersion: "0.1.0",
      compatible: true,
    };
    const plugins = [
      makeInstalledPlugin({
        id: "ready",
        status: "running",
        app: { hasApp: true, bundle },
      }),
      makeInstalledPlugin({
        id: "still-starting",
        status: "starting",
        app: { hasApp: true, bundle },
      }),
      makeInstalledPlugin({
        id: "unbuilt",
        status: "running",
        app: { hasApp: true, bundle: null },
      }),
      makeInstalledPlugin({
        id: "server-only",
        status: "running",
        app: { hasApp: false, bundle: null },
      }),
      makeInstalledPlugin({
        id: "disabled-starting",
        status: "starting",
        enabled: false,
        app: { hasApp: true, bundle },
      }),
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ plugins })),
    );
    const fetched = await fetchFrontendCandidates(queryClient());
    expect(fetched.candidates.map((candidate) => candidate.pluginId)).toEqual([
      "ready",
    ]);
    // War Room (F2): the starting and bundle-null plugins are listed but
    // transient (a mounted frontend for either must survive the pass);
    // the no-app plugin is listed but not transient, and the disabled
    // one is not listed at all.
    expect(fetched.transientPluginIds).toEqual(
      new Set(["still-starting", "unbuilt"]),
    );
    expect(fetched.listedPluginIds).toEqual(
      new Set(["ready", "still-starting", "unbuilt", "server-only"]),
    );
    const detail = getLastPluginFrontendFetchDetail();
    expect(detail?.skipped).toEqual([
      { pluginId: "still-starting", hasApp: true, reason: "status=starting" },
      { pluginId: "unbuilt", hasApp: true, reason: "bundle-null" },
      { pluginId: "server-only", hasApp: false, reason: "no-app" },
    ]);
    // "ready" was collected, yet the two app plugins left behind still arm
    // the follow-up ladder.
    expect(
      pluginFrontendWorkLeftUndone({
        tornDown: false,
        lastReconcileFailed: false,
        serverPluginsStarting: false,
        records: [{ status: "loaded" }],
        lastFetch: detail,
      }),
    ).toBe(true);
    // A no-app skip alone does not arm it.
    expect(
      pluginFrontendWorkLeftUndone({
        tornDown: false,
        lastReconcileFailed: false,
        serverPluginsStarting: false,
        records: [{ status: "loaded" }],
        lastFetch: {
          outcome: "ok",
          candidateCount: 1,
          providerUsageStatus: "absent",
          skipped: [{ pluginId: "server-only", hasApp: false, reason: "no-app" }],
        },
      }),
    ).toBe(false);
  });

  it("propagates a candidate-fetch rejection out of reconcilePluginFrontends", async () => {
    const state = createPluginFrontendReconcileState();
    const deps: PluginFrontendReconcileDeps = {
      fetchCandidates: () =>
        Promise.reject(
          new RoomHttpError({
            body: null,
            code: "caller_proof_required",
            message: "Unauthorized",
            status: 401,
          }),
        ),
      importModule: async () => ({}),
      applyCss: () => {},
      retainCss: () => () => {},
      resetCrashedSlots: () => {},
      setRegistrations: () => {},
      removeRegistrations: () => {},
      beginSlotBatch: () => () => {},
      warn: () => {},
      routePluginId: () => null,
    };
    await expect(reconcilePluginFrontends(state, deps)).rejects.toMatchObject({
      name: "RoomHttpError",
      status: 401,
    });
    // The boot/live callers turn this rejection into lastReconcileFailed,
    // which the undone check treats as work left for the follow-up ladder.
    expect(
      pluginFrontendWorkLeftUndone({
        tornDown: false,
        lastReconcileFailed: true,
        serverPluginsStarting: false,
        records: state.records.values(),
        lastFetch: getLastPluginFrontendFetchDetail(),
      }),
    ).toBe(true);
  });
});

describe("pluginFrontendWorkLeftUndone", () => {
  const base = {
    tornDown: false,
    lastReconcileFailed: false,
    serverPluginsStarting: false,
  };

  it("arms when a successful fetch returned zero candidates", () => {
    expect(
      pluginFrontendWorkLeftUndone({
        ...base,
        records: [],
        lastFetch: {
          outcome: "ok",
          candidateCount: 0,
          providerUsageStatus: "absent",
        },
      }),
    ).toBe(true);
  });

  it("arms when candidates existed but none were collected", () => {
    expect(
      pluginFrontendWorkLeftUndone({
        ...base,
        records: [],
        lastFetch: {
          outcome: "ok",
          candidateCount: 2,
          providerUsageStatus: "running",
        },
      }),
    ).toBe(true);
  });

  it("does not arm after a normal successful reconcile", () => {
    expect(
      pluginFrontendWorkLeftUndone({
        ...base,
        records: [{ status: "loaded" }, { status: "loaded" }],
        lastFetch: {
          outcome: "ok",
          candidateCount: 2,
          providerUsageStatus: "running",
        },
      }),
    ).toBe(false);
  });
});

// War Room (Tweak #36): the epoch guard and the monotonic load-attempt
// counter. A boot the 30 s watchdog abandons keeps running against the
// shared reconcile state; when its wedged import finally settles it must
// not deactivate or overwrite the generation a fresh boot committed.
describe("reconcile epoch guard and load attempts", () => {
  function candidate(pluginId: string, hash: string): PluginFrontendCandidate {
    return {
      pluginId,
      bundle: {
        jsUrl: `/api/v1/plugins/${pluginId}/assets/app.js?h=${hash}`,
        cssUrl: null,
        jsBytes: 100,
        hash,
        sdkMajor: 0,
        sdkVersion: "0.1.0",
        compatible: true,
      },
    };
  }

  function pluginModule(): Record<string, unknown> {
    return {
      default: definePluginApp((app) => {
        app.slots.homepageSection({
          id: "section",
          title: "hello",
          component: () => null,
        });
      }),
    };
  }

  function makeDeps(
    candidates: PluginFrontendCandidate[],
    overrides: Partial<PluginFrontendReconcileDeps> = {},
  ): PluginFrontendReconcileDeps {
    return {
      // War Room (F2): a bare candidate list means all listed, none
      // transient — the pre-F2 test semantics.
      fetchCandidates: async (): Promise<PluginFrontendFetchResult> => ({
        candidates,
        transientPluginIds: new Set(),
        listedPluginIds: new Set(candidates.map((c) => c.pluginId)),
      }),
      importModule: async () => pluginModule(),
      applyCss: () => {},
      retainCss: () => () => {},
      resetCrashedSlots: () => {},
      setRegistrations: vi.fn(),
      removeRegistrations: vi.fn(),
      beginSlotBatch: () => () => {},
      warn: () => {},
      routePluginId: () => null,
      ...overrides,
    };
  }

  it("a superseded reconcile cannot deactivate or overwrite the newer generation", async () => {
    const state = createPluginFrontendReconcileState();
    let current = true;
    let resolveStaleImport: ((mod: unknown) => void) | null = null;
    const staleDeps = makeDeps([candidate("hello", "v1")], {
      isCurrent: () => current,
      importModule: vi.fn(
        () =>
          new Promise<unknown>((resolve) => {
            resolveStaleImport = resolve;
          }),
      ),
    });
    const staleRun = reconcilePluginFrontends(state, staleDeps);
    await vi.waitFor(() => {
      expect(staleDeps.importModule).toHaveBeenCalledTimes(1);
    });

    // The watchdog abandons the stale boot; a fresh generation commits.
    current = false;
    const freshDeps = makeDeps([candidate("hello", "v1")], {
      isCurrent: () => true,
    });
    await reconcilePluginFrontends(state, freshDeps);
    expect(state.records.get("hello")?.status).toBe("loaded");
    expect(state.diagnostics.get("hello")?.status).toBe("active");
    expect(freshDeps.setRegistrations).toHaveBeenCalledTimes(1);

    // The wedged import finally settles. The stale reconcile must bail out
    // without touching anything the fresh generation committed.
    resolveStaleImport!(pluginModule());
    await staleRun;
    expect(staleDeps.setRegistrations).not.toHaveBeenCalled();
    expect(staleDeps.removeRegistrations).not.toHaveBeenCalled();
    expect(state.records.get("hello")?.status).toBe("loaded");
    expect(state.appliedHashes.get("hello")).toBe("v1");
    expect(state.diagnostics.get("hello")?.status).toBe("active");
    expect(state.activeGenerations.has("hello")).toBe(true);
  });

  it("keeps the load-attempt counter after success, so a reload imports a cache-busted URL", async () => {
    const state = createPluginFrontendReconcileState();
    const urls: string[] = [];
    const deps = makeDeps([candidate("hello", "v1")], {
      importModule: vi.fn(async (url: string) => {
        urls.push(url);
        return pluginModule();
      }),
    });
    await reconcilePluginFrontends(state, deps);
    expect(state.records.get("hello")?.status).toBe("loaded");
    expect(urls).toEqual(["/api/v1/plugins/hello/assets/app.js?h=v1"]);

    // The plugin ships a new bundle. Because the attempt counter survived
    // the successful load, the reload goes straight to the cache-busted
    // URL instead of first retrying the original one.
    deps.fetchCandidates = async () => ({
      candidates: [candidate("hello", "v2")],
      transientPluginIds: new Set<string>(),
      listedPluginIds: new Set(["hello"]),
    });
    await reconcilePluginFrontends(state, deps);
    expect(state.records.get("hello")?.status).toBe("loaded");
    expect(urls[1]).toBe("/api/v1/plugins/hello/assets/app.js?h=v2&r=2");
  });
});
