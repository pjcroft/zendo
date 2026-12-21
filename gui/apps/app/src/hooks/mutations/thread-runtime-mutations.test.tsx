// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ThreadQueuedMessage } from "@cloudroom/domain";
import type {
  ExistingThreadExecutionInputSources,
  ThreadResponse,
  ThreadTimelineResponse,
} from "@cloudroom/server-contract";
import { createDeferredPromise } from "@cloudroom/test-helpers";
import { makeThreadQueuedMessage as makeThreadQueuedMessageFixture } from "@cloudroom/test-helpers/domain-fixtures";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoomHttpError, sdk } from "@/lib/sdk";
import { wsManager } from "@/lib/ws";
import { createQueryClientTestHarness } from "@/test/queryClientTestHarness";
import {
  makeThreadResponse as makeThreadResponseFixture,
  makeThreadTimelineResponse,
} from "@/test/fixtures/thread-responses";
import {
  threadQueryKey,
  threadQueuedMessagesQueryKey,
  threadTimelineQueryKey,
} from "../queries/query-keys";
import {
  useCancelThreadPlan,
  useClearThreadGoal,
  useCreateThread,
  useCreateThreadQueuedMessage,
  useDeleteThreadQueuedMessage,
  useEditThreadMessage,
  useSendThreadQueuedMessage,
  useSendThreadMessage,
} from "./thread-runtime-mutations";

vi.mock("@/lib/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sdk")>();
  return {
    ...actual,
    sdk: {
      threads: {
        cancelPlan: vi.fn(),
        clearGoal: vi.fn(),
        editMessage: vi.fn(),
        queuedMessages: {
          create: vi.fn(),
          delete: vi.fn(),
          list: vi.fn(),
          send: vi.fn(),
        },
        send: vi.fn(),
        spawn: vi.fn(),
      },
    },
  };
});

vi.mock("@/lib/ws", () => ({
  wsManager: {
    getConnectionState: vi.fn(() => "connected"),
  },
}));

function makeQueuedMessage(
  message: Partial<ThreadQueuedMessage> = {},
): ThreadQueuedMessage {
  return makeThreadQueuedMessageFixture({
    id: "qmsg-1",
    threadId: "thread-1",
    model: "codex-test",
    createdAt: 1,
    updatedAt: 1,
    ...message,
  });
}

function makeThreadResponse(
  thread: Partial<ThreadResponse> = {},
): ThreadResponse {
  return makeThreadResponseFixture({
    id: "thread-1",
    projectId: "project-1",
    createdAt: 1,
    status: "pending",
    updatedAt: 1,
    lastReadAt: null,
    latestAttentionAt: 1,
    environmentId: null,
    runtime: {
      displayStatus: "pending",
      hostReconnectGraceExpiresAt: null,
    },
    canSpawnChild: false,
    queuedMessageCount: 1,
    ...thread,
  });
}

function makeBannerTimeline(): ThreadTimelineResponse {
  return makeThreadTimelineResponse({
    activePromptMode: {
      mode: "plan",
      providerId: "codex",
      prompt: "Plan the work",
    },
    goal: {
      sourceSeq: 1,
      updatedAt: 100,
      objective: "Finish the work",
      status: "active",
      tokenBudget: null,
      tokensUsed: 100,
      timeUsedSeconds: 10,
    },
  });
}

const executionInputSources = {
  model: "explicit",
  serviceTier: "client-preference",
  reasoningLevel: "explicit",
  permissionMode: "client-preference",
} satisfies ExistingThreadExecutionInputSources;

beforeEach(() => {
  vi.mocked(wsManager.getConnectionState).mockReturnValue("connected");
  vi.mocked(sdk.threads.cancelPlan).mockResolvedValue({ ok: true });
  vi.mocked(sdk.threads.clearGoal).mockResolvedValue({ ok: true });
  vi.mocked(sdk.threads.editMessage).mockResolvedValue({
    ok: true,
    operationId: "edit-op-1",
    requestSequence: 42,
  });
  vi.mocked(sdk.threads.send).mockResolvedValue({
    ok: true,
    delivery: "sent",
  });
  vi.mocked(sdk.threads.spawn).mockResolvedValue(makeThreadResponse());
  vi.mocked(sdk.threads.queuedMessages.create).mockResolvedValue(
    makeQueuedMessage(),
  );
  vi.mocked(sdk.threads.queuedMessages.delete).mockResolvedValue({ ok: true });
  vi.mocked(sdk.threads.queuedMessages.list).mockResolvedValue([
    makeQueuedMessage(),
  ]);
  vi.mocked(sdk.threads.queuedMessages.send).mockResolvedValue({
    ok: true,
    delivery: "sent",
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("thread runtime mutations", () => {
  it("prefetches queued message detail as soon as a queued thread is created", async () => {
    const { queryClient, wrapper } = createQueryClientTestHarness();
    const { result } = renderHook(() => useCreateThread(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({
        projectId: "project-1",
        environment: { type: "project-default" },
        input: [{ type: "text", text: "Queued work", mentions: [] }],
      });
    });

    await waitFor(() =>
      expect(sdk.threads.queuedMessages.list).toHaveBeenCalledWith(
        expect.objectContaining({ threadId: "thread-1" }),
      ),
    );
    expect(
      queryClient.getQueryData(threadQueuedMessagesQueryKey("thread-1")),
    ).toEqual([makeQueuedMessage()]);
  });

  it("reruns a plain create the server refused while its machine was not connected, but not a fork (#2733)", async () => {
    const body = {
      code: "host_unavailable",
      message: "Windows PC is not connected (its daemon is reconnecting).",
      retryable: true,
    };
    const refusal = new RoomHttpError({ ...body, body, status: 502 });
    vi.mocked(sdk.threads.spawn).mockRejectedValueOnce(refusal);
    const { wrapper } = createQueryClientTestHarness();
    const { result } = renderHook(() => useCreateThread(), { wrapper });
    const request = {
      projectId: "project-1",
      environment: { type: "project-default" as const },
      input: [{ type: "text" as const, text: "Work", mentions: [] }],
    };

    await act(async () => {
      await result.current.mutateAsync(request);
    });
    expect(sdk.threads.spawn).toHaveBeenCalledTimes(2);

    vi.mocked(sdk.threads.spawn).mockRejectedValueOnce(refusal);
    await act(async () => {
      await expect(
        result.current.mutateAsync({
          ...request,
          originKind: "fork",
          sourceThreadId: "thread-source",
        }),
      ).rejects.toBe(refusal);
    });
    expect(sdk.threads.spawn).toHaveBeenCalledTimes(3);
  });

  it("retries a plain create through a dropped request, re-sending one minted request ID (Item 0)", async () => {
    // War Room (Item 0): a create with no caller request ID — the
    // "Continue in another harness" shape — used to fail on the first
    // transport failure. It now mints a request ID for the mutation, so
    // the retry is idempotent server-side and rides the transport budget.
    vi.mocked(sdk.threads.spawn)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue(makeThreadResponse());
    const { wrapper } = createQueryClientTestHarness();
    const { result } = renderHook(() => useCreateThread(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({
        projectId: "project-1",
        environment: { type: "project-default" },
        input: [{ type: "text", text: "Continue here", mentions: [] }],
      });
    });

    expect(sdk.threads.spawn).toHaveBeenCalledTimes(2);
    const firstRequest = vi.mocked(sdk.threads.spawn).mock.calls[0]?.[0];
    const retryRequest = vi.mocked(sdk.threads.spawn).mock.calls[1]?.[0];
    expect(firstRequest?.requestId).toEqual(expect.any(String));
    expect(retryRequest?.requestId).toBe(firstRequest?.requestId);
  });

  it("treats an empty-string request ID as no ID and mints one (F5)", async () => {
    // War Room (F5): the old `??` minting let an empty-string request ID
    // fall through to the no-retry path (a falsy ID meant no dedupe and
    // no transport budget). With `||`, an empty string mints like a
    // missing ID, so the create retries idempotently.
    vi.mocked(sdk.threads.spawn)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue(makeThreadResponse());
    const { wrapper } = createQueryClientTestHarness();
    const { result } = renderHook(() => useCreateThread(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({
        projectId: "project-1",
        environment: { type: "project-default" },
        input: [{ type: "text", text: "Continue here", mentions: [] }],
        requestId: "",
      });
    });

    expect(sdk.threads.spawn).toHaveBeenCalledTimes(2);
    const firstRequest = vi.mocked(sdk.threads.spawn).mock.calls[0]?.[0];
    expect(firstRequest?.requestId).toEqual(expect.any(String));
    expect(firstRequest?.requestId).not.toBe("");
  });

  it("does not retry a create the server refused with a validation error (Item 0)", async () => {
    const body = {
      code: "invalid_request",
      message: "Unknown provider.",
      retryable: false,
    };
    const refusal = new RoomHttpError({ ...body, body, status: 400 });
    vi.mocked(sdk.threads.spawn).mockRejectedValue(refusal);
    const { wrapper } = createQueryClientTestHarness();
    const { result } = renderHook(() => useCreateThread(), { wrapper });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          projectId: "project-1",
          environment: { type: "project-default" },
          input: [{ type: "text", text: "Work", mentions: [] }],
        }),
      ).rejects.toBe(refusal);
    });
    expect(sdk.threads.spawn).toHaveBeenCalledTimes(1);
  });

  it("does not retry a fork without a request ID, even on a transport failure (Item 0)", async () => {
    vi.mocked(sdk.threads.spawn).mockRejectedValue(
      new TypeError("Failed to fetch"),
    );
    const { wrapper } = createQueryClientTestHarness();
    const { result } = renderHook(() => useCreateThread(), { wrapper });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          projectId: "project-1",
          environment: { type: "project-default" },
          input: [{ type: "text", text: "Fork", mentions: [] }],
          originKind: "fork",
          sourceThreadId: "thread-source",
        }),
      ).rejects.toBeInstanceOf(TypeError);
    });
    expect(sdk.threads.spawn).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sdk.threads.spawn).mock.calls[0]?.[0].requestId).toBe(
      undefined,
    );
  });

  it("keeps the existing timeline while an edit is pending and lets connected realtime own success", async () => {
    const { queryClient, wrapper } = createQueryClientTestHarness();
    const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries");
    const edit = createDeferredPromise<{
      ok: true;
      operationId: string;
      requestSequence: number;
    }>();
    vi.mocked(sdk.threads.editMessage).mockReturnValueOnce(edit.promise);
    const timeline = makeBannerTimeline();
    queryClient.setQueryData(threadTimelineQueryKey("thread-1"), timeline);
    const { result } = renderHook(() => useEditThreadMessage(), {
      wrapper,
    });

    let editPromise!: Promise<unknown>;
    act(() => {
      editPromise = result.current.mutateAsync({
        id: "thread-1",
        operationId: "edit-op-1",
        expectedRequestSequence: 41,
        input: [{ type: "text", text: "Replacement", mentions: [] }],
      });
    });
    await waitFor(() => expect(sdk.threads.editMessage).toHaveBeenCalledOnce());
    expect(queryClient.getQueryData(threadTimelineQueryKey("thread-1"))).toBe(
      timeline,
    );
    expect(invalidateQueries).not.toHaveBeenCalled();

    edit.resolve({
      ok: true,
      operationId: "edit-op-1",
      requestSequence: 42,
    });
    await act(async () => {
      await editPromise;
    });
    expect(invalidateQueries).not.toHaveBeenCalled();
  });

  it("invalidates rewritten history after edit success when realtime is disconnected", async () => {
    vi.mocked(wsManager.getConnectionState).mockReturnValue("reconnecting");
    const { queryClient, wrapper } = createQueryClientTestHarness();
    const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useEditThreadMessage(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({
        id: "thread-1",
        operationId: "edit-op-disconnected",
        expectedRequestSequence: 41,
        input: [{ type: "text", text: "Replacement", mentions: [] }],
      });
    });

    expect(invalidateQueries).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: threadTimelineQueryKey("thread-1") }),
    );
  });

  it.each([
    ["Plan", useCancelThreadPlan, () => sdk.threads.cancelPlan],
    ["Goal", useClearThreadGoal, () => sdk.threads.clearGoal],
  ] as const)(
    "invalidates persisted banner state only after successful %s cancellation",
    async (_label, useMutationHook, getSdkMethod) => {
      const { queryClient, wrapper } = createQueryClientTestHarness();
      const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries");
      const cancellation = createDeferredPromise<{ ok: true }>();
      vi.mocked(getSdkMethod()).mockReturnValueOnce(cancellation.promise);
      queryClient.setQueryData(
        threadTimelineQueryKey("thread-1"),
        makeBannerTimeline(),
      );
      const { result } = renderHook(() => useMutationHook(), { wrapper });

      let cancellationPromise!: Promise<unknown>;
      act(() => {
        cancellationPromise = result.current.mutateAsync("thread-1");
      });
      await waitFor(() => expect(getSdkMethod()).toHaveBeenCalledOnce());
      expect(
        queryClient.getQueryData<ThreadTimelineResponse>(
          threadTimelineQueryKey("thread-1"),
        ),
      ).toMatchObject({
        activePromptMode: { mode: "plan" },
        goal: { status: "active" },
      });

      cancellation.resolve({ ok: true });
      await act(async () => {
        await cancellationPromise;
      });
      expect(getSdkMethod()).toHaveBeenCalledWith({ threadId: "thread-1" });
      expect(invalidateQueries).toHaveBeenCalled();
      const timelineAfterSuccess =
        queryClient.getQueryData<ThreadTimelineResponse>(
          threadTimelineQueryKey("thread-1"),
        );
      if (_label === "Plan") {
        expect(timelineAfterSuccess?.activePromptMode).toBeNull();
        expect(timelineAfterSuccess?.goal).toMatchObject({ status: "active" });
      } else {
        expect(timelineAfterSuccess?.activePromptMode).toMatchObject({
          mode: "plan",
        });
        expect(timelineAfterSuccess?.goal).toBeNull();
      }

      invalidateQueries.mockClear();
      queryClient.setQueryData(
        threadTimelineQueryKey("thread-1"),
        makeBannerTimeline(),
      );
      vi.mocked(getSdkMethod()).mockRejectedValueOnce(
        new Error("provider rejected cancellation"),
      );
      await act(async () => {
        await expect(result.current.mutateAsync("thread-1")).rejects.toThrow(
          "provider rejected cancellation",
        );
      });
      expect(invalidateQueries).not.toHaveBeenCalled();
      expect(
        queryClient.getQueryData<ThreadTimelineResponse>(
          threadTimelineQueryKey("thread-1"),
        ),
      ).toMatchObject({
        activePromptMode: { mode: "plan" },
        goal: { status: "active" },
      });
    },
  );

  it("forwards execution input sources when sending a thread message", async () => {
    const { wrapper } = createQueryClientTestHarness();
    const { result } = renderHook(() => useSendThreadMessage(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({
        id: "thread-1",
        mode: "auto",
        input: [{ type: "text", text: "Run this", mentions: [] }],
        executionInputSources,
      });
    });

    expect(sdk.threads.send).toHaveBeenCalledWith(
      expect.objectContaining({
        executionInputSources,
        threadId: "thread-1",
      }),
    );
  });

  it("returns the server's delivery so a queued message is not treated as a started turn", async () => {
    vi.mocked(sdk.threads.send).mockResolvedValue({
      ok: true,
      delivery: "queued",
      queuedMessage: makeQueuedMessage({
        waitingOn: { kind: "interaction" },
      }),
    });
    const { wrapper } = createQueryClientTestHarness();
    const { result } = renderHook(() => useSendThreadMessage(), { wrapper });

    let sendResult: Awaited<ReturnType<typeof result.current.mutateAsync>> = {
      ok: true,
      delivery: "sent",
    };
    await act(async () => {
      sendResult = await result.current.mutateAsync({
        id: "thread-1",
        mode: "steer-if-active",
        input: [{ type: "text", text: "worker report", mentions: [] }],
      });
    });

    expect(sendResult).toEqual({
      ok: true,
      delivery: "queued",
      queuedMessage: makeQueuedMessage({
        waitingOn: { kind: "interaction" },
      }),
    });
  });

  it("rides out transport failures on a request-ID send, reusing the same request ID (tweak #29)", async () => {
    vi.useFakeTimers();
    try {
      const send = vi.mocked(sdk.threads.send);
      send
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValue({ ok: true, delivery: "sent" });
      const { wrapper } = createQueryClientTestHarness();
      const { result } = renderHook(() => useSendThreadMessage(), { wrapper });

      await act(async () => {
        const promise = result.current.mutateAsync({
          id: "thread-1",
          mode: "queue-if-active",
          requestId: "request-29",
          input: [{ type: "text", text: "Hello", mentions: [] }],
        });
        void promise.catch(() => {});
        await vi.runAllTimersAsync();
        await expect(promise).resolves.toEqual({
          ok: true,
          delivery: "sent",
        });
      });

      expect(send).toHaveBeenCalledTimes(3);
      for (const call of send.mock.calls) {
        expect(call[0]).toMatchObject({
          requestId: "request-29",
          threadId: "thread-1",
        });
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not retry a send that carries no request ID (tweak #29)", async () => {
    const send = vi.mocked(sdk.threads.send);
    send.mockRejectedValue(new TypeError("Failed to fetch"));
    const { wrapper } = createQueryClientTestHarness();
    const { result } = renderHook(() => useSendThreadMessage(), { wrapper });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          id: "thread-1",
          mode: "queue-if-active",
          input: [{ type: "text", text: "Hello", mentions: [] }],
        }),
      ).rejects.toBeInstanceOf(TypeError);
    });

    expect(send).toHaveBeenCalledTimes(1);
  });

  it("restores a queued-row steer when provisioning keeps it queued", async () => {
    const queuedMessage = makeQueuedMessage({
      waitingOn: { kind: "thread-busy" },
    });
    const provisioningQueuedMessage = makeQueuedMessage({
      waitingOn: { kind: "provisioning" },
      updatedAt: 2,
    });
    vi.mocked(sdk.threads.queuedMessages.send).mockResolvedValue({
      ok: true,
      delivery: "queued",
      queuedMessage: provisioningQueuedMessage,
    });
    const { queryClient, wrapper } = createQueryClientTestHarness();
    queryClient.setQueryData(threadQueuedMessagesQueryKey("thread-1"), [
      queuedMessage,
    ]);
    queryClient.setQueryData(
      threadQueryKey("thread-1"),
      makeThreadResponse({
        status: "starting",
        runtime: {
          displayStatus: "provisioning",
          hostReconnectGraceExpiresAt: null,
        },
      }),
    );
    queryClient.setQueryData(
      threadTimelineQueryKey("thread-1"),
      makeBannerTimeline(),
    );
    const { result } = renderHook(() => useSendThreadQueuedMessage(), {
      wrapper,
    });

    await act(async () => {
      await result.current.mutateAsync({
        id: "thread-1",
        mode: "steer",
        queuedMessageId: queuedMessage.id,
      });
    });

    expect(
      queryClient.getQueryData(threadQueuedMessagesQueryKey("thread-1")),
    ).toEqual([provisioningQueuedMessage]);
    expect(
      queryClient.getQueryData<ThreadTimelineResponse>(
        threadTimelineQueryKey("thread-1"),
      )?.rows,
    ).toEqual([]);
  });

  it("forwards execution input sources and sender thread when queueing a message", async () => {
    const { wrapper } = createQueryClientTestHarness();
    const { result } = renderHook(() => useCreateThreadQueuedMessage(), {
      wrapper,
    });

    await act(async () => {
      await result.current.mutateAsync({
        id: "thread-1",
        input: [{ type: "text", text: "Queue this", mentions: [] }],
        senderThreadId: "thread-source",
        executionInputSources,
      });
    });

    expect(sdk.threads.queuedMessages.create).toHaveBeenCalledWith(
      expect.objectContaining({
        executionInputSources,
        senderThreadId: "thread-source",
        threadId: "thread-1",
      }),
    );
  });

  it("keeps an optimistically deleted queued message removed when the server says it is already gone", async () => {
    const { queryClient, wrapper } = createQueryClientTestHarness();
    queryClient.setQueryData(threadQueuedMessagesQueryKey("thread-1"), [
      makeQueuedMessage({ id: "qmsg-1" }),
      makeQueuedMessage({ id: "qmsg-2" }),
    ]);
    vi.mocked(sdk.threads.queuedMessages.delete).mockRejectedValue(
      new RoomHttpError({
        status: 404,
        code: "invalid_request",
        message: "Queued message not found",
        body: {
          code: "invalid_request",
          message: "Queued message not found",
        },
      }),
    );
    const { result } = renderHook(() => useDeleteThreadQueuedMessage(), {
      wrapper,
    });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          id: "thread-1",
          queuedMessageId: "qmsg-1",
        }),
      ).resolves.toBeUndefined();
    });

    expect(
      queryClient
        .getQueryData<ThreadQueuedMessage[]>(
          threadQueuedMessagesQueryKey("thread-1"),
        )
        ?.map((queuedMessage) => queuedMessage.id),
    ).toEqual(["qmsg-2"]);
  });

  it("serializes overlapping sends in order and adopts a newer model switch before dispatch", async () => {
    const { queryClient, wrapper } = createQueryClientTestHarness();
    const order: string[] = [];
    let releaseFirstSend: (() => void) | undefined;
    let releaseSwitch: (() => void) | undefined;

    vi.mocked(sdk.threads.send).mockImplementation(async (req) => {
      const text = req.input[0]?.type === "text" ? req.input[0].text : "";
      order.push(`${text}:${req.model ?? ""}`);
      if (text === "first") {
        await new Promise<void>((resolve) => {
          releaseFirstSend = resolve;
        });
      }
      return { ok: true, delivery: "sent" };
    });

    const { result } = renderHook(() => useSendThreadMessage(), { wrapper });
    let firstPromise: Promise<unknown> | undefined;
    let secondPromise: Promise<unknown> | undefined;

    await act(async () => {
      firstPromise = result.current.mutateAsync({
        id: "thread-1",
        mode: "queue-if-active",
        model: "model-a",
        input: [{ type: "text", text: "first", mentions: [] }],
      });
    });
    await vi.waitFor(() => expect(order).toEqual(["first:model-a"]));

    await act(async () => {
      // Start an overlapping model switch before the second send dispatches.
      const switchMutation = queryClient.getMutationCache().build(queryClient, {
        mutationKey: ["thread-update", "thread-1"],
        mutationFn: async () => {
          await new Promise<void>((resolve) => {
            releaseSwitch = resolve;
          });
          return makeThreadResponse({ id: "thread-1" });
        },
      });
      void switchMutation.execute({ id: "thread-1", model: "model-b" });

      secondPromise = result.current.mutateAsync({
        id: "thread-1",
        mode: "queue-if-active",
        model: "model-a",
        input: [{ type: "text", text: "second", mentions: [] }],
      });
      await Promise.resolve();
    });

    // Second send must wait behind first send and the pending model switch.
    expect(order).toEqual(["first:model-a"]);

    await act(async () => {
      releaseFirstSend?.();
      await firstPromise;
      await Promise.resolve();
    });
    expect(order).toEqual(["first:model-a"]);

    await act(async () => {
      releaseSwitch?.();
      await secondPromise;
    });
    expect(order).toEqual(["first:model-a", "second:model-b"]);
  });
});
