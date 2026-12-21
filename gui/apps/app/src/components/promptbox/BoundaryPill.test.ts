import { describe, expect, it } from "vitest";
import { boundaryChangeNote } from "./BoundaryPill";

const report = (extra: object) => ({
  boundary: { mode: "project" as const, folders: [] },
  workspace: "/code/p",
  scratch: "/scratch",
  enforced: true,
  unenforced_reason: null,
  running: true,
  busy: false,
  ...extra,
});

// The pill used to claim a restart whenever the agent had been running before the click, while
// the Core's sleep could sit behind a queue indefinitely. It says only what the Core reported.
describe("boundaryChangeNote", () => {
  it("says a turn in flight finishes first, then queued work waits for the restart", () => {
    const note = boundaryChangeNote(report({ pending: true, turn_running: true, busy: true }));
    expect(note).toContain("finishes under the old boundary");
    expect(note).toContain("before anything queued runs");
  });
  it("distinguishes restarting now from restarting before the next message runs", () => {
    expect(boundaryChangeNote(report({ pending: true, releasing: true }))).toContain("restarting now");
    expect(boundaryChangeNote(report({ pending: true }))).toContain("before your next message runs");
  });
  it("doesn't promise a restart the Core can't make safely", () => {
    expect(boundaryChangeNote(report({ pending: true, resumable: false }))).toContain("keeps its old boundary");
  });
  it("says the next start uses it when no agent is running", () => {
    expect(boundaryChangeNote(report({ running: false }))).toContain("next start");
    expect(boundaryChangeNote(report({}))).toBe("Saved.");
  });
});
