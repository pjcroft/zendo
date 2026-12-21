// @vitest-environment jsdom
// api.ts reaches cloud-mode, which binds window.fetch as it loads.

import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RoomHttpError } from "@cloudroom/sdk/browser";
import { HttpError } from "./api";
import {
  cloudReceiptFailure,
  isDefiniteRejection,
  getMutationErrorMessage,
  getMutationErrorMeta,
  shouldShowMutationErrorToast,
  showMutationErrorToast,
} from "./mutation-errors";

interface CapturedToastProps {
  description?: ReactNode;
  title: ReactNode;
  tone: string;
}

interface CapturedToastOptions {
  id: string;
}

interface SonnerCustomOptions {
  id?: string | number;
}

interface SonnerCustomToast {
  options: CapturedToastOptions;
  renderToast: (id: string | number) => ReactElement;
}

const mutationToastState = vi.hoisted(() => {
  const invocations: SonnerCustomToast[] = [];
  return {
    custom: vi.fn(
      (
        renderToast: (id: string | number) => ReactElement,
        options?: SonnerCustomOptions,
      ) => {
        const fallbackId = `toast-${invocations.length + 1}`;
        const id =
          typeof options?.id === "string" || typeof options?.id === "number"
            ? String(options.id)
            : fallbackId;
        const toast = {
          options: { id },
          renderToast,
        };
        invocations.push(toast);
        return id;
      },
    ),
    dismiss: vi.fn(),
    invocations,
  };
});

vi.mock("@cloudroom/shared-ui/lib/sonner", () => ({
  toast: {
    custom: mutationToastState.custom,
    dismiss: mutationToastState.dismiss,
  },
}));

function readLatestToastProps(): CapturedToastProps {
  const invocation = mutationToastState.invocations.at(-1);
  if (!invocation) {
    throw new Error("Expected mutation error toast invocation.");
  }
  const element = invocation.renderToast(invocation.options.id);
  if (!isValidElement<CapturedToastProps>(element)) {
    throw new Error("Expected app toast content element.");
  }
  return element.props;
}

afterEach(() => {
  mutationToastState.invocations.splice(0);
  mutationToastState.custom.mockClear();
  mutationToastState.dismiss.mockClear();
});

describe("isDefiniteRejection", () => {
  it.each([
    [new HttpError({ status: 400, message: "bad" }), true],
    [new HttpError({ status: 408, message: "timeout" }), false],
    [new HttpError({ status: 409, message: "uncertain", code: "cloudroom_command_failed" }), false],
    [new HttpError({ status: 502, message: "gateway" }), false],
    [new TypeError("Failed to fetch"), false],
  ])("%s -> %s", (error, expected) => {
    expect(isDefiniteRejection(error)).toBe(expected);
  });
});

describe("cloudReceiptFailure", () => {
  const body = (details?: unknown) => ({
    code: "cloudroom_command_failed",
    message: "The core reports failed or uncertain execution. Check the conversation before submitting again.",
    ...(details === undefined ? {} : { details }),
  });

  it("reads the receipt state and error from a command-failed HttpError", () => {
    const error = new HttpError({
      status: 409,
      message: "uncertain",
      code: "cloudroom_command_failed",
      body: body({ state: "unknown", error: "Claude: service stopped owned harness (exit code 143; diagnostic 201e1ffdab0b254c-1584)" }),
    });
    expect(cloudReceiptFailure(error)).toEqual({
      state: "unknown",
      error: "Claude: service stopped owned harness (exit code 143; diagnostic 201e1ffdab0b254c-1584)",
    });
  });

  it("reads a failed turn's error from a RoomHttpError", () => {
    const error = new RoomHttpError({
      status: 409,
      code: "cloudroom_command_failed",
      message: "uncertain",
      body: body({ state: "failed", error: "OpenCode failed the turn: Internal error: EHOSTUNREACH: Unable to connect." }),
    });
    expect(cloudReceiptFailure(error)).toEqual({
      state: "failed",
      error: "OpenCode failed the turn: Internal error: EHOSTUNREACH: Unable to connect.",
    });
  });

  it("keeps the state when the receipt carried no error text", () => {
    const error = new HttpError({
      status: 409,
      message: "uncertain",
      code: "cloudroom_command_failed",
      body: body({ state: "unknown_after_restart" }),
    });
    expect(cloudReceiptFailure(error)).toEqual({ state: "unknown_after_restart" });
  });

  it.each([
    ["a different code", new HttpError({ status: 409, message: "conflict", code: "request_conflict", body: body({ state: "failed", error: "x" }) })],
    ["no details (an older server)", new HttpError({ status: 409, message: "uncertain", code: "cloudroom_command_failed", body: body() })],
    ["an unrecognized state", new HttpError({ status: 409, message: "uncertain", code: "cloudroom_command_failed", body: body({ state: "bogus", error: "x" }) })],
    ["a plain error", new Error("boom")],
    ["a network error", new TypeError("Failed to fetch")],
  ])("returns undefined for %s", (_name, error) => {
    expect(cloudReceiptFailure(error)).toBeUndefined();
  });
});

describe("getMutationErrorMeta", () => {
  it("reads supported fields from mutation meta", () => {
    expect(
      getMutationErrorMeta({
        errorMessage: " Failed to update thread. ",
        lifecycleOperation: "send_message",
        showErrorToast: false,
      }),
    ).toEqual({
      errorMessage: "Failed to update thread.",
      lifecycleOperation: "send_message",
      showErrorToast: false,
    });
  });

  it("ignores unsupported meta shapes", () => {
    expect(
      getMutationErrorMeta({
        errorMessage: 123,
        lifecycleOperation: "nope",
        showErrorToast: "nope",
      }),
    ).toEqual({});
    expect(getMutationErrorMeta(undefined)).toEqual({});
  });

  it("uses lifecycle error descriptions before raw server messages", () => {
    const lifecycleError = new HttpError({
      body: {
        code: "thread_not_writable",
        message: "Thread is not active",
        details: {
          archivedAt: null,
          reason: "not_started",
          threadStatus: "starting",
        },
      },
      code: "thread_not_writable",
      message: "Thread is not active",
      status: 409,
    });

    expect(
      getMutationErrorMessage({
        error: lifecycleError,
        fallbackMessage: "Failed to send message.",
        lifecycleOperation: "send_message",
      }),
    ).toBe("Failed to send message. The thread is still starting.");
  });
});

describe("getMutationErrorMessage", () => {
  it("uses explicit server messages before falling back to normalized transport messages", () => {
    const contractError = new HttpError({
      body: {
        code: "invalid_request",
        message: "Environment unavailable",
      },
      code: "invalid_request",
      message: "Environment unavailable",
      status: 409,
    });

    expect(
      getMutationErrorMessage({
        error: contractError,
        fallbackMessage: "Request failed.",
      }),
    ).toBe("Environment unavailable");
    expect(
      getMutationErrorMessage({
        error: new TypeError("Failed to fetch"),
        fallbackMessage: "Request failed.",
      }),
    ).toBe(
      "Could not reach the server. Check that it is running and try again.",
    );

    const fallbackHttpError = new HttpError({
      code: "invalid_request",
      message: "Commit failed",
      status: 409,
    });

    expect(
      getMutationErrorMessage({
        error: fallbackHttpError,
        fallbackMessage: "Request failed.",
      }),
    ).toBe("Commit failed");
  });

  it("tweak #22: logs the original error when a failure maps to the generic transport message", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    try {
      expect(
        getMutationErrorMessage({
          error: new TypeError("Failed to fetch"),
          fallbackMessage: "Request failed.",
        }),
      ).toBe(
        "Could not reach the server. Check that it is running and try again.",
      );
      expect(consoleError).toHaveBeenCalledWith(
        "[warroom] mutation failed with a network transport error",
        expect.objectContaining({
          fallbackMessage: "Request failed.",
          name: "TypeError",
          message: "Failed to fetch",
        }),
      );
      consoleError.mockClear();
      // A failure with its own message is not logged as a transport error.
      getMutationErrorMessage({
        error: new HttpError({
          code: "invalid_request",
          message: "Commit failed",
          status: 409,
        }),
        fallbackMessage: "Request failed.",
      });
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });
});

describe("getMutationErrorMessage sign-in failures", () => {
  const message = (error: unknown) =>
    getMutationErrorMessage({ error, fallbackMessage: "Request failed." });

  it("names the provider behind a 502 ai_service_auth_required instead of its raw text", () => {
    expect(
      message(
        new HttpError({
          status: 502,
          code: "ai_service_auth_required",
          message:
            "Codex auth file not found at /home/x/.codex/auth.json. Connect Codex in Settings → Agents → Harness.",
          body: {
            code: "ai_service_auth_required",
            message:
              "Codex auth file not found at /home/x/.codex/auth.json. Connect Codex in Settings → Agents → Harness.",
            details: { serviceId: "codex" },
          },
        }),
      ),
    ).toBe(
      "Codex needs sign-in. Connect it in Settings → Agents, then try again.",
    );
    expect(
      message(
        new RoomHttpError({
          status: 502,
          code: "ai_service_auth_required",
          message: "Claude Code is not logged in",
          body: {
            code: "ai_service_auth_required",
            message: "Claude Code is not logged in",
            details: { serviceId: "claude-code" },
          },
        }),
      ),
    ).toBe(
      "Claude Code needs sign-in. Connect it in Settings → Agents, then try again.",
    );
  });

  it("turns a bare 401 into sign-in words, never a server that's down", () => {
    for (const error of [
      new HttpError({ status: 401, code: "unauthorized", message: "Unauthorized" }),
      new HttpError({ status: 401, message: "Unauthorized" }),
      new HttpError({ status: 403, code: "desktop_signed_out", message: "Signed out" }),
    ]) {
      expect(message(error)).toBe(
        "Sign-in is needed. Sign in again, then try again.",
      );
    }
  });

  it("keeps guidance the server already wrote well, and real 401/403 messages", () => {
    // The voice-transcription guidance carries no service id.
    expect(
      message(
        new HttpError({
          status: 502,
          code: "ai_service_auth_required",
          message:
            "Sign in to Cloudroom for built-in voice transcription, or connect Codex in Settings → Agents → Harness.",
        }),
      ),
    ).toContain("built-in voice transcription");
    // Not sign-in at all: calling these a login problem would be its own mislabel.
    expect(
      message(
        new HttpError({
          status: 403,
          code: "thread_access",
          message: "That thread belongs to another project.",
        }),
      ),
    ).toBe("That thread belongs to another project.");
    expect(
      message(
        new HttpError({
          status: 401,
          message: "missing or invalid plugin token",
        }),
      ),
    ).toBe("missing or invalid plugin token");
  });
});

describe("shouldShowMutationErrorToast", () => {
  it("suppresses abort-like errors", () => {
    expect(
      shouldShowMutationErrorToast(
        new DOMException("The operation was aborted.", "AbortError"),
      ),
    ).toBe(false);
    expect(shouldShowMutationErrorToast({ name: "AbortError" })).toBe(false);
  });
});

describe("showMutationErrorToast", () => {
  it("splits the generic mutation fallback into title and description", () => {
    showMutationErrorToast({
      error: {},
      fallbackMessage: "Request failed.",
    });

    const props = readLatestToastProps();
    expect(props.tone).toBe("error");
    expect(props.title).toBe("Request failed");
    expect(props.description).toBe("Please try again");
  });

  it("keeps the submission context in the title and the server explanation in the body", () => {
    showMutationErrorToast({
      error: new Error(
        "The selected workspace is unavailable. Choose another workspace and try again.",
      ),
      fallbackMessage: "Failed to create thread.",
      lifecycleOperation: "create_thread",
    });
    expect(readLatestToastProps()).toMatchObject({
      title: "Failed to create thread",
      description:
        "The selected workspace is unavailable. Choose another workspace and try again",
    });
  });

  it("keeps structured lifecycle titles separate from their explanation", () => {
    showMutationErrorToast({
      error: new HttpError({
        body: {
          code: "thread_not_writable",
          message: "Thread is not active",
          details: {
            archivedAt: null,
            reason: "not_started",
            threadStatus: "starting",
          },
        },
        code: "thread_not_writable",
        message: "Thread is not active",
        status: 409,
      }),
      fallbackMessage: "Failed to send message.",
      lifecycleOperation: "send_message",
    });
    expect(readLatestToastProps()).toMatchObject({
      title: "Failed to send message",
      description: "The thread is still starting.",
    });
  });

  it("strips trailing periods from fallback toast titles", () => {
    showMutationErrorToast({
      error: {},
      fallbackMessage: "Failed to update thread.",
    });

    const props = readLatestToastProps();
    expect(props.tone).toBe("error");
    expect(props.title).toBe("Failed to update thread");
    expect(props.description).toBeUndefined();
  });
});
