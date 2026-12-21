// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LOADING_CEILING_MS,
  LOADING_ERROR_CEILING_MS,
  useConnectionAwareQueryState,
} from "./connection-aware-query-state";

// A perfectly healthy socket throughout: that's what made the audit's
// shape invisible, because a recoverable error beside one reads as loading.
vi.mock("../useServerConnectionState", () => ({
  useServerConnectionState: () => "connected",
}));

interface Snapshot {
  hasResolvedData: boolean;
  isFetching: boolean;
  isLoadingError: boolean;
  isRecoverableLoadingError?: boolean;
}

const fetching: Snapshot = { hasResolvedData: false, isFetching: true, isLoadingError: false };
const fastFailure: Snapshot = {
  hasResolvedData: false,
  isFetching: false,
  isLoadingError: true,
  isRecoverableLoadingError: true,
};

describe("useConnectionAwareQueryState ceiling (build 56 audit)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("time-boxes a fetch that fails fast, instead of loading forever", () => {
    const { result, rerender } = renderHook((props: Snapshot) => useConnectionAwareQueryState(props), {
      initialProps: fetching,
    });
    expect(result.current.status).toBe("loading");

    // 502s, retries exhausted inside a second. The old timer died with the
    // fetch, so nothing ever ended this skeleton.
    act(() => vi.advanceTimersByTime(800));
    rerender(fastFailure);
    expect(result.current.status).toBe("loading"); // a brief grace is fair

    act(() => vi.advanceTimersByTime(LOADING_ERROR_CEILING_MS - 800));
    expect(result.current.status).toBe("unavailable");
  });

  it("gives a fetch that's still out longer than a settled error", () => {
    const { result, rerender } = renderHook((props: Snapshot) => useConnectionAwareQueryState(props), {
      initialProps: fetching,
    });
    // A timeline attempt may legitimately take twenty seconds. Calling it
    // failed at ten was a lie, and Retry would only join the same work.
    act(() => vi.advanceTimersByTime(LOADING_ERROR_CEILING_MS + 10_000));
    expect(result.current.status).toBe("loading");
    act(() => vi.advanceTimersByTime(LOADING_CEILING_MS - LOADING_ERROR_CEILING_MS - 10_000));
    expect(result.current.status).toBe("unavailable");

    // An error arriving after the error mark doesn't earn a second grace.
    rerender(fastFailure);
    expect(result.current.status).toBe("unavailable");
  });

  it("gives a manual retry its own ceiling, and data clears the clock", () => {
    const { result, rerender } = renderHook((props: Snapshot) => useConnectionAwareQueryState(props), {
      initialProps: fastFailure,
    });
    act(() => vi.advanceTimersByTime(LOADING_ERROR_CEILING_MS));
    expect(result.current.status).toBe("unavailable");

    rerender({ ...fastFailure, isFetching: true });
    expect(result.current.status).toBe("loading");
    act(() => vi.advanceTimersByTime(LOADING_ERROR_CEILING_MS));
    expect(result.current.status).toBe("loading"); // still fetching, still inside its own ceiling

    rerender({ hasResolvedData: true, isFetching: false, isLoadingError: false });
    expect(result.current.status).toBe("ready");
    act(() => vi.advanceTimersByTime(LOADING_CEILING_MS * 2));
    expect(result.current.status).toBe("ready");
  });

  it("starts the clock for an error the surface mounts into", () => {
    const { result } = renderHook(() => useConnectionAwareQueryState(fastFailure));
    expect(result.current.status).toBe("loading");
    act(() => vi.advanceTimersByTime(LOADING_ERROR_CEILING_MS));
    expect(result.current.status).toBe("unavailable");
  });
});
