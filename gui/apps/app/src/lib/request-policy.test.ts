import { describe, expect, it, vi } from "vitest";
import {
  fetchWithRequestPolicy,
  requestPolicyFor,
  runInBackgroundLane,
  withUserMutationPriority,
} from "./request-policy";
import { getConnectionAwareQueryState } from "@/hooks/queries/connection-aware-query-state";

function held() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("request policy (build 56)", () => {
  it("classifies deadlines by path and leaves long work alone", () => {
    expect(requestPolicyFor("GET", "/api/v1/threads/t1").timeoutMs).toBe(10_000);
    expect(requestPolicyFor("GET", "/api/v1/sidebar-bootstrap").timeoutMs).toBe(10_000);
    expect(requestPolicyFor("GET", "/api/v1/threads/t1/timeline").timeoutMs).toBe(20_000);
    expect(requestPolicyFor("GET", "/api/v1/cloudroom").timeoutMs).toBe(15_000);
    expect(requestPolicyFor("GET", "/api/v1/system/execution-options").timeoutMs).toBe(75_000);
    expect(requestPolicyFor("DELETE", "/api/v1/threads/t1")).toMatchObject({ timeoutMs: 10_000, priority: "high" });
    expect(requestPolicyFor("POST", "/api/v1/threads/t1/send").timeoutMs).toBeNull();
    expect(requestPolicyFor("POST", "/api/v1/plugins/p/rpc/x").lane).toBe(true);
    expect(requestPolicyFor("GET", "/api/v1/threads/t1/events/wait").timeoutMs).toBeNull();
    // The audit's lane killer: a skill read is small and local, whatever
    // the blanket /content exemption says about file bodies.
    expect(requestPolicyFor("GET", "/api/v1/projects/p1/skills/content").timeoutMs).toBe(20_000);
    expect(requestPolicyFor("GET", "/api/v1/projects/p1/skills/files").timeoutMs).toBe(20_000);
    expect(requestPolicyFor("GET", "/api/v1/projects/p1/files/content").timeoutMs).toBeNull();
    expect(requestPolicyFor("POST", "/api/v1/plugins/accounts/rpc/claude.start")).toMatchObject({ lane: true, interactive: true });
  });

  it("starts a critical request at once while both lane slots are held", async () => {
    const a = held(); const b = held();
    const first = runInBackgroundLane(() => a.promise);
    const second = runInBackgroundLane(() => b.promise);
    let thirdStarted = false;
    const third = runInBackgroundLane(async () => { thirdStarted = true; });
    const fetchImpl = vi.fn(async () => new Response("{}"));
    await fetchWithRequestPolicy(fetchImpl as typeof fetch, "/api/v1/threads/t1");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(thirdStarted).toBe(false);
    a.release(); b.release();
    await Promise.all([first, second, third]);
    expect(thirdStarted).toBe(true);
  });

  it("doesn't start new background work while a user mutation is pending", async () => {
    const gate = held();
    let backgroundStarted = false;
    let bg!: Promise<void>;
    const mutation = withUserMutationPriority(async () => {
      bg = runInBackgroundLane(async () => { backgroundStarted = true; });
      await gate.promise;
    });
    await tick();
    expect(backgroundStarted).toBe(false);
    gate.release();
    await mutation;
    await bg;
    expect(backgroundStarted).toBe(true);
  });

  it("drops queued work whose caller aborted, keeping the caller's shape", async () => {
    const a = held(); const b = held();
    const heldWork = [runInBackgroundLane(() => a.promise), runInBackgroundLane(() => b.promise)];
    const controller = new AbortController();
    const queued = runInBackgroundLane(async () => "never", controller.signal);
    controller.abort();
    await expect(queued).rejects.toMatchObject({ name: "AbortError" });
    a.release(); b.release();
    await Promise.all(heldWork);
  });

  it("surfaces a deadline as a transient timeout error", async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = (_input: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
        });
      const pending = fetchWithRequestPolicy(fetchImpl as typeof fetch, "/api/v1/threads/t1");
      const assertion = expect(pending).rejects.toMatchObject({ name: "RoomRequestTimeoutError" });
      await vi.advanceTimersByTimeAsync(10_000);
      await assertion;
    } finally { vi.useRealTimers(); }
  });

  it("time-boxes a skeleton even while the socket is connected and a fetch is out", () => {
    const base = { hasResolvedData: false, isFetching: true, isLoadingError: false, serverConnectionState: "connected" as const, connectionGracePeriodElapsed: false };
    expect(getConnectionAwareQueryState(base).status).toBe("loading");
    expect(getConnectionAwareQueryState({ ...base, loadingCeilingElapsed: true }).status).toBe("unavailable");
    expect(getConnectionAwareQueryState({ ...base, hasResolvedData: true, loadingCeilingElapsed: true }).status).toBe("ready");
  });

  it("frees a slot held by hung work, so two hung prefetches can't kill the lane", async () => {
    vi.useFakeTimers();
    try {
      const hung = () => new Promise<never>(() => {});
      const first = runInBackgroundLane(hung, { deadlineMs: 25_000 });
      const second = runInBackgroundLane(hung, { deadlineMs: 25_000 });
      const firstFails = expect(first).rejects.toMatchObject({ name: "RoomRequestTimeoutError" });
      const secondFails = expect(second).rejects.toMatchObject({ name: "RoomRequestTimeoutError" });
      let laterStarted = false;
      const later = runInBackgroundLane(async () => { laterStarted = true; return "ran"; });
      await vi.advanceTimersByTimeAsync(24_000);
      expect(laterStarted).toBe(false);
      await vi.advanceTimersByTimeAsync(1_000);
      await Promise.all([firstFails, secondFails]);
      await expect(later).resolves.toBe("ran");
    } finally { vi.useRealTimers(); }
  });

  it("starts a click at once behind two held prefetches and a delete", async () => {
    const a = held(); const b = held();
    const heldWork = [runInBackgroundLane(() => a.promise), runInBackgroundLane(() => b.promise)];
    const gate = held();
    let click!: Promise<string>;
    const mutation = withUserMutationPriority(async () => {
      // "Sign in" during a delete: the delete pauses background work, and
      // the reserve slot is there precisely so this doesn't wait it out.
      click = runInBackgroundLane(async () => "signed in", { kind: "interactive" });
      await gate.promise;
    });
    await expect(click).resolves.toBe("signed in");
    gate.release(); a.release(); b.release();
    await mutation;
    await Promise.all(heldWork);
  });

  it("bounds the queue wait itself, and puts a click ahead of queued prefetches", async () => {
    vi.useFakeTimers();
    try {
      const a = held(); const b = held(); const c = held();
      const heldWork = [
        runInBackgroundLane(() => a.promise, { deadlineMs: 600_000 }),
        runInBackgroundLane(() => b.promise, { deadlineMs: 600_000 }),
        runInBackgroundLane(() => c.promise, { kind: "interactive", deadlineMs: 600_000 }),
      ];
      const order: string[] = [];
      const prefetch = runInBackgroundLane(async () => { order.push("prefetch"); }, { queueTimeoutMs: 60_000 });
      const clickGate = held();
      const click = runInBackgroundLane(async () => { order.push("click"); await clickGate.promise; }, { kind: "interactive", queueTimeoutMs: 60_000, deadlineMs: 600_000 });
      // One slot frees: the click takes it, though the prefetch queued first.
      a.release();
      await vi.advanceTimersByTimeAsync(0);
      expect(order).toEqual(["click"]);

      // Nothing else frees, so the prefetch's wait ends in an error rather
      // than lasting until the session does.
      const prefetchFails = expect(prefetch).rejects.toMatchObject({ name: "RoomRequestTimeoutError" });
      await vi.advanceTimersByTimeAsync(60_000);
      await prefetchFails;
      expect(order).toEqual(["click"]);
      clickGate.release(); b.release(); c.release();
      await click;
      await Promise.all(heldWork);
    } finally { vi.useRealTimers(); }
  });

  it("rejects work whose signal aborted before it queued", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(runInBackgroundLane(async () => "never", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  });
});
