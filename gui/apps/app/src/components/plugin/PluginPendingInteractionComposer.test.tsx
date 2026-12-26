// @vitest-environment jsdom

import { useEffect, useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PluginPendingInteraction } from "@cloudroom/domain";
import type { PluginPendingInteractionProps } from "@cloudroom/plugin-sdk";
import {
  resetPluginSlotStoreForTest,
  setPluginSlotRegistrations,
  type PluginRegistrationSet,
} from "@/lib/plugin-slots";
import { resetAllCrashedPluginSlotsForTest } from "./PluginSlotMount";
import { PluginPendingInteractionComposer } from "./PluginPendingInteractionComposer";
import { makePluginRegistrationSet } from "@/test/fixtures/plugins";
import {
  markPluginFrontendsSettled,
  resetPluginFrontendBootStateForTest,
} from "@/lib/plugin-frontend-boot-state";
import { bootPluginFrontends, schedulePluginFrontendReconcile } from "@/lib/plugin-frontend-lazy";

vi.mock("@/lib/plugin-frontend-lazy", () => ({
  bootPluginFrontends: vi.fn(async () => {}),
  schedulePluginFrontendReconcile: vi.fn(),
  createRetryingModuleLoader: <T,>(load: () => Promise<T>) => load,
}));

function renderComposer(ui: React.ReactElement) {
  return render(
    <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>,
  );
}

function registrations(
  pendingInteractions: NonNullable<
    PluginRegistrationSet["pendingInteractions"]
  >,
): PluginRegistrationSet {
  return makePluginRegistrationSet({
    pendingInteractions,
  });
}

const interaction: PluginPendingInteraction = {
  id: "pint_23456789ab",
  threadId: "thr_test",
  turnId: null,
  origin: { kind: "plugin", pluginId: "secrets", rendererId: "secret-request" },
  status: "pending",
  payload: {
    kind: "plugin",
    title: "Add secrets",
    data: { fields: ["API_KEY"] },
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

describe("PluginPendingInteractionComposer", () => {
  it("preserves drafts and pauses keyboard listeners while collapsed", () => {
    const onShortcut = vi.fn();
    function QuestionRenderer() {
      const [answer, setAnswer] = useState("");
      useEffect(() => {
        window.addEventListener("keydown", onShortcut);
        return () => window.removeEventListener("keydown", onShortcut);
      }, []);
      return (
        <input
          aria-label="Answer"
          value={answer}
          onChange={(event) => setAnswer(event.target.value)}
        />
      );
    }
    setPluginSlotRegistrations(
      "secrets",
      registrations([{ id: "secret-request", component: QuestionRenderer }]),
    );
    renderComposer(
      <PluginPendingInteractionComposer
        interaction={interaction}
        request={{
          pluginId: "secrets",
          rendererId: "secret-request",
          title: interaction.payload.title,
          data: interaction.payload.data,
        }}
        dismissal="cancel"
      />,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Answer" }), {
      target: { value: "Keep my draft" },
    });
    fireEvent.keyDown(window, { key: "1" });
    expect(onShortcut).toHaveBeenCalledTimes(1);
    const toggle = screen.getByRole("button", { name: "Hide details" });
    toggle.focus();
    fireEvent.click(toggle);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Show details" }),
    );
    fireEvent.keyDown(window, { key: "2" });
    expect(onShortcut).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.getByRole("textbox").getAttribute("value")).toBe(
      "Keep my draft",
    );
    fireEvent.keyDown(window, { key: "3" });
    expect(onShortcut).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Show details" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.getByRole("textbox").getAttribute("value")).toBe(
      "Keep my draft",
    );
  });

  it("opens a new interaction with a fresh form after the previous one was collapsed", () => {
    function Renderer() {
      const [answer, setAnswer] = useState("");
      return (
        <input
          aria-label="Answer"
          value={answer}
          onChange={(event) => setAnswer(event.target.value)}
        />
      );
    }
    setPluginSlotRegistrations(
      "secrets",
      registrations([{ id: "secret-request", component: Renderer }]),
    );
    const client = new QueryClient();
    const composer = (id: string) => (
      <QueryClientProvider client={client}>
        <PluginPendingInteractionComposer
          interaction={{ ...interaction, id }}
          request={{
            pluginId: "secrets",
            rendererId: "secret-request",
            title: interaction.payload.title,
            data: interaction.payload.data,
          }}
          dismissal="cancel"
        />
      </QueryClientProvider>
    );
    const view = render(composer(interaction.id));
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Previous answer" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Hide details" }));
    view.rerender(composer("pint_new"));
    expect(screen.getByRole("textbox").getAttribute("value")).toBe("");
    expect(
      screen
        .getByRole("button", { name: "Hide details" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
  });

  it("mounts only the renderer registered by the interaction's plugin", () => {
    function WrongRenderer() {
      return <div>wrong plugin renderer</div>;
    }
    function MatchingRenderer({
      interaction: view,
    }: PluginPendingInteractionProps) {
      return <div>form {view.title}</div>;
    }
    setPluginSlotRegistrations(
      "wrong-plugin",
      registrations([{ id: "secret-request", component: WrongRenderer }]),
    );
    setPluginSlotRegistrations(
      "secrets",
      registrations([{ id: "secret-request", component: MatchingRenderer }]),
    );

    renderComposer(
      <PluginPendingInteractionComposer
        interaction={interaction}
        request={{
          pluginId: "secrets",
          rendererId: "secret-request",
          title: interaction.payload.title,
          data: interaction.payload.data,
        }}
        dismissal="cancel"
      />,
    );

    expect(screen.getByText("form Add secrets")).toBeDefined();
    expect(screen.queryByText("wrong plugin renderer")).toBeNull();
  });

  it("keeps a host-owned cancel fallback when the renderer is missing", () => {
    // Build 78: "unavailable" is only honest once the plugin frontends
    // have settled and the renderer is still missing.
    markPluginFrontendsSettled();
    renderComposer(
      <PluginPendingInteractionComposer
        interaction={interaction}
        request={{
          pluginId: "secrets",
          rendererId: "secret-request",
          title: interaction.payload.title,
          data: interaction.payload.data,
        }}
        dismissal="cancel"
      />,
    );
    expect(screen.getByText(/form is unavailable/i)).toBeDefined();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDefined();
  });

  it("loads the frontend on demand instead of declaring the form unavailable while frontends are unsettled", () => {
    renderComposer(
      <PluginPendingInteractionComposer
        interaction={interaction}
        request={{
          pluginId: "secrets",
          rendererId: "secret-request",
          title: interaction.payload.title,
          data: interaction.payload.data,
        }}
        dismissal="cancel"
      />,
    );
    expect(screen.getByText(/loading the plugin form/i)).toBeDefined();
    expect(screen.queryByText(/form is unavailable/i)).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDefined();
    expect(bootPluginFrontends).toHaveBeenCalled();
    expect(schedulePluginFrontendReconcile).toHaveBeenCalled();
  });

  it("resolves the form through the slot store once the renderer registers", () => {
    function Renderer({ interaction: view }: PluginPendingInteractionProps) {
      return <div>form {view.title}</div>;
    }
    const request = {
      pluginId: "secrets",
      rendererId: "secret-request",
      title: interaction.payload.title,
      data: interaction.payload.data,
    };
    const { rerender } = renderComposer(
      <PluginPendingInteractionComposer
        interaction={interaction}
        request={request}
        dismissal="stop-turn"
      />,
    );
    // Build 78: before the renderer registers the card is a loading
    // card, not the old dead-end "unavailable" — that was the chair
    // failure this build remembers.
    expect(screen.getByText(/loading the plugin form/i)).toBeDefined();
    expect(screen.queryByText(/form is unavailable/i)).toBeNull();

    setPluginSlotRegistrations(
      "secrets",
      registrations([{ id: "secret-request", component: Renderer }]),
    );
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <PluginPendingInteractionComposer
          interaction={interaction}
          request={request}
          dismissal="stop-turn"
        />
      </QueryClientProvider>,
    );
    expect(screen.getByText("form Add secrets")).toBeDefined();
  });

  it("keeps cancel available when the renderer crashes", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    function Crashed(): never {
      throw new Error("boom");
    }
    setPluginSlotRegistrations(
      "secrets",
      registrations([{ id: "secret-request", component: Crashed }]),
    );
    renderComposer(
      <PluginPendingInteractionComposer
        interaction={interaction}
        request={{
          pluginId: "secrets",
          rendererId: "secret-request",
          title: interaction.payload.title,
          data: interaction.payload.data,
        }}
        dismissal="cancel"
      />,
    );
    expect(screen.getByText(/form crashed/i)).toBeDefined();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDefined();
  });

  it("shows a GPU request as a bare card, with no pop-up and no choice focused", () => {
    function Approval() {
      return (
        <>
          <button type="button">Deny</button>
          <button type="button">Approve</button>
        </>
      );
    }
    setPluginSlotRegistrations(
      "gpu",
      registrations([{ id: "gpu-approval", component: Approval }]),
    );
    renderComposer(
      <PluginPendingInteractionComposer
        interaction={interaction}
        request={{
          pluginId: "gpu",
          rendererId: "gpu-approval",
          title: "Use a GPU?",
          data: {},
        }}
        dismissal="cancel"
      />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("region", { name: "Use a GPU?" })).toBeDefined();
    expect(document.activeElement).toBe(document.body);
  });
});
