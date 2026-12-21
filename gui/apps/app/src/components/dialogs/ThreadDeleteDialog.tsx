import type { Thread } from "@cloudroom/domain";
import { getThreadDisplayTitle } from "@/lib/thread-title";
import {
  ConfirmDeleteDialog,
  ConfirmDeleteDialogContent,
} from "./ConfirmDeleteDialog";

export interface ThreadDeleteDialogTarget {
  thread: Thread;
  childThreadCount?: number;
}

/**
 * What delete says before it does it (Paul, 2026-12-17: "When I delete
 * something, I want it gone forever. That's the purpose of delete." / "I
 * don't mind having an archive and a delete. But when I delete, it should
 * go."). It asks every time — there's no "don't ask again," because there's
 * no undo to fall back on — and it names the reach honestly: a server
 * thread goes from the server and every Mac, a local one only ever lived
 * here. Children are counted, not hinted at.
 */
export function threadDeleteDescription(target: ThreadDeleteDialogTarget): string {
  const title = getThreadDisplayTitle(target.thread);
  const children = target.childThreadCount ?? 0;
  const childSentence =
    children === 1
      ? " Its 1 child thread will be deleted too."
      : children > 1
        ? ` Its ${children} child threads will be deleted too.`
        : "";
  // A thread that's already archived doesn't need the archive pitch, and the dialog drops the button too.
  const instead = target.thread.archivedAt ? "" : " If you might want it again, archive it instead.";
  return target.thread.executionTarget === "cloud"
    ? `"${title}" will be deleted permanently from the server and every Mac, including its history and attachments.${childSentence} This can't be undone.${instead}`
    : `"${title}" will be deleted permanently from this Mac, including its history and attachments.${childSentence} It only lives here — there's no server copy. This can't be undone.${instead}`;
}

interface ThreadDeleteDialogProps {
  target: ThreadDeleteDialogTarget | null;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete: (target: ThreadDeleteDialogTarget) => void;
  onArchiveInstead?: (target: ThreadDeleteDialogTarget) => void;
}

export function ThreadDeleteDialog({
  target,
  pending,
  onOpenChange,
  onDelete,
  onArchiveInstead,
}: ThreadDeleteDialogProps) {
  return (
    <ConfirmDeleteDialog open={target !== null} onOpenChange={onOpenChange}>
      {target ? (
        <ThreadDeleteDialogContent
          target={target}
          pending={pending}
          onOpenChange={onOpenChange}
          onDelete={onDelete}
          onArchiveInstead={onArchiveInstead}
        />
      ) : null}
    </ConfirmDeleteDialog>
  );
}

interface ThreadDeleteDialogContentProps {
  target: ThreadDeleteDialogTarget;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete: (target: ThreadDeleteDialogTarget) => void;
  onArchiveInstead?: (target: ThreadDeleteDialogTarget) => void;
}

export function ThreadDeleteDialogContent({
  target,
  pending,
  onOpenChange,
  onDelete,
  onArchiveInstead,
}: ThreadDeleteDialogContentProps) {
  return (
    <ConfirmDeleteDialogContent
      title="Delete this thread?"
      description={threadDeleteDescription(target)}
      confirmLabel="Delete permanently"
      pending={pending}
      secondaryAction={
        onArchiveInstead && !target.thread.archivedAt
          ? { label: "Archive instead", onClick: () => onArchiveInstead(target) }
          : undefined
      }
      onConfirm={() => onDelete(target)}
      onCancel={() => onOpenChange(false)}
    />
  );
}
