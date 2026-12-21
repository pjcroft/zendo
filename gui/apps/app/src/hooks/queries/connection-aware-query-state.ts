import { useEffect, useMemo, useRef, useState } from "react";
import type { WebSocketConnectionState } from "@/lib/ws";
import { useServerConnectionState } from "../useServerConnectionState";

const CONNECTION_GRACE_PERIOD_MS = 10_000;
/** Build 56: how long a skeleton may stand before the surface admits
 *  defeat and offers a retry. Before this, loading was unbounded while
 *  the websocket stayed connected, which is exactly the shape of a
 *  saturated connection pool — the socket is fine, nothing else moves.
 *
 *  The audit found the first version measuring the wrong thing. Its timer
 *  only ran while a fetch was out, so a fetch that failed fast — a 502,
 *  "Failed to fetch", retries exhausted inside a second — stopped the
 *  timer with it, and a recoverable error beside a healthy socket mapped
 *  straight back to "loading". The skeleton stood forever, which was the
 *  very symptom the ceiling existed to kill. The clock now measures time
 *  without resolved data, and it has two marks because the two states
 *  deserve different patience: a settled error gets ten seconds from the
 *  start of its attempt, while a fetch still out gets thirty. That second
 *  number is aligned with the request deadlines rather than fighting
 *  them — a timeline attempt alone may take twenty seconds, so declaring
 *  it failed at ten was a lie, and its Retry button just joined the work
 *  already in flight. */
export const LOADING_ERROR_CEILING_MS = 10_000;
export const LOADING_CEILING_MS = 30_000;

export type ConnectionAwareQueryStatus = "loading" | "ready" | "unavailable";

interface ConnectionAwareQuerySnapshot {
  hasResolvedData: boolean;
  isFetching: boolean;
  isLoadingError: boolean;
  isRecoverableLoadingError?: boolean;
}

export interface ConnectionAwareQueryStateArgs extends ConnectionAwareQuerySnapshot {
  serverConnectionState: WebSocketConnectionState;
  connectionGracePeriodElapsed: boolean;
  loadingCeilingElapsed?: boolean;
}

interface ConnectionAwareQueryState {
  status: ConnectionAwareQueryStatus;
}

export function getConnectionAwareQueryState({
  hasResolvedData,
  isFetching,
  isLoadingError,
  isRecoverableLoadingError = false,
  serverConnectionState,
  connectionGracePeriodElapsed,
  loadingCeilingElapsed = false,
}: ConnectionAwareQueryStateArgs): ConnectionAwareQueryState {
  if (
    !hasResolvedData &&
    loadingCeilingElapsed &&
    (isFetching || isLoadingError)
  ) {
    return { status: "unavailable" };
  }

  if (!hasResolvedData && isFetching) {
    return { status: "loading" };
  }

  if (
    !hasResolvedData &&
    isLoadingError &&
    serverConnectionState !== "connected" &&
    !connectionGracePeriodElapsed
  ) {
    return { status: "loading" };
  }

  if (
    !hasResolvedData &&
    isLoadingError &&
    isRecoverableLoadingError &&
    (serverConnectionState === "connected" || !connectionGracePeriodElapsed)
  ) {
    return { status: "loading" };
  }

  if (!hasResolvedData && isLoadingError) {
    return { status: "unavailable" };
  }

  return { status: "ready" };
}

function useServerConnectionGracePeriodElapsed(): boolean {
  const connectionState = useServerConnectionState();
  const [elapsed, setElapsed] = useState(false);

  useEffect(() => {
    if (connectionState === "connected") {
      setElapsed(false);
      return;
    }
    const timer = setTimeout(
      () => setElapsed(true),
      CONNECTION_GRACE_PERIOD_MS,
    );
    return () => clearTimeout(timer);
  }, [connectionState]);

  return elapsed;
}

export function useConnectionAwareQueryState({
  hasResolvedData,
  isFetching,
  isLoadingError,
  isRecoverableLoadingError,
}: ConnectionAwareQuerySnapshot): ConnectionAwareQueryState {
  const serverConnectionState = useServerConnectionState();
  const connectionGracePeriodElapsed = useServerConnectionGracePeriodElapsed();
  const [ceilings, setCeilings] = useState({ error: false, fetching: false });
  const cycle = useRef<{ active: boolean; timers: ReturnType<typeof setTimeout>[]; wasFetching: boolean }>({
    active: false,
    timers: [],
    wasFetching: false,
  });

  useEffect(() => {
    const state = cycle.current;
    const stop = () => {
      for (const timer of state.timers) clearTimeout(timer);
      state.timers = [];
      state.active = false;
    };
    if (hasResolvedData || (!isFetching && !isLoadingError)) {
      stop();
      state.wasFetching = isFetching;
      setCeilings((current) => (current.error || current.fetching ? { error: false, fetching: false } : current));
      return;
    }
    // A fetch starting is a new attempt, so a manual Retry gets its own
    // full ceiling instead of landing straight back on "unavailable".
    // A fetch ending in an error is not: that transition keeps the clock
    // it started with, which is the whole fix.
    const newAttempt = isFetching && !state.wasFetching;
    state.wasFetching = isFetching;
    if (state.active && !newAttempt) return;
    stop();
    state.active = true;
    setCeilings((current) => (current.error || current.fetching ? { error: false, fetching: false } : current));
    state.timers = [
      setTimeout(() => setCeilings((current) => ({ ...current, error: true })), LOADING_ERROR_CEILING_MS),
      setTimeout(() => setCeilings((current) => ({ ...current, fetching: true })), LOADING_CEILING_MS),
    ];
  }, [hasResolvedData, isFetching, isLoadingError]);

  useEffect(
    () => () => {
      for (const timer of cycle.current.timers) clearTimeout(timer);
      cycle.current.timers = [];
      cycle.current.active = false;
    },
    [],
  );

  const loadingCeilingElapsed = isFetching ? ceilings.fetching : ceilings.error;

  return useMemo(
    () =>
      getConnectionAwareQueryState({
        hasResolvedData,
        isFetching,
        isLoadingError,
        isRecoverableLoadingError,
        serverConnectionState,
        connectionGracePeriodElapsed,
        loadingCeilingElapsed,
      }),
    [
      hasResolvedData,
      isFetching,
      isLoadingError,
      isRecoverableLoadingError,
      serverConnectionState,
      connectionGracePeriodElapsed,
      loadingCeilingElapsed,
    ],
  );
}
