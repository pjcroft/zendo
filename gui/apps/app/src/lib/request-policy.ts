import { RoomRequestTimeoutError } from "@cloudroom/sdk/browser";

// Build 56: deadlines and a background lane for the renderer's one origin.
//
// Everything the renderer asks for goes to the same local server over
// HTTP/1.1, which means six connections in Chromium, shared by the thread
// the user just clicked and by plugin RPCs, settings reads, hover
// prefetches, bundle imports and perf posts. None of the critical reads
// had a deadline (the SDK's 75 s one is Node-only), so a handful of hung
// background requests could hold the whole pool while a simple "testing"
// sat in a queue behind them. That's the "spins thinking for 1-2 minutes"
// shape.
//
// Two rules fix it without touching the server. Reads get a deadline by
// class, generous enough for real work and short enough to fail visibly.
// Background work shares a two-slot lane, so it can never hold more than
// two connections, and it doesn't start new work while a user mutation is
// pending. Long mutations (sends, uploads, transcription, installs) keep
// no deadline on purpose: cutting those off would break real work, and
// the lane is what protects the pool from everything else.

export const BACKGROUND_LANE_SLOTS = 2;
/** Interactive work — a plugin RPC, which is as often "Sign in" or an
 *  account switch as it is a poll — may use one slot background work can
 *  never take, and a second one as background work finishes. Three of the
 *  renderer's six connections is the lane's whole ceiling either way. */
export const INTERACTIVE_LANE_SLOTS = 2;
export const LANE_TOTAL_SLOTS = 3;
/** Backstops, not the real deadlines. Every caller below carries a fetch
 *  deadline that actually aborts its connection; this one only frees the
 *  slot if a caller ever arrives without one, which is exactly how the
 *  audit killed the lane: two hovered skills read a deadline-exempt
 *  /content path, hung, and held both slots for the rest of the session. */
export const BACKGROUND_LANE_DEADLINE_MS = 90_000;
export const INTERACTIVE_LANE_DEADLINE_MS = 35_000;
/** Queue time gets a bound of its own. A request's own timeout starts when
 *  it leaves the queue, so without this a click could wait behind two
 *  75-second prefetches and a paused lane for minutes, with no error. */
export const BACKGROUND_QUEUE_TIMEOUT_MS = 60_000;
export const INTERACTIVE_QUEUE_TIMEOUT_MS = 20_000;

export type LaneKind = "background" | "interactive";

export interface BackgroundLaneOptions {
  signal?: AbortSignal;
  kind?: LaneKind;
  /** How long the work may hold its slot. Callers that know their own
   *  fetch deadline pass a little more than it. */
  deadlineMs?: number;
  queueTimeoutMs?: number;
}

const laneActive: Record<LaneKind, number> = { background: 0, interactive: 0 };
let userMutationsPending = 0;
interface LaneEntry {
  kind: LaneKind;
  start: () => void;
  reject: (error: unknown) => void;
  signal?: AbortSignal;
  queueTimer: ReturnType<typeof setTimeout> | null;
  onAbort?: () => void;
}
const laneQueue: LaneEntry[] = [];

function laneCanStart(kind: LaneKind): boolean {
  const total = laneActive.background + laneActive.interactive;
  if (kind === "interactive") {
    // A delete pauses background work, not the user. The delete already
    // holds its connection; making "Sign in" wait out its retries helps
    // nobody.
    return laneActive.interactive < INTERACTIVE_LANE_SLOTS && total < LANE_TOTAL_SLOTS;
  }
  if (userMutationsPending > 0 || laneActive.background >= BACKGROUND_LANE_SLOTS) return false;
  // Background work alone may fill two slots, never the third. That third
  // slot is the reserve, and it's why a click always has somewhere to run.
  return total < (laneActive.interactive > 0 ? LANE_TOTAL_SLOTS : BACKGROUND_LANE_SLOTS);
}

function leaveQueue(entry: LaneEntry): void {
  if (entry.queueTimer !== null) clearTimeout(entry.queueTimer);
  entry.queueTimer = null;
  if (entry.onAbort) entry.signal?.removeEventListener("abort", entry.onAbort);
}

function pumpLane(): void {
  // Interactive first, always: a hover prefetch queued a second earlier
  // has no claim on a slot a click is waiting for.
  for (const kind of ["interactive", "background"] as const) {
    while (laneCanStart(kind)) {
      const index = laneQueue.findIndex((entry) => entry.kind === kind);
      if (index < 0) break;
      const [next] = laneQueue.splice(index, 1) as [LaneEntry];
      leaveQueue(next);
      if (next.signal?.aborted) {
        next.reject(next.signal.reason ?? new DOMException("Aborted", "AbortError"));
        continue;
      }
      laneActive[kind] += 1;
      next.start();
    }
  }
}

/** Runs work in the shared lane. A free slot starts the work synchronously,
 *  so ordinary calls keep their old timing. Whatever the work is, it holds
 *  its slot for a bounded time and waits for one for a bounded time. */
export function runInBackgroundLane<T>(
  work: () => Promise<T>,
  options?: AbortSignal | BackgroundLaneOptions,
): Promise<T> {
  const opts: BackgroundLaneOptions =
    options instanceof AbortSignal ? { signal: options } : (options ?? {});
  const kind = opts.kind ?? "background";
  const deadlineMs =
    opts.deadlineMs ?? (kind === "interactive" ? INTERACTIVE_LANE_DEADLINE_MS : BACKGROUND_LANE_DEADLINE_MS);
  const queueTimeoutMs =
    opts.queueTimeoutMs ?? (kind === "interactive" ? INTERACTIVE_QUEUE_TIMEOUT_MS : BACKGROUND_QUEUE_TIMEOUT_MS);
  const signal = opts.signal;
  if (signal?.aborted) {
    // An abort that already happened fires no listener, so a queued entry
    // would have sat there until a slot reached it.
    return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  }
  const run = (): Promise<T> => {
    let result: Promise<T>;
    try {
      result = Promise.resolve(work());
    } catch (error) {
      result = Promise.reject(error);
    }
    const bounded = new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new RoomRequestTimeoutError(deadlineMs)), deadlineMs);
      result.then(
        (value) => { clearTimeout(timer); resolve(value); },
        (error) => { clearTimeout(timer); reject(error); },
      );
    });
    return bounded.finally(() => {
      laneActive[kind] -= 1;
      pumpLane();
    });
  };
  if (laneCanStart(kind) && !laneQueue.some((entry) => entry.kind === kind)) {
    laneActive[kind] += 1;
    return run();
  }
  return new Promise<T>((resolve, reject) => {
    const entry: LaneEntry = {
      kind,
      signal,
      reject,
      queueTimer: null,
      start: () => run().then(resolve, reject),
    };
    entry.queueTimer = setTimeout(() => {
      const index = laneQueue.indexOf(entry);
      if (index < 0) return;
      laneQueue.splice(index, 1);
      leaveQueue(entry);
      reject(new RoomRequestTimeoutError(queueTimeoutMs));
      pumpLane();
    }, queueTimeoutMs);
    laneQueue.push(entry);
    if (signal) {
      entry.onAbort = () => {
        const index = laneQueue.indexOf(entry);
        if (index >= 0) {
          laneQueue.splice(index, 1);
          leaveQueue(entry);
          reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
        }
      };
      signal.addEventListener("abort", entry.onAbort, { once: true });
    }
    pumpLane();
  });
}

/** A mutation the user is waiting on (a delete, above all). Background
 *  work already running finishes; no new background work starts until this
 *  settles, so the mutation never queues behind a fresh round of plugin
 *  chatter. Interactive RPCs still run — the user isn't background work. */
export async function withUserMutationPriority<T>(
  work: () => Promise<T>,
): Promise<T> {
  userMutationsPending += 1;
  try {
    return await work();
  } finally {
    userMutationsPending -= 1;
    pumpLane();
  }
}

export interface RequestPolicy {
  lane: boolean;
  /** Plugin RPCs ride the lane's interactive side; see laneCanStart. */
  interactive?: boolean;
  priority: "high" | "low" | "auto";
  timeoutMs: number | null;
}

const NO_POLICY: RequestPolicy = { lane: false, priority: "auto", timeoutMs: null };

/** The policy for one local API request. Exported for tests; the paths are
 *  the public API's own (packages/server-contract) plus the cloudroom and
 *  plugin routes. */
export function requestPolicyFor(method: string, pathname: string): RequestPolicy {
  const verb = method.toUpperCase();
  if (!pathname.startsWith("/api/v1/")) return NO_POLICY;
  const path = pathname.slice("/api/v1".length);

  // A plugin RPC shares the lane, but it isn't background chatter by
  // definition: "Sign in", an account switch and a scan start all come
  // through here, and the first version queued them behind hover prefetches.
  if (/^\/plugins\/[^/]+\/rpc\//.test(path))
    return { lane: true, interactive: true, priority: "low", timeoutMs: 30_000 };
  if (verb === "GET" && /^\/plugins\/[^/]+\/settings$/.test(path))
    return { lane: true, priority: "low", timeoutMs: 10_000 };

  // A thread delete is idempotent now (the server keeps a deleted-IDs
  // ledger), so each attempt can afford a short deadline and a retry.
  if (verb === "DELETE" && /^\/threads\/[^/]+$/.test(path))
    return { lane: false, priority: "high", timeoutMs: 10_000 };

  if (verb !== "GET") return NO_POLICY;

  // A skill's files and its SKILL.md are small local reads, and hover
  // prefetches them inside the lane. The blanket /content exemption below
  // is what let two hung prefetches hold both slots forever, so these get
  // a real deadline — one that aborts the connection, not just the slot.
  if (/^\/projects\/[^/]+\/skills\/(content|files)$/.test(path))
    return { lane: false, priority: "auto", timeoutMs: 20_000 };

  // Long polls and file bodies: a deadline here would cut off real work.
  if (
    path.endsWith("/events/wait") ||
    path.includes("/content") ||
    path.includes("/files/") ||
    path.endsWith("/raw") ||
    path.includes("voice-transcription")
  )
    return NO_POLICY;

  if (path === "/cloudroom/warroom/openrouter-models")
    return { lane: false, priority: "auto", timeoutMs: 20_000 };
  if (path.includes("execution-options"))
    return { lane: false, priority: "high", timeoutMs: 75_000 };
  if (/^\/threads\/[^/]+\/(timeline|conversation-outline|context)/.test(path))
    return { lane: false, priority: "high", timeoutMs: 20_000 };
  if (
    path === "/sidebar-bootstrap" ||
    path === "/system/config" ||
    path === "/threads" ||
    path === "/projects" ||
    /^\/threads\/[^/]+$/.test(path) ||
    /^\/projects\/[^/]+$/.test(path)
  )
    return { lane: false, priority: "high", timeoutMs: 10_000 };
  if (path === "/cloudroom" || path.startsWith("/cloudroom/"))
    return { lane: false, priority: "auto", timeoutMs: 15_000 };
  // Every other local read: generous, but bounded, so nothing can hold a
  // connection forever.
  return { lane: false, priority: "auto", timeoutMs: 30_000 };
}

function pathnameOf(input: Parameters<typeof fetch>[0]): string | null {
  try {
    if (typeof input === "string")
      return new URL(input, "http://zendo.local").pathname;
    if (input instanceof URL) return input.pathname;
    return new URL(input.url, "http://zendo.local").pathname;
  } catch {
    return null;
  }
}

/** Applies the policy to one fetch: deadline, priority hint, and the
 *  background lane where the class calls for it. A deadline surfaces as
 *  RoomRequestTimeoutError, which the retry machinery already treats as
 *  transient; the caller's own abort keeps its own shape. */
export function fetchWithRequestPolicy(
  fetchImpl: typeof fetch,
  input: Parameters<typeof fetch>[0],
  init?: RequestInit,
): ReturnType<typeof fetch> {
  const pathname = pathnameOf(input);
  const method =
    init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET");
  const policy = pathname ? requestPolicyFor(method, pathname) : NO_POLICY;
  const run = async (): Promise<Response> => {
    if (policy.timeoutMs === null && policy.priority === "auto")
      return fetchImpl(input, init);
    const deadline =
      policy.timeoutMs === null ? null : AbortSignal.timeout(policy.timeoutMs);
    const signal = deadline
      ? init?.signal
        ? AbortSignal.any([init.signal, deadline])
        : deadline
      : init?.signal;
    try {
      return await fetchImpl(input, {
        ...init,
        ...(signal ? { signal } : {}),
        ...(policy.priority === "auto"
          ? {}
          : { priority: policy.priority } as Record<string, string>),
      });
    } catch (error) {
      if (deadline?.aborted && !init?.signal?.aborted)
        throw new RoomRequestTimeoutError(policy.timeoutMs!);
      throw error;
    }
  };
  return policy.lane
    ? runInBackgroundLane(run, {
        signal: init?.signal ?? undefined,
        kind: policy.interactive ? "interactive" : "background",
        ...(policy.timeoutMs === null ? {} : { deadlineMs: policy.timeoutMs + 5_000 }),
      })
    : run();
}

/** A deadline for work that isn't a plain fetch (a bundle import, say).
 *  The underlying import can't be cancelled — Promise.race never could —
 *  but the lane slot and the caller are freed on time, and the import's
 *  late settle lands in the module cache for the next pass. */
export function withDeadline<T>(work: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s`)),
      timeoutMs,
    );
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
