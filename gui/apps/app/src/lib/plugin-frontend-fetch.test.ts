// @vitest-environment jsdom
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { RoomHttpError } from "@cloudroom/sdk/browser";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchFrontendCandidates,
  getLastPluginFrontendFetchDetail,
} from "./plugin-frontend";
import { pluginListQueryOptions } from "@/hooks/queries/plugin-settings-queries";
import { pluginListQueryKey } from "@/hooks/queries/query-keys";
import { makeInstalledPlugin } from "@/test/fixtures/plugins";

/**
 * War Room (Tweak #48): the reconcile's candidate fetch rode the shared
 * plugin-list query, which react-query cancels when the browser-lifecycle
 * controller suspends active queries or the last observer unmounts
 * mid-fetch. The CancelledError rejection (name "Error") failed every
 * reconcile attempt, so no plugin frontend — the Provider Usage stats
 * icon included — ever mounted. These tests pin the fallback: a
 * cancelled shared query falls back to a direct fetch; a real failure
 * still rethrows (Tweak #34/#37 semantics) and now records its message.
 *
 * War Room (Tweak #49, Opus review of #48): the fallback fetch carries a
 * deadline (M1 — a hung fallback would block the single-flight reconcile
 * forever), its cache publish cannot overwrite newer data (S1), its use
 * is recorded as `via: "direct-after-cancel"` (S2), and only a real
 * cancellation triggers it — a plain TypeError/Error does not (S3).
 */

const bundle = {
  jsUrl: "/api/v1/plugins/provider-usage/assets/app.js?h=abc",
  cssUrl: null,
  jsBytes: 1234,
  hash: "abc",
  sdkMajor: 0,
  sdkVersion: "0.6.56",
  compatible: true,
};

const payload = {
  plugins: [
    makeInstalledPlugin({
      id: "provider-usage",
      status: "running",
      app: { hasApp: true, bundle },
    }),
    makeInstalledPlugin({
      id: "warroom-usage",
      status: "running",
      app: { hasApp: false, bundle: null },
    }),
  ],
};

interface StubResponseSpec {
  status: number;
  body: unknown;
  /** Milliseconds before settling; null never settles on its own (abort only). */
  delayMs: number | null;
  /** Reject with this error instead of resolving a response. */
  error?: Error;
}

function stubFetch(handler: (call: number) => StubResponseSpec): {
  callCount: () => number;
} {
  let calls = 0;
  const fetchStub = (_input: unknown, init?: RequestInit) => {
    calls += 1;
    const spec = handler(calls);
    return new Promise<Response>((resolve, reject) => {
      const timer =
        spec.delayMs === null
          ? null
          : setTimeout(() => {
              if (spec.error) {
                reject(spec.error);
                return;
              }
              resolve(
                new Response(JSON.stringify(spec.body), {
                  status: spec.status,
                  headers: { "content-type": "application/json" },
                }),
              );
            }, spec.delayMs);
      const signal = init?.signal;
      if (signal) {
        signal.addEventListener(
          "abort",
          () => {
            if (timer !== null) clearTimeout(timer);
            reject(signal.reason ?? new Error("aborted"));
          },
          { once: true },
        );
      }
    });
  };
  vi.stubGlobal("fetch", fetchStub);
  return { callCount: () => calls };
}

function makeClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchFrontendCandidates (Tweak #48)", () => {
  it("falls back to a direct fetch when the shared plugin-list query is cancelled mid-flight", async () => {
    const stub = stubFetch(() => ({ status: 200, body: payload, delayMs: 60 }));
    const queryClient = makeClient();
    const pending = fetchFrontendCandidates(queryClient);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await queryClient.cancelQueries({
      queryKey: pluginListQueryKey(true),
      exact: true,
    });
    const result = await pending;
    expect(result.candidates.map((candidate) => candidate.pluginId)).toEqual([
      "provider-usage",
    ]);
    // The direct fetch's result is published into the shared cache so
    // usePluginList observers converge on the same inventory.
    expect(queryClient.getQueryData(pluginListQueryKey(true))).toHaveLength(2);
    expect(getLastPluginFrontendFetchDetail()?.outcome).toBe("ok");
    // War Room (Tweak #49, S2): the fallback's use is on the record.
    expect(getLastPluginFrontendFetchDetail()?.via).toBe("direct-after-cancel");
    expect(stub.callCount()).toBe(2);
  });

  it("rethrows a non-cancellation failure without a fallback fetch, recording status and message", async () => {
    const stub = stubFetch(() => ({
      status: 500,
      body: { message: "server exploded" },
      delayMs: 0,
    }));
    const queryClient = makeClient();
    const failure = await fetchFrontendCandidates(queryClient).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(RoomHttpError);
    expect((failure as RoomHttpError).status).toBe(500);
    expect(stub.callCount()).toBe(1);
    const detail = getLastPluginFrontendFetchDetail();
    expect(detail?.outcome).toBe("500");
    expect(detail?.message).toContain("server exploded");
  });

  it("records and rethrows the fallback error when the direct fetch also fails", async () => {
    const stub = stubFetch((call) =>
      call === 1
        ? { status: 200, body: payload, delayMs: 60 }
        : { status: 503, body: { message: "still down" }, delayMs: 0 },
    );
    const queryClient = makeClient();
    const pending = fetchFrontendCandidates(queryClient);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await queryClient.cancelQueries({
      queryKey: pluginListQueryKey(true),
      exact: true,
    });
    const failure = await pending.then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(RoomHttpError);
    expect((failure as RoomHttpError).status).toBe(503);
    expect(stub.callCount()).toBe(2);
    const detail = getLastPluginFrontendFetchDetail();
    expect(detail?.outcome).toBe("503");
    expect(detail?.message).toContain("still down");
    // War Room (Tweak #49, S2): a failed fallback still records that the
    // shared query was cancelled — that is the diagnosis check.
    expect(detail?.via).toBe("direct-after-cancel");
  });

  it("does not fall back when the shared query fails with a TypeError", async () => {
    // War Room (Tweak #49, S3): a network-level failure is not a
    // cancellation; only a real CancelledError triggers the fallback.
    const stub = stubFetch(() => ({
      status: 0,
      body: null,
      delayMs: 0,
      error: new TypeError("Failed to fetch"),
    }));
    const queryClient = makeClient();
    const failure = await fetchFrontendCandidates(queryClient).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(TypeError);
    expect(stub.callCount()).toBe(1);
    const detail = getLastPluginFrontendFetchDetail();
    expect(detail?.outcome).toBe("TypeError");
    expect(detail?.message).toContain("Failed to fetch");
    expect(detail?.via).toBeUndefined();
  });

  it("does not fall back when the shared query fails with a plain Error", async () => {
    // War Room (Tweak #49, S3): CancelledError's name is the literal
    // string "Error", so a plain Error is the classification trap — it
    // must not be treated as a cancellation.
    const stub = stubFetch(() => ({
      status: 0,
      body: null,
      delayMs: 0,
      error: new Error("boom"),
    }));
    const queryClient = makeClient();
    const failure = await fetchFrontendCandidates(queryClient).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe("boom");
    expect(stub.callCount()).toBe(1);
    const detail = getLastPluginFrontendFetchDetail();
    expect(detail?.outcome).toBe("Error");
    expect(detail?.message).toContain("boom");
    expect(detail?.via).toBeUndefined();
  });

  it("converges a subscribed observer on the fallback's inventory", async () => {
    // War Room (Tweak #49, S3): the lifecycle suspend only cancels
    // active queries, so the realistic case has a mounted usePluginList
    // observer. It must end on the fallback's data, not stuck pending.
    const stub = stubFetch(() => ({ status: 200, body: payload, delayMs: 60 }));
    const queryClient = makeClient();
    const observer = new QueryObserver(
      queryClient,
      pluginListQueryOptions({ enabled: true }),
    );
    const unsubscribe = observer.subscribe(() => {});
    try {
      const pending = fetchFrontendCandidates(queryClient);
      await new Promise((resolve) => setTimeout(resolve, 10));
      await queryClient.cancelQueries({
        queryKey: pluginListQueryKey(true),
        exact: true,
      });
      const result = await pending;
      expect(result.candidates.map((candidate) => candidate.pluginId)).toEqual([
        "provider-usage",
      ]);
      const observerResult = observer.getCurrentResult();
      expect(observerResult.status).toBe("success");
      expect(observerResult.data).toHaveLength(2);
      expect(stub.callCount()).toBe(2);
    } finally {
      unsubscribe();
    }
  });

  it("does not publish the fallback's snapshot over newer cache data", async () => {
    // War Room (Tweak #49, S1): a newer write landing while the direct
    // fetch is in flight must survive the fallback's publish; the
    // reconcile pass still uses the list it fetched.
    const stub = stubFetch(() => ({ status: 200, body: payload, delayMs: 60 }));
    const queryClient = makeClient();
    const pending = fetchFrontendCandidates(queryClient);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await queryClient.cancelQueries({
      queryKey: pluginListQueryKey(true),
      exact: true,
    });
    // The fallback is now in flight; a newer inventory lands meanwhile.
    const newer = [
      makeInstalledPlugin({
        id: "provider-usage",
        status: "running",
        app: { hasApp: true, bundle },
      }),
    ];
    queryClient.setQueryData(pluginListQueryKey(true), newer, {
      updatedAt: Date.now() + 60_000,
    });
    const result = await pending;
    expect(result.candidates.map((candidate) => candidate.pluginId)).toEqual([
      "provider-usage",
    ]);
    expect(queryClient.getQueryData(pluginListQueryKey(true))).toBe(newer);
    expect(stub.callCount()).toBe(2);
  });

  it("bounds the fallback fetch with a deadline so a hung fetch rejects", async () => {
    // War Room (Tweak #49, M1): the fallback runs outside the shared
    // query, so nothing else can cancel it; without a deadline a hung
    // fetch would wedge the single-flight reconcile with no telemetry.
    // AbortSignal.timeout is not faked by vitest's fake timers in the
    // jsdom environment, so capture the requested deadline and fire it
    // manually with the reason the platform would use.
    const controller = new AbortController();
    const timeoutSpy = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation(() => controller.signal);
    try {
      const stub = stubFetch((call) =>
        call === 1
          ? { status: 200, body: payload, delayMs: 60 }
          : { status: 200, body: payload, delayMs: null },
      );
      const queryClient = makeClient();
      let settled = false;
      const pending = fetchFrontendCandidates(queryClient).then(
        () => {
          settled = true;
          return null;
        },
        (error: unknown) => {
          settled = true;
          return error;
        },
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
      await queryClient.cancelQueries({
        queryKey: pluginListQueryKey(true),
        exact: true,
      });
      // Let the fallback start; its fetch never settles on its own.
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(stub.callCount()).toBe(2);
      expect(timeoutSpy).toHaveBeenCalledWith(15_000);
      expect(settled).toBe(false);
      // The deadline fires.
      controller.abort(
        new DOMException(
          "The operation was aborted due to timeout",
          "TimeoutError",
        ),
      );
      const failure = await pending;
      expect(failure).toBeInstanceOf(DOMException);
      expect((failure as DOMException).name).toBe("TimeoutError");
      const detail = getLastPluginFrontendFetchDetail();
      expect(detail?.outcome).toBe("TimeoutError");
      expect(detail?.message).toContain("aborted due to timeout");
      expect(detail?.via).toBe("direct-after-cancel");
    } finally {
      timeoutSpy.mockRestore();
    }
  });
});
