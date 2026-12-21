import { describe, expect, it, vi } from "vitest";

// War Room (Tweak #36): two hardening cases around createLocalCallerAuth.
// (L4) Electron's beforeSendHeaders callback must fire exactly once per
// request — if the callback itself throws inside the token promise's .then,
// the .catch fallback must not invoke it a second time.
// (L5) The fire-and-forget token renewal in completed() must swallow a
// rejecting renewCallerToken instead of surfacing an unhandled rejection.
vi.mock("@cloudroom/config/caller-proof", () => ({
  CALLER_PROOF_STATUS_HEADER: "x-caller-proof-status",
  CALLER_PROOF_WAIT_MS: 5_000,
  CALLER_TOKEN_HEADER: "x-caller-token",
  DAEMON_CALLER_PROOF_PATH: "/caller-proofs",
  callerTokenFor: vi.fn(async () => "tok-1"),
  createCallerProofFetch:
    (fetchImpl: typeof fetch) =>
    (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
      fetchImpl(input, init),
  renewCallerToken: vi.fn(async () => {
    throw new Error("renew blew up");
  }),
}));

import { createLocalCallerAuth } from "../src/local-caller-auth.js";

const SERVER = "http://127.0.0.1:39886";

function makeAuth() {
  return createLocalCallerAuth({
    isAppWebContents: (id) => id === 1,
    localServerUrl: () => SERVER,
    reloadAppWindows: vi.fn(),
  });
}

async function flushAsyncWork(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("createLocalCallerAuth callback guard", () => {
  it("invokes the beforeSendHeaders callback exactly once even when it throws", async () => {
    const auth = makeAuth();
    await auth.prepare(SERVER, SERVER);

    const callback = vi.fn(() => {
      throw new Error("electron exploded");
    });
    auth.beforeSendHeaders(
      {
        frame: { parent: null },
        method: "GET",
        requestHeaders: { "x-keep": "1" },
        url: `${SERVER}/api/v1/plugins`,
        webContentsId: 1,
      },
      callback,
    );
    await flushAsyncWork();
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith({
      requestHeaders: { "x-keep": "1", "x-caller-token": "tok-1" },
    });
  });

  it("swallows a rejecting token renewal in completed()", async () => {
    const auth = makeAuth();
    await auth.prepare(SERVER, SERVER);

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      auth.completed({
        statusCode: 401,
        responseHeaders: { "x-caller-proof-status": ["invalid"] },
        url: `${SERVER}/api/v1/plugins`,
        webContentsId: 1,
        frame: null,
      });
      await flushAsyncWork();
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
    expect(unhandled).toEqual([]);
  });
});
