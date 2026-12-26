// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ORACLE_RUNS_STORAGE_KEY, type OracleRun } from "@/lib/oracle";
import { ThreadOracleButton } from "./ThreadOracleButton";

vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router")>();
  return { ...actual, useNavigate: () => () => undefined };
});

vi.mock("@/hooks/mutations/thread-runtime-mutations", () => ({
  useCreateThread: () => ({ mutateAsync: vi.fn() }),
  useSendThreadMessage: () => ({ mutateAsync: vi.fn() }),
}));

vi.mock("@/hooks/queries/cloudroom-queries", () => ({
  cloudHarness: () => undefined,
  cloudHarnessOption: () => undefined,
  useCloudroomConnection: () => ({ data: undefined, isPending: false }),
  useCloudroomThread: () => ({ data: undefined }),
}));

vi.mock("@/hooks/queries/thread-queries", () => ({
  useThread: () => ({ data: undefined }),
  useThreadTimeline: () => ({ data: undefined }),
}));

vi.mock("@/lib/openrouter-models", () => ({
  openRouterModelDisplayName: (id: string) => id,
  openRouterPiModelId: (id: string) => id,
  useOpenRouterCatalogNamesValue: () => ({}),
  useOpenRouterModelSelectionValue: () => [],
}));

// Paul's 2026-12-26 chair failure: a convening whose question is a
// whole brief. The results dialog put that question in the header,
// outside the scroll region, so the dialog grew past the window and
// neither the close X nor Done could be reached.
const LONG_QUESTION = Array.from(
  { length: 60 },
  (_, index) =>
    `Line ${index + 1}: the panel must rule on the brief in full, ` +
    "with every constraint named and priced before any verdict is given.",
).join("\n");

const RUN: OracleRun = {
  id: "oracle-test",
  sourceThreadId: "thread-1",
  projectId: "proj-1",
  question: LONG_QUESTION,
  mode: "blind",
  includeContext: true,
  createdAtMs: Date.UTC(2026, 11, 26, 17, 20, 25),
  panellists: [
    {
      providerId: "claude-code",
      providerLabel: "Claude Code",
      model: "claude-opus-5-6",
      modelLabel: "claude-opus-5-6",
      key: "claude-code::claude-opus-5-6",
      threadId: "panellist-1",
      deliberationSent: false,
    },
    {
      providerId: "antigravity",
      providerLabel: "Antigravity",
      model: "gemini-4-neon",
      modelLabel: "gemini-4-neon",
      key: "antigravity::gemini-4-neon",
      threadId: "panellist-2",
      deliberationSent: false,
    },
  ],
  droppedPicks: [],
  deliberationStarted: false,
  judge: null,
  sidecar: null,
};

function classChainIncludes(element: Element | null, needle: string) {
  for (let node = element; node; node = node.parentElement) {
    if (typeof node.className === "string" && node.className.includes(needle)) {
      return true;
    }
  }
  return false;
}

function openResults() {
  const { unmount } = render(
    <ThreadOracleButton threadId="thread-1" projectId="proj-1" isCloud />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Ask the Oracle" }));
  return { title: screen.getByText("Oracle — the ballots"), unmount };
}

beforeEach(() => {
  window.localStorage.setItem(
    ORACLE_RUNS_STORAGE_KEY,
    JSON.stringify({ "thread-1": RUN }),
  );
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("Oracle results dialog", () => {
  it("bounds the dialog to the viewport and scrolls the ballots, not the page", () => {
    const { title } = openResults();

    // The dialog content itself is height-bounded: nothing about a
    // long question can push it past the window again.
    expect(classChainIncludes(title, "max-h-[calc(100dvh-2rem)]")).toBe(true);

    // The full question lives inside the one scroll region, and that
    // region is the flexible middle (min-h-0 flex-1 + overflow-y-auto),
    // so the header and footer stay pinned around it.
    const questionBlock = screen.getByText("Question");
    expect(classChainIncludes(questionBlock, "overflow-y-auto")).toBe(true);
    expect(classChainIncludes(questionBlock, "min-h-0")).toBe(true);
    const scrollRegion = questionBlock.closest(".overflow-y-auto");
    expect(scrollRegion?.textContent).toContain("Line 60: the panel must rule");

    // The header only ever shows a clamped preview of the question.
    const description = document.querySelector(
      "[data-radix-dialog-description], .line-clamp-3",
    );
    expect(description?.className).toContain("line-clamp-3");
  });

  it("closes from the footer and from the built-in close button", () => {
    const first = openResults();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByText("Oracle — the ballots")).toBeNull();
    first.unmount();

    openResults();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByText("Oracle — the ballots")).toBeNull();
  });

  it("closes on Escape", () => {
    openResults();
    fireEvent.keyDown(document, { key: "Escape", code: "Escape" });
    expect(screen.queryByText("Oracle — the ballots")).toBeNull();
  });
});
