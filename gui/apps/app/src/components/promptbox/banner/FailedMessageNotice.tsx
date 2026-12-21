import { promptDraftToInput } from "@cloudroom/client-core";
import { Icon } from "@cloudroom/shared-ui/icon";
import { useFailedPromptMessages, type FailedPromptMessage } from "@/hooks/usePromptDraftStorage";
import { copyToClipboardWithToast } from "@/lib/clipboard";
import { PromptBannerActionButton } from "./prompt-banner-actions";

const FAILURE_ERROR_MAX_LENGTH = 160;

/**
 * What the notice says when the core took the message but its turn failed or was lost: the
 * receipt's own error after the lead, whitespace tamed and capped for the banner. The uncapped
 * text rides the title. Null when the receipt carried no error: the generic wording stands.
 */
function receiptFailureLabel(failure: NonNullable<FailedPromptMessage["failure"]>): { short: string; full: string } | null {
  if (!failure.error) return null;
  const lead =
    failure.state === "failed"
      ? "Message sent · the agent's turn failed"
      : "Message sent · Zendo stopped mid-turn, so the reply was lost";
  const error = failure.error.replace(/\s+/g, " ").trim();
  if (!error) return null;
  const full = `${lead}: ${error}`;
  const short =
    error.length > FAILURE_ERROR_MAX_LENGTH
      ? `${lead}: ${error.slice(0, FAILURE_ERROR_MAX_LENGTH).trimEnd()}…`
      : full;
  return { short, full };
}

/** A failed send waits here (it may still have landed if `uncertain`). Nothing is resent on its own. */
export function FailedMessageNotice({ storageKey }: { storageKey: string }) {
  const { message, count, uncertain, restore, dismiss } = useFailedPromptMessages(storageKey);
  if (!message) return null;
  const copy = () =>
    void copyToClipboardWithToast(
      promptDraftToInput(message.draft).flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n"),
      { successMessage: "Copied. It has an open code block, so paste it where you want it." },
    );
  const failureLabel = message.failure ? receiptFailureLabel(message.failure) : null;
  const draftLabel = message.draft.text || "attachments";
  const label =
    failureLabel?.short ??
    `${count > 1 ? `${count} messages` : "Message"} ${uncertain ? "may not have been sent" : "not sent"}`;
  return (
    <div className="flex w-full max-w-full items-center gap-1.5 px-2 text-xs text-subtle-foreground" aria-label="Failed message">
      <Icon name="AlertTriangle" className="size-3 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate" title={`${failureLabel?.full ?? label} · ${draftLabel}`}>
        {label} · {draftLabel}
      </span>
      <PromptBannerActionButton onClick={() => restore() || copy()}>Restore failed message</PromptBannerActionButton>
      <PromptBannerActionButton onClick={dismiss}>Dismiss</PromptBannerActionButton>
    </div>
  );
}
