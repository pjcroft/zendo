// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { humanizeRequest } from "@/lib/humanizer";
import { useHumanizeMessage } from "./useHumanizeMessage";

const toasts = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  mutationError: vi.fn(),
}));

vi.mock("@/components/ui/app-toast", () => ({
  appToast: { success: toasts.success, error: toasts.error },
}));
vi.mock("@/lib/mutation-errors", () => ({
  showMutationErrorToast: toasts.mutationError,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const TAPPED = "Here's a draft:\n\nHi — I hope this finds you well. ";

describe("useHumanizeMessage", () => {
  it("queues one message into the same thread, on the thread's own model", async () => {
    const mutate = vi.fn();
    const { result } = renderHook(() =>
      useHumanizeMessage({
        createQueuedMessage: { mutate },
        threadId: "thr_draft",
      }),
    );

    act(() => result.current({ messageText: TAPPED }));

    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    const [variables, options] = mutate.mock.calls[0] as [
      Record<string, unknown>,
      { onSuccess: () => void; onError: (error: unknown) => void },
    ];
    // Just the thread and the input. No model, reasoning level, or
    // permission mode, so the revision runs on whatever the chat runs.
    expect(Object.keys(variables).sort()).toEqual(["id", "input"]);
    expect(variables.id).toBe("thr_draft");
    expect(variables.input).toEqual(humanizeRequest(TAPPED));

    options.onSuccess();
    expect(toasts.success).toHaveBeenCalledWith("Humanize request sent");

    const error = new Error("Message is too long (41 KB).");
    options.onError(error);
    expect(toasts.mutationError).toHaveBeenCalledWith({
      error,
      fallbackMessage: "Humanize request was not sent",
      lifecycleOperation: "queue_message",
    });
  });

  it("does nothing before the thread has loaded", async () => {
    const mutate = vi.fn();
    const { result } = renderHook(() =>
      useHumanizeMessage({
        createQueuedMessage: { mutate },
        threadId: undefined,
      }),
    );

    act(() => result.current({ messageText: TAPPED }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(mutate).not.toHaveBeenCalled();
  });
});
