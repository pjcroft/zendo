import { describe, expect, it, vi } from "vitest";

// War Room (Tweak #35): beforeSendHeaders must call its callback even when
// the caller-token promise rejects. Electron sends nothing until the
// callback fires, so a rejected proof promise used to leave the request
// pending forever — a plugin bundle import through that path never
// settled, which wedged the app's plugin-frontend boot.
vi.mock("@cloudroom/config/caller-proof", () => ({
  CALLER_PROOF_STATUS_HEADER: "x-caller-proof-status",
  CALLER_PROOF_WAIT_MS: 5_000,
  CALLER_TOKEN_HEADER: "x-caller-token",
  DAEMON_CALLER_PROOF_PATH: "/caller-proofs",
  callerTokenFor: vi.fn(async () => {
    throw new Error("proof blew up");
  }),
  createCallerProofFetch:
    (fetchImpl: typeof fetch) =>
    (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
      fetchImpl(input, init),
  renewCallerToken: vi.fn(async () => null),
}));

import { createLocalCallerAuth } from "../src/local-caller-auth.js";

describe("createLocalCallerAuth beforeSendHeaders", () => {
  it("calls back with the untouched headers when the token promise rejects", async () => {
    const auth = createLocalCallerAuth({
      isAppWebContents: (id) => id === 1,
      localServerUrl: () => "http://127.0.0.1:39886",
      reloadAppWindows: vi.fn(),
    });
    // prepare() primes the origins, then its own token request rejects —
    // the same failure the header hook must survive per-request.
    await expect(
      auth.prepare("http://127.0.0.1:39886", "http://127.0.0.1:39886"),
    ).rejects.toThrow("proof blew up");

    const callback = vi.fn();
    auth.beforeSendHeaders(
      {
        frame: { parent: null },
        method: "GET",
        requestHeaders: { "x-keep": "1" },
        url: "http://127.0.0.1:39886/api/v1/plugins/provider-usage/assets/app.js?h=abc",
        webContentsId: 1,
      },
      callback,
    );
    await vi.waitFor(() => {
      expect(callback).toHaveBeenCalledTimes(1);
    });
    expect(callback).toHaveBeenCalledWith({
      requestHeaders: { "x-keep": "1" },
    });
  });
});
