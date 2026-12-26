// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PluginPendingInteraction } from "@cloudroom/domain";
import { ComputerPickCard } from "./ComputerPickCard";
import { PluginPendingInteractionComposer } from "./PluginPendingInteractionComposer";
import { ensureComputerPickSlot } from "@/lib/computer-pick-registration";
import { resetPluginSlotStoreForTest } from "@/lib/plugin-slots";
import { resetAllCrashedPluginSlotsForTest } from "./PluginSlotMount";
import { resetPluginFrontendBootStateForTest } from "@/lib/plugin-frontend-boot-state";

vi.mock("@/lib/plugin-frontend-lazy", () => ({
  bootPluginFrontends: vi.fn(async () => {}),
  schedulePluginFrontendReconcile: vi.fn(),
  createRetryingModuleLoader: <T,>(load: () => Promise<T>) => load,
}));

// The pick the GUI server raises when two of Paul's computers can run a Mac command
// (apps/server/src/services/cloudroom/computer-picks.ts). Build 78 remembers 2026-12-21:
// this card's renderer lived in the retired Connect plugin, so every pick showed
// "The plugin form is unavailable" and Cancel answered "run nothing" — six picks died
// in one evening and the agent reported them as the user declining.
const pickPayload = {
  agent: "Claude",
  kind: "run",
  command: "ls ~/REA-Granola",
  write: false,
  computers: [
    { id: "macbook", name: "MacBook", os: "macos", here: true },
    { id: "studio", name: "Mac Studio", os: "macos", here: false },
  ],
};

const pickInteraction: PluginPendingInteraction = {
  id: "pint_pick00001",
  threadId: "thr_test",
  turnId: null,
  origin: { kind: "plugin", pluginId: "connect", rendererId: "computer-pick" },
  status: "pending",
  payload: {
    kind: "plugin",
    title: "Which computer should Claude use?",
    data: pickPayload,
  },
  resolution: null,
  statusReason: null,
  createdAt: 1,
  expiresAt: 2,
  resolvedAt: null,
};

afterEach(() => {
  cleanup();
  resetPluginSlotStoreForTest();
  resetAllCrashedPluginSlotsForTest();
  resetPluginFrontendBootStateForTest();
  vi.restoreAllMocks();
});

describe("ComputerPickCard (build 78: re-homed from the retired Connect plugin)", () => {
  it("renders both computers for a two-computer pick", () => {
    render(
      <ComputerPickCard
        interaction={{
          id: pickInteraction.id,
          threadId: pickInteraction.threadId,
          title: "Which computer should Claude use?",
          payload: pickPayload,
          createdAt: 1,
          expiresAt: 2,
        }}
        submit={vi.fn(async () => {})}
        cancel={vi.fn(async () => {})}
      />,
    );
    expect(screen.getByText(/Which computer should Claude use\?/)).toBeDefined();
    expect(screen.getByRole("button", { name: /MacBook/ })).toBeDefined();
    expect(screen.getByRole("button", { name: /Mac Studio/ })).toBeDefined();
  });

  it("answers the pick with the chosen computer", async () => {
    const submit = vi.fn(async () => {});
    render(
      <ComputerPickCard
        interaction={{
          id: pickInteraction.id,
          threadId: pickInteraction.threadId,
          title: "Which computer should Claude use?",
          payload: pickPayload,
          createdAt: 1,
          expiresAt: 2,
        }}
        submit={submit}
        cancel={vi.fn(async () => {})}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Mac Studio/ }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit).toHaveBeenCalledWith({ computer: "studio", remember: true });
  });

  it("answers null when the user chooses not to run", async () => {
    const submit = vi.fn(async () => {});
    render(
      <ComputerPickCard
        interaction={{
          id: pickInteraction.id,
          threadId: pickInteraction.threadId,
          title: "Which computer should Claude use?",
          payload: pickPayload,
          createdAt: 1,
          expiresAt: 2,
        }}
        submit={submit}
        cancel={vi.fn(async () => {})}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Don’t run/ }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit).toHaveBeenCalledWith({ computer: null, remember: false });
  });

  it("renders through the composer from the GUI's own registration — never the unavailable card", () => {
    ensureComputerPickSlot();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PluginPendingInteractionComposer
          interaction={pickInteraction}
          request={{
            pluginId: "connect",
            rendererId: "computer-pick",
            title: pickInteraction.payload.title,
            data: pickInteraction.payload.data,
          }}
          dismissal="cancel"
        />
      </QueryClientProvider>,
    );
    expect(screen.getByRole("button", { name: /MacBook/ })).toBeDefined();
    expect(screen.getByRole("button", { name: /Mac Studio/ })).toBeDefined();
    expect(screen.queryByText(/form is unavailable/i)).toBeNull();
  });
});
