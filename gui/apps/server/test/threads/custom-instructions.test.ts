import {
  createThread,
  threads,
  updateProject,
  updateThread,
} from "@cloudroom/db";
import { threadScope, turnScope } from "@cloudroom/domain";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { setPluginAgentContributions } from "../../src/services/plugins/plugin-agent-contributions.js";
import {
  cloudroomSystemPrompt,
  dueCustomInstructions,
  markCustomInstructionsLost,
  prepareCloudInstructionInput,
  prepareCustomInstructionInput,
} from "../../src/services/threads/custom-instructions.js";
import {
  dueModeInstructions,
  LEAN_MODE_TEXT,
  markModeInstructionsLost,
  modesSection,
  SHORT_MODE_TEXT,
} from "../../src/services/threads/thread-modes.js";
import { seedStoredEvent, seedThreadFixture } from "../helpers/seed.js";
import { withTestHarness, type TestAppHarness } from "../helpers/test-app.js";

const REMOVED = /^None now\./u;

/** A thread whose user has `text` as custom instructions; `set` changes them. */
function setup(harness: TestAppHarness, text: string) {
  const { thread } = seedThreadFixture(harness);
  let current = text;
  setPluginAgentContributions({
    listInstructionContributions: () => [
      { pluginId: "custom-instructions", provider: () => current },
    ],
  } as never);
  const context = { threadId: thread.id, projectId: thread.projectId };
  return {
    thread,
    due: (fresh = false) =>
      dueCustomInstructions(harness.deps.db, context, fresh),
    lost: () => markCustomInstructionsLost(harness.deps.db, thread.id),
    set: (next: string) => void (current = next),
  };
}

describe("custom instructions go out once per thread", () => {
  afterEach(() => setPluginAgentContributions(undefined));

  it("sends them on the first message, after a change, and every 20 messages", () =>
    withTestHarness(async (harness) => {
      const { due, set } = setup(harness, "Be concise.");
      expect(due()).toBe("Be concise.");
      expect(due()).toBe("");
      set("Be very concise.");
      expect(due()).toBe("Be very concise.");
      const next = Array.from({ length: 20 }, () => due());
      expect(next.filter(Boolean)).toEqual(["Be very concise."]);
      expect(next[19]).toBe("Be very concise.");
    }));

  it("sends them again after a compaction, however the harness reports it", () =>
    withTestHarness(async (harness) => {
      const { thread, due } = setup(harness, "Be concise.");
      due();
      seedStoredEvent(harness.deps, {
        threadId: thread.id,
        sequence: 1,
        scope: threadScope(),
        type: "thread/compacted",
        data: {},
      });
      expect(due()).toBe("Be concise.");
      expect(due()).toBe("");
      // Codex reports a compaction as a finished item.
      seedStoredEvent(harness.deps, {
        threadId: thread.id,
        sequence: 2,
        scope: turnScope("turn_1"),
        type: "item/completed",
        itemKind: "contextCompaction",
        data: {},
      });
      expect(due()).toBe("Be concise.");
      expect(due()).toBe("");
    }));

  it("sends them again when the copy may be lost, and for a new session", () =>
    withTestHarness(async (harness) => {
      const { due, lost } = setup(harness, "Be concise.");
      due();
      lost();
      expect(due()).toBe("Be concise.");
      expect(due()).toBe("");
      expect(due(true)).toBe("Be concise.");
    }));

  it("tells a thread once that they were removed, and again if that may be lost", () =>
    withTestHarness(async (harness) => {
      const { due, lost, set } = setup(harness, "Be concise.");
      due();
      set("");
      expect(due()).toMatch(REMOVED);
      expect(Array.from({ length: 25 }, () => due()).filter(Boolean)).toEqual(
        [],
      );
      lost();
      expect(due()).toMatch(REMOVED);
      expect(due(true)).toMatch(REMOVED);
    }));

  it("sends nothing to a thread that never had any", () =>
    withTestHarness(async (harness) => {
      const { due, lost } = setup(harness, "");
      lost();
      expect(due()).toBe("");
      expect(due(true)).toBe("");
    }));
});

describe("Short and Lean", () => {
  afterEach(() => setPluginAgentContributions(undefined));

  it("puts only the modes that are on in a starting prompt, and none in the shared template", () =>
    withTestHarness(async (harness) => {
      expect(modesSection({ short: false, lean: false })).toBeUndefined();
      expect(modesSection({ short: true, lean: false })).toContain(
        SHORT_MODE_TEXT,
      );
      expect(modesSection({ short: true, lean: false })).not.toContain(
        "Lean mode",
      );
      expect(modesSection({ short: false, lean: true })).toContain(
        LEAN_MODE_TEXT,
      );
      expect(modesSection({ short: false, lean: true })).not.toContain(
        "Short mode",
      );
      // The exceptions and the never-cut list ride in the text itself, not in a comment somewhere.
      expect(SHORT_MODE_TEXT).toContain("never fragments");
      expect(SHORT_MODE_TEXT).toContain(
        "book prose, customer documents, emails, and files get the length they need",
      );
      expect(SHORT_MODE_TEXT).toContain(
        "Security warnings and irreversible actions always get a full explanation",
      );
      expect(
        LEAN_MODE_TEXT.indexOf(
          "Never cut: tests around deletion, recovery paths, verification, security, accessibility, validation at trust boundaries, or customer-complete work",
        ),
      ).toBeLessThan(LEAN_MODE_TEXT.indexOf("run the ladder"));
      expect(LEAN_MODE_TEXT).toContain("shortcut:");
      expect(LEAN_MODE_TEXT).toContain("what you didn't check");
      // Off has to mean off: the shared prompt no longer settles either question by itself.
      for (const kind of ["local", "cloud"] as const) {
        const base = cloudroomSystemPrompt(harness.deps.db, kind) ?? "";
        expect(base.length).toBeGreaterThan(0);
        expect(base).not.toContain("Be very concise");
        expect(base).not.toContain(
          "fewer files, lines, dependencies, and abstractions",
        );
        expect(base).not.toContain("Short mode");
        expect(base).not.toContain("Lean mode");
      }
    }));

  it("sends the block once, then again on a flip, a compaction, a lost copy, and every 20 messages", () =>
    withTestHarness(async (harness) => {
      const { thread } = seedThreadFixture(harness);
      // A new thread in a project that says nothing starts with both on.
      expect(thread.shortMode).toBe(true);
      expect(thread.leanMode).toBe(true);
      const due = (fresh = false) =>
        dueModeInstructions(harness.deps.db, thread.id, fresh);
      expect(due()).toContain(SHORT_MODE_TEXT);
      expect(due()).toBe("");
      // Turning one off is said out loud. Silence would leave the earlier copy standing.
      updateThread(harness.deps.db, harness.deps.hub, thread.id, {
        shortMode: false,
      });
      const flipped = due();
      expect(flipped).toContain(
        "Short mode is off. Earlier Short mode instructions no longer apply",
      );
      expect(flipped).toContain(LEAN_MODE_TEXT);
      expect(due()).toBe("");
      seedStoredEvent(harness.deps, {
        threadId: thread.id,
        sequence: 1,
        scope: threadScope(),
        type: "thread/compacted",
        data: {},
      });
      expect(due()).toContain(LEAN_MODE_TEXT);
      expect(due()).toBe("");
      markModeInstructionsLost(harness.deps.db, thread.id);
      expect(due()).toContain(LEAN_MODE_TEXT);
      const next = Array.from({ length: 20 }, () => due());
      expect(next.filter(Boolean)).toHaveLength(1);
      expect(next[19]).toContain(LEAN_MODE_TEXT);
      // Both off: one explicit block, then quiet, because this harness keeps its own instructions.
      updateThread(harness.deps.db, harness.deps.hub, thread.id, {
        leanMode: false,
      });
      expect(due()).toContain(
        "Lean mode is off. Earlier Lean mode instructions no longer apply",
      );
      expect(Array.from({ length: 25 }, () => due()).filter(Boolean)).toEqual(
        [],
      );
      expect(due(true)).toContain("Lean mode is off");
    }));

  it("leaves a thread from before the toggles exactly as it was", () =>
    withTestHarness(async (harness) => {
      const { project } = seedThreadFixture(harness);
      const adopted = createThread(harness.deps.db, harness.deps.hub, {
        projectId: project.id,
        providerId: "codex",
        status: "idle",
        shortMode: null,
        leanMode: null,
      });
      expect(adopted.shortMode).toBeNull();
      expect(adopted.leanMode).toBeNull();
      expect(dueModeInstructions(harness.deps.db, adopted.id)).toBe("");
      expect(dueModeInstructions(harness.deps.db, adopted.id, true)).toBe("");
      // Until Paul flips one, and then the block states both.
      updateThread(harness.deps.db, harness.deps.hub, adopted.id, {
        shortMode: true,
      });
      const block = dueModeInstructions(harness.deps.db, adopted.id);
      expect(block).toContain(SHORT_MODE_TEXT);
      expect(block).toContain("Lean mode is off");
    }));

  it("takes a project's standing defaults, keeps an explicit pick, and lets a fork follow its source", () =>
    withTestHarness(async (harness) => {
      const { project, thread: source } = seedThreadFixture(harness);
      updateProject(harness.deps.db, harness.deps.hub, project.id, {
        shortModeDefault: false,
        leanModeDefault: false,
      });
      const byDefault = createThread(harness.deps.db, harness.deps.hub, {
        projectId: project.id,
        providerId: "codex",
        status: "idle",
      });
      expect([byDefault.shortMode, byDefault.leanMode]).toEqual([false, false]);
      // Resolved once: moving the project default later doesn't reach back into an open thread.
      updateProject(harness.deps.db, harness.deps.hub, project.id, {
        shortModeDefault: true,
        leanModeDefault: true,
      });
      expect(
        harness.deps.db
          .select()
          .from(threads)
          .where(eq(threads.id, byDefault.id))
          .get()?.shortMode,
      ).toBe(false);
      const picked = createThread(harness.deps.db, harness.deps.hub, {
        projectId: project.id,
        providerId: "codex",
        status: "idle",
        shortMode: false,
        leanMode: true,
      });
      expect([picked.shortMode, picked.leanMode]).toEqual([false, true]);
      updateThread(harness.deps.db, harness.deps.hub, source.id, {
        shortMode: false,
        leanMode: false,
      });
      const fork = createThread(harness.deps.db, harness.deps.hub, {
        projectId: project.id,
        providerId: "codex",
        status: "idle",
        originKind: "fork",
        sourceThreadId: source.id,
      });
      expect([fork.shortMode, fork.leanMode]).toEqual([false, false]);
    }));

  it("gives a cloud ACP harness the block with every message, last", () =>
    withTestHarness(async (harness) => {
      const { project } = seedThreadFixture(harness);
      const acp = createThread(harness.deps.db, harness.deps.hub, {
        projectId: project.id,
        providerId: "acp-opencode",
        status: "idle",
        executionTarget: "cloud",
      });
      // Its driver prepends the starting prompt to every turn, so a block sent once would lose to it.
      for (let i = 0; i < 3; i++)
        expect(dueModeInstructions(harness.deps.db, acp.id)).toContain(
          SHORT_MODE_TEXT,
        );
      updateThread(harness.deps.db, harness.deps.hub, acp.id, {
        shortMode: false,
        leanMode: false,
      });
      for (let i = 0; i < 3; i++)
        expect(dueModeInstructions(harness.deps.db, acp.id)).toContain(
          "Short mode is off",
        );
      // A local ACP thread isn't re-instructed by the Core, so it isn't treated as one.
      const local = createThread(harness.deps.db, harness.deps.hub, {
        projectId: project.id,
        providerId: "acp-opencode",
        status: "idle",
      });
      expect(dueModeInstructions(harness.deps.db, local.id)).toContain(
        SHORT_MODE_TEXT,
      );
      expect(dueModeInstructions(harness.deps.db, local.id)).toBe("");
      // The hand-off: Paul's instructions and the modes are separate blocks, modes last, both hidden
      // by the envelope every chat already knows.
      const sent = prepareCloudInstructionInput(
        { text: "fix it" },
        "Mine.",
        1_000_000,
        dueModeInstructions(harness.deps.db, acp.id),
      );
      expect(sent.text.indexOf("fix it")).toBeLessThan(
        sent.text.indexOf("Mine."),
      );
      expect(sent.text.indexOf("Mine.")).toBeLessThan(
        sent.text.indexOf("Short mode is off"),
      );
      expect(sent.text.match(/<cloudroom_custom_instructions>/g)).toHaveLength(
        2,
      );
    }));

  it("never spends Paul's custom-instructions budget, and a flip doesn't resend his words", () =>
    withTestHarness(async (harness) => {
      const { thread } = setup(harness, "x".repeat(4096));
      const context = { threadId: thread.id, projectId: thread.projectId };
      const message = () =>
        prepareCustomInstructionInput(harness.deps.db, context, {
          input: [{ type: "text", text: "go", mentions: [] }],
          inputGroups: [[{ type: "text", text: "go", mentions: [] }]],
        } as never);
      const first = message();
      expect(first.input).toHaveLength(3);
      // Both added blocks reach the last group too, not just the final part.
      expect(first.inputGroups?.[0]).toHaveLength(3);
      expect(message().input).toHaveLength(1);
      updateThread(harness.deps.db, harness.deps.hub, thread.id, {
        leanMode: false,
      });
      const after = message();
      expect(after.input).toHaveLength(2);
      expect(JSON.stringify(after.input)).toContain("Lean mode is off");
      expect(JSON.stringify(after.input)).not.toContain("x".repeat(100));
    }));
});
