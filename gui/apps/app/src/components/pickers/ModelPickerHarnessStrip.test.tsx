// @vitest-environment jsdom

import { createRef } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getProviderIconInfo } from "@/lib/provider-icon";
import { ModelPickerHarnessStrip } from "./ModelPickerHarnessStrip";

vi.mock("@/hooks/queries/system-queries", () => ({
  useSystemConfig: () => ({}),
  useSystemProviders: () => ({}),
}));
vi.mock("@/hooks/mutations/settings-mutations", () => ({
  useUpdateGeneralSettings: () => ({ mutate: vi.fn() }),
}));

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps unselected harness marks in brand colour without tinting their labels", () => {
  const options = [
    { value: "claude-code", label: "Claude" },
    { value: "codex", label: "Codex" },
    { value: "acp-antigravity", label: "Antigravity" },
    { value: "pi", label: "Pi", iconProvider: { id: "pi", strings: { signInHint: "", expiredHint: "", installUrl: "", iconTint: { light: "#123456", dark: "#654321" } } } },
    { value: "acp-opencode", label: "OpenCode" },
  ].map((option) => ({ ...option, icon: getProviderIconInfo("agent", option.value).icon }));
  render(
    <ModelPickerHarnessStrip options={options} activeId="claude-code" activeButtonRef={createRef()} onSelect={vi.fn()} stableLabels>
      {null}
    </ModelPickerHarnessStrip>,
  );
  for (const [name, pressed, light, dark] of [
    ["Claude", "true", "#d97757", "#d97757"],
    ["Codex", "false", "#10a37f", "#10a37f"],
    ["Antigravity", "false", "#4796e3", "#4796e3"],
    ["Pi", "false", "#123456", "#654321"],
    ["OpenCode", "false", "#8c6a00", "#ffd60a"],
  ]) {
    const button = screen.getByRole("button", { name });
    expect(button.getAttribute("aria-pressed")).toBe(pressed);
    expect(button.style.color).toBe("");
    const expected = document.createElement("span").style;
    expected.color = "light-dark(" + light + ", " + dark + ")";
    expect(expected.color).not.toBe("");
    expect((button.firstElementChild as HTMLElement).style.color).toBe(expected.color);
  }
});
