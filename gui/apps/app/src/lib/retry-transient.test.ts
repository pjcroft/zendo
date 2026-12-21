import { afterEach, describe, expect, it, vi } from "vitest";
import { retryTransient } from "./retry-transient";

// War Room tweak #27: the transport budget. A raw TypeError (the fetch
// never reached the server) may ride more attempts than the default
// budget when the caller opts in; HTTP-shaped errors keep the default
// budget, and non-retryable errors still throw on the first failure.
describe("retryTransient transport budget (tweak #27)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("rides a transport failure past the default budget when opted in", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const run = vi.fn(async () => {
      calls += 1;
      if (calls < 5) throw new TypeError("Failed to fetch");
      return "ok";
    });
    const promise = retryTransient(run, 3, undefined, {
      transportAttempts: 6,
    });
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe("ok");
    expect(run).toHaveBeenCalledTimes(5);
  });

  it("keeps the default budget for a transport failure without the opt-in", async () => {
    vi.useFakeTimers();
    const run = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const promise = retryTransient(run, 3);
    const assertion = expect(promise).rejects.toBeInstanceOf(TypeError);
    await vi.runAllTimersAsync();
    await assertion;
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("does not extend the budget for HTTP errors", async () => {
    vi.useFakeTimers();
    const run = vi.fn(async () => {
      throw Object.assign(new Error("Service unavailable"), {
        status: 503,
      });
    });
    const promise = retryTransient(run, 3, undefined, {
      transportAttempts: 6,
    });
    const assertion = expect(promise).rejects.toThrow("Service unavailable");
    await vi.runAllTimersAsync();
    await assertion;
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("still refuses non-retryable errors on the first attempt", async () => {
    const run = vi.fn(async () => {
      throw Object.assign(new Error("Nope"), { status: 400 });
    });
    await expect(
      retryTransient(run, 3, undefined, { transportAttempts: 6 }),
    ).rejects.toThrow("Nope");
    expect(run).toHaveBeenCalledTimes(1);
  });
});

// War Room (Item 0): not every transport failure is a TypeError by the
// time it reaches the retry. The SDK re-wraps ECONNREFUSED into a plain
// Error, WebKit phrases fetch failures differently, and the SDK deadline
// surfaces as RoomRequestTimeoutError — all of them mean "no answer from
// the server" and must ride the same budget, while an error carrying an
// HTTP status is the server answering and is never reclassified.
describe("retryTransient transport shapes (Item 0)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("rides the SDK's re-wrapped connection error past the default budget", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const run = vi.fn(async () => {
      calls += 1;
      if (calls < 5) {
        throw new Error(
          "Cannot connect to Cloudroom server. Ensure it is running and ROOM_SERVER_URL is correct.",
          { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) },
        );
      }
      return "ok";
    });
    const promise = retryTransient(run, 3, undefined, {
      transportAttempts: 6,
    });
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe("ok");
    expect(run).toHaveBeenCalledTimes(5);
  });

  it("retries a plain Error whose message is a network failure", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const run = vi.fn(async () => {
      calls += 1;
      if (calls < 3) throw new Error("Load failed");
      return "ok";
    });
    const promise = retryTransient(run, 3);
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe("ok");
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("retries a RoomRequestTimeoutError", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const run = vi.fn(async () => {
      calls += 1;
      if (calls < 2) {
        const error = new Error("Cloudroom request timed out after 75 seconds.");
        error.name = "RoomRequestTimeoutError";
        throw error;
      }
      return "ok";
    });
    const promise = retryTransient(run, 3);
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe("ok");
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("never reclassifies an error carrying an HTTP status as transport", async () => {
    const run = vi.fn(async () => {
      throw Object.assign(new Error("Failed to fetch"), { status: 400 });
    });
    await expect(
      retryTransient(run, 3, undefined, { transportAttempts: 6 }),
    ).rejects.toThrow("Failed to fetch");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("does not retry a status-less error that is not a transport failure", async () => {
    const run = vi.fn(async () => {
      throw new Error("validation exploded");
    });
    await expect(retryTransient(run, 3)).rejects.toThrow(
      "validation exploded",
    );
    expect(run).toHaveBeenCalledTimes(1);
  });
});

// War Room (F4): a request timeout may ride the transport budget like
// any other transport failure, but each timed-out attempt can take the
// SDK's full deadline — so a caller can cap timeout retries (the create
// path caps at one) without shrinking the budget for fast failures.
describe("retryTransient timeout retry cap (F4)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const timeoutError = () => {
    const error = new Error("Cloudroom request timed out after 75 seconds.");
    error.name = "RoomRequestTimeoutError";
    return error;
  };

  it("allows at most one retry after a timeout when capped", async () => {
    vi.useFakeTimers();
    const run = vi.fn(async () => {
      throw timeoutError();
    });
    const promise = retryTransient(run, 3, undefined, {
      transportAttempts: 6,
      timeoutRetries: 1,
    });
    const assertion = expect(promise).rejects.toThrow("timed out");
    await vi.runAllTimersAsync();
    await assertion;
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("resolves when the one timeout retry lands", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const run = vi.fn(async () => {
      calls += 1;
      if (calls < 2) throw timeoutError();
      return "ok";
    });
    const promise = retryTransient(run, 3, undefined, {
      transportAttempts: 6,
      timeoutRetries: 1,
    });
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe("ok");
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("still rides the full transport budget for fast failures beside a timeout", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const run = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw timeoutError();
      if (calls < 5) throw new TypeError("Failed to fetch");
      return "ok";
    });
    const promise = retryTransient(run, 3, undefined, {
      transportAttempts: 6,
      timeoutRetries: 1,
    });
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe("ok");
    expect(run).toHaveBeenCalledTimes(5);
  });

  it("without the cap, timeouts ride the whole transport budget as before", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const run = vi.fn(async () => {
      calls += 1;
      if (calls < 4) throw timeoutError();
      return "ok";
    });
    const promise = retryTransient(run, 3, undefined, {
      transportAttempts: 6,
    });
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe("ok");
    expect(run).toHaveBeenCalledTimes(4);
  });
});
