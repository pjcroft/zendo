import { useCallback } from "react";
import { appToast } from "@/components/ui/app-toast";
import type { ThreadTimelineHumanizeMessageHandler } from "@/components/thread/timeline";
import type { useCreateThreadQueuedMessage } from "@/hooks/mutations/thread-runtime-mutations";
import { showMutationErrorToast } from "@/lib/mutation-errors";

type CreateThreadQueuedMessageMutation = ReturnType<
  typeof useCreateThreadQueuedMessage
>;

interface UseHumanizeMessageArgs {
  createQueuedMessage: Pick<CreateThreadQueuedMessageMutation, "mutate">;
  threadId: string | undefined;
}

/**
 * Humanize (Paul, 2026-12-17): one tap on a finished reply queues a short
 * visible line plus an agent-only block carrying the Humanizer skill, the
 * exact tapped text, and a revision-only wrapper. Queuing through the same
 * path a reaction uses is the point — on an idle thread it starts a turn,
 * and mid-turn it waits in the queue where Paul can edit or cancel it before
 * it runs at the next turn boundary.
 *
 * Nothing picks a model, a harness, or a permission mode here. The queued
 * message inherits the thread's own, because Paul asked for the chat he's
 * already in.
 *
 * The skill loads on the tap, so its 22 KB stays out of the thread view that
 * every session opens.
 */
export function useHumanizeMessage({
  createQueuedMessage,
  threadId,
}: UseHumanizeMessageArgs): ThreadTimelineHumanizeMessageHandler {
  const { mutate } = createQueuedMessage;
  return useCallback<ThreadTimelineHumanizeMessageHandler>(
    ({ messageText }) => {
      if (threadId === undefined) return;
      void import("@/lib/humanizer")
        .then(({ humanizeRequest }) => {
          mutate(
            { id: threadId, input: humanizeRequest(messageText) },
            {
              onSuccess: () => appToast.success("Humanize request sent"),
              // A refusal here can be worth reading — an old core's 32 KB
              // prompt limit, say — so this doesn't swallow it the way the
              // reaction toast does.
              onError: (error) =>
                showMutationErrorToast({
                  error,
                  fallbackMessage: "Humanize request was not sent",
                  lifecycleOperation: "queue_message",
                }),
            },
          );
        })
        .catch(() => appToast.error("Humanize request was not sent"));
    },
    [mutate, threadId],
  );
}
