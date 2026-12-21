// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { saveNewThreadMachine, startingExecutionTarget } from "./useStartingMachine";

afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

// Build 72: local threads are out of the pickers, so a remembered
// Local pick from an older build -- fresh, sticky or ancient -- must
// never resurrect one. Threads run on the server.
describe("starting machine", () => {
  it("always starts on the server, whatever an older build saved", () => {
    localStorage.setItem("cloudroom.executionTarget", "local");
    localStorage.setItem("cloudroom.lastStartedMachine:b", "local");
    localStorage.setItem("cloudroom.lastStartedMachine:c", `local:${Date.now()}`);
    saveNewThreadMachine("a", false, "local", "local", true);
    for (const project of [undefined, "a", "b", "c", "new"])
      expect(startingExecutionTarget(true, project)).toBe("cloud");
    expect(startingExecutionTarget(false, "a")).toBe("cloud");
  });
});
