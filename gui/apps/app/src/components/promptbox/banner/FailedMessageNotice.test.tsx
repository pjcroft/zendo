// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FailedPromptMessage } from "@/hooks/usePromptDraftStorage";
import { FailedMessageNotice } from "./FailedMessageNotice";

const notice = vi.hoisted(() => ({
  current: null as {
    message: FailedPromptMessage | null;
    count: number;
    uncertain: boolean;
    restore: ReturnType<typeof vi.fn>;
    dismiss: ReturnType<typeof vi.fn>;
  } | null,
}));

vi.mock("@/hooks/usePromptDraftStorage", () => ({
  useFailedPromptMessages: () => notice.current,
}));
vi.mock("@/lib/clipboard", () => ({ copyToClipboardWithToast: vi.fn() }));

function show(message: FailedPromptMessage, overrides?: { count?: number; uncertain?: boolean }) {
  notice.current = {
    message,
    count: overrides?.count ?? 1,
    uncertain: overrides?.uncertain ?? true,
    restore: vi.fn(() => true),
    dismiss: vi.fn(),
  };
  return render(<FailedMessageNotice storageKey="room.promptbox.contents-thread-thr_1-3" />);
}

const message = (failure?: FailedPromptMessage["failure"]): FailedPromptMessage => ({
  id: "m1",
  draft: { text: "can you find me the best 3 prices", mentions: [], attachments: [] },
  uncertain: true,
  ...(failure ? { failure } : {}),
});

afterEach(() => {
  cleanup();
  notice.current = null;
});

describe("FailedMessageNotice", () => {
  it("names a failed turn's real error instead of calling the message unsent", () => {
    const { container } = show(
      message({ state: "failed", error: "OpenCode failed the turn: Internal error: EHOSTUNREACH: Unable to connect." }),
    );
    expect(container.textContent).toContain(
      "Message sent · the agent's turn failed: OpenCode failed the turn: Internal error: EHOSTUNREACH: Unable to connect.",
    );
    expect(container.textContent).toContain("can you find me the best 3 prices");
    expect(container.textContent).not.toContain("may not have been sent");
  });

  it("says a stopped core lost the reply, keeping the diagnostic ID", () => {
    const { container } = show(
      message({ state: "unknown", error: "Claude: service stopped owned harness (exit code 143; diagnostic 201e1ffdab0b254c-1584)" }),
    );
    expect(container.textContent).toContain(
      "Message sent · Zendo stopped mid-turn, so the reply was lost: Claude: service stopped owned harness (exit code 143; diagnostic 201e1ffdab0b254c-1584)",
    );
  });

  it("caps a long error in the banner and keeps the full text on the title", () => {
    const error = `OpenCode failed the turn: ${"x".repeat(300)}`;
    const { container } = show(message({ state: "failed", error }));
    const span = container.querySelector("span[title]");
    expect(span?.getAttribute("title")).toContain(error);
    expect(span?.textContent).not.toContain(error);
    expect(span?.textContent).toContain("…");
  });

  it("falls back to the generic wording when the receipt carried no error", () => {
    const { container } = show(message({ state: "unknown" }));
    expect(container.textContent).toContain("Message may not have been sent");
  });

  it("keeps the generic wording for a send that never reached the core", () => {
    const { container } = show(message(), { uncertain: false });
    expect(container.textContent).toContain("Message not sent");
  });

  it("restores and dismisses as before", () => {
    show(message({ state: "failed", error: "OpenCode failed the turn: Internal error: EHOSTUNREACH: Unable to connect." }));
    fireEvent.click(screen.getByRole("button", { name: "Restore failed message" }));
    expect(notice.current?.restore).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(notice.current?.dismiss).toHaveBeenCalledTimes(1);
  });
});
