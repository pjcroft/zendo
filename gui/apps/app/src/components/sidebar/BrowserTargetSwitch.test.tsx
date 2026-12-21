// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserTargetSwitch } from "./BrowserTargetSwitch";

const connectionMock = vi.hoisted(() => vi.fn());
const targetMock = vi.hoisted(() => vi.fn());
const setTargetMock = vi.hoisted(() => vi.fn());
const mutateMock = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/queries/cloudroom-queries", () => ({
  useCloudroomConnection: connectionMock,
  useBrowserTarget: targetMock,
  useSetBrowserTarget: setTargetMock,
}));

afterEach(() => {
  cleanup();
  connectionMock.mockReset();
  targetMock.mockReset();
  setTargetMock.mockReset();
  mutateMock.mockReset();
});

function setup({
  selfHosted = true,
  target = undefined,
  isPending = false,
}: {
  selfHosted?: boolean;
  target?: "server" | "mac";
  isPending?: boolean;
} = {}) {
  connectionMock.mockReturnValue({
    data: { ready: selfHosted, selfHosted },
  });
  targetMock.mockReturnValue({
    data: target === undefined ? undefined : { target },
  });
  setTargetMock.mockReturnValue({ mutate: mutateMock, isPending });
  return render(<BrowserTargetSwitch />);
}

describe("BrowserTargetSwitch", () => {
  it("renders nothing without a self-hosted core connected", () => {
    const result = setup({ selfHosted: false });
    expect(result.container.innerHTML).toBe("");
  });

  it("defaults to Server while the preference loads", () => {
    setup();
    expect(screen.getByTestId("browser-target-switch")).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Server browser" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      screen
        .getByRole("button", { name: "My Mac browser" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });

  it("shows Mac selected when the core preference says mac", () => {
    setup({ target: "mac" });
    expect(
      screen
        .getByRole("button", { name: "My Mac browser" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      screen
        .getByRole("button", { name: "Server browser" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });

  it("writes the pick and ignores re-picking the current target", () => {
    setup({ target: "server" });
    fireEvent.click(screen.getByRole("button", { name: "Server browser" }));
    expect(mutateMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "My Mac browser" }));
    expect(mutateMock).toHaveBeenCalledTimes(1);
    expect(mutateMock).toHaveBeenCalledWith("mac");
  });

  it("disables both options while a write is in flight", () => {
    setup({ target: "server", isPending: true });
    const mac = screen.getByRole("button", {
      name: "My Mac browser",
    }) as HTMLButtonElement;
    expect(mac.disabled).toBe(true);
    fireEvent.click(mac);
    expect(mutateMock).not.toHaveBeenCalled();
  });
});
