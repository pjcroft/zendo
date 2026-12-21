// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Thread } from "@cloudroom/domain";
import {
  ThreadDeleteDialog,
  threadDeleteDescription,
} from "./ThreadDeleteDialog";

const thread = (overrides: Partial<Thread> = {}) =>
  ({
    id: "thr_12345678",
    title: "Kitchen reno",
    titleFallback: null,
    executionTarget: "cloud",
    archivedAt: null,
    ...overrides,
  }) as Thread;

describe("thread delete wording", () => {
  it("says a server thread goes from the server and every Mac, for good", () => {
    expect(threadDeleteDescription({ thread: thread() })).toBe(
      '"Kitchen reno" will be deleted permanently from the server and every Mac, including its history and attachments. This can\'t be undone. If you might want it again, archive it instead.',
    );
  });

  it("counts children in plain language, one included", () => {
    expect(threadDeleteDescription({ thread: thread(), childThreadCount: 2 })).toContain(
      "Its 2 child threads will be deleted too.",
    );
    expect(threadDeleteDescription({ thread: thread(), childThreadCount: 1 })).toContain(
      "Its 1 child thread will be deleted too.",
    );
  });

  it("tells a local thread's truth: this Mac only, no server copy", () => {
    const text = threadDeleteDescription({
      thread: thread({ executionTarget: "local" }),
    });
    expect(text).toContain("deleted permanently from this Mac");
    expect(text).toContain("there's no server copy");
    expect(text).not.toContain("every Mac");
  });

  it("doesn't pitch archive at a thread that's already archived", () => {
    expect(threadDeleteDescription({ thread: thread({ archivedAt: 1 }) })).not.toContain(
      "archive it instead",
    );
  });

  it("offers Archive instead, Cancel and Delete permanently — and no don't-ask-again", () => {
    render(
      <ThreadDeleteDialog
        target={{ thread: thread(), childThreadCount: 2 }}
        pending={false}
        onOpenChange={vi.fn()}
        onDelete={vi.fn()}
        onArchiveInstead={vi.fn()}
      />,
    );
    expect(screen.getByText("Delete this thread?")).toBeTruthy();
    for (const label of ["Archive instead", "Cancel", "Delete permanently"]) {
      expect(screen.getByRole("button", { name: label })).toBeTruthy();
    }
    expect(screen.queryByText(/don't ask again/i)).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});
