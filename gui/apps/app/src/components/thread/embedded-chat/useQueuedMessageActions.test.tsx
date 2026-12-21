// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PromptInput } from "@cloudroom/domain";
import { emptyPromptDraftState } from "@cloudroom/client-core";
import { makeThreadQueuedMessage } from "@cloudroom/test-helpers/domain-fixtures";
import { humanizeRequest } from "@/lib/humanizer";
import { useQueuedMessageActions } from "./useQueuedMessageActions";

const mutations = vi.hoisted(() => ({
  update: vi.fn(async () => undefined),
  send: vi.fn(async () => undefined),
  remove: vi.fn(async () => undefined),
  reorder: vi.fn(async () => undefined),
}));

vi.mock("@/hooks/mutations/thread-runtime-mutations", () => ({
  useUpdateThreadQueuedMessage: () => ({
    isPending: false,
    mutateAsync: mutations.update,
  }),
  useSendThreadQueuedMessage: () => ({
    isPending: false,
    mutateAsync: mutations.send,
  }),
  useDeleteThreadQueuedMessage: () => ({
    isPending: false,
    mutateAsync: mutations.remove,
  }),
  useReorderThreadQueuedMessage: () => ({
    isPending: false,
    mutateAsync: mutations.reorder,
  }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const THREAD_ID = "thr_humanize";

function renderActions(content: PromptInput[], draftText: string) {
  const queuedMessage = makeThreadQueuedMessage({
    id: "qmsg_humanize",
    threadId: THREAD_ID,
    content,
    updatedAt: 42,
  });
  return renderHook(() =>
    useQueuedMessageActions({
      threadId: THREAD_ID,
      queuedMessages: [queuedMessage],
      sendProcessingPersistence: "clear-on-settle",
      inlineEditingQueuedMessage: {
        draft: emptyPromptDraftState(),
        editSessionId: 1,
        expectedUpdatedAt: 42,
        model: queuedMessage.model,
        ownerThreadId: THREAD_ID,
        permissionMode: queuedMessage.permissionMode,
        queuedMessageId: queuedMessage.id,
        queuedMessageIndex: 0,
        reasoningLevel: queuedMessage.reasoningLevel,
        serviceTier: queuedMessage.serviceTier,
      },
      dismissInlineQueuedMessageEditor: vi.fn(),
      // The editor only ever shows the visible parts, so this is all it can
      // hand back after Paul tweaks the line.
      activeComposerDraftInput: [
        { type: "text", text: draftText, mentions: [] },
      ],
    }),
  );
}

describe("useQueuedMessageActions", () => {
  it("keeps the skill and the tapped draft when a queued Humanize request is edited", async () => {
    const content = humanizeRequest("Hi — I hope this finds you well.");
    const { result } = renderActions(
      content,
      "Humanize that draft — revision only, and keep it formal.",
    );

    await act(async () => {
      await result.current.handleSaveInlineQueuedMessage();
    });

    expect(mutations.update).toHaveBeenCalledTimes(1);
    expect(mutations.update).toHaveBeenCalledWith({
      expectedUpdatedAt: 42,
      id: THREAD_ID,
      input: [
        {
          type: "text",
          text: "Humanize that draft — revision only, and keep it formal.",
          mentions: [],
        },
        content[1],
      ],
      queuedMessageId: "qmsg_humanize",
    });
  });

  it("leaves an ordinary queued message exactly as edited", async () => {
    const { result } = renderActions(
      [{ type: "text", text: "Also check the tests.", mentions: [] }],
      "Also check the tests and the types.",
    );

    await act(async () => {
      await result.current.handleSaveInlineQueuedMessage();
    });

    expect(mutations.update).toHaveBeenCalledWith({
      expectedUpdatedAt: 42,
      id: THREAD_ID,
      input: [
        {
          type: "text",
          text: "Also check the tests and the types.",
          mentions: [],
        },
      ],
      queuedMessageId: "qmsg_humanize",
    });
  });

  it("cancels a queued Humanize request like any other queued message", async () => {
    const { result } = renderActions(humanizeRequest("A draft."), "unused");

    await act(async () => {
      result.current.handleDeleteQueuedMessage("qmsg_humanize");
    });

    expect(mutations.remove).toHaveBeenCalledWith({
      id: THREAD_ID,
      queuedMessageId: "qmsg_humanize",
    });
  });
});
