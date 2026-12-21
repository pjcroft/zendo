import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  cloudroomCommands, cloudroomThreads, ensurePersonalProject, events,
  getPersonalProject, threads,
} from "@cloudroom/db";
import { CloudroomError } from "../../src/services/cloudroom/client.js";
import { cursorExceedsHistory, resyncCursorPastEnd } from "../../src/services/cloudroom/cursor-resync.js";
import { projectRecords } from "../../src/services/cloudroom/events.js";
import { binding, commands, cursorResyncs, queuedPrompts } from "../../src/services/cloudroom/store.js";
import { seedThread } from "../helpers/seed.js";
import { createTestAppHarness } from "../helpers/test-app.js";

/** Paul, 2026-12-18: "There's an error there: core cursor exceeds session
 *  history, and for some reason there's the file of all my inputs just
 *  sitting there in a separate window. I don't know what happened."
 *
 *  One desync: the cursor sits past the Core's renumbered history, so no
 *  stream ever connects, so no receipt ever lands, so every message the
 *  Core accepted and finished stays "accepted" in the queue list. This
 *  reconstructs that state faithfully — his data folder is never touched —
 *  and proves the repair Paul asked for: finished turns appear, the stale
 *  queue clears, and nothing is resent. The chair check is his Northwind
 *  thread after install; this is the same shape, on a copy we built. */

const SESSION = "cr_everest_shape";
const MORNING = [
  { id: "app_m1", text: "Open the Northwind dashboard", state: "accepted" },
  { id: "app_m2", text: "Import my bookmarks file", state: "accepted" },
  { id: "app_m3", text: "Summarise what the dashboard shows", state: "accepted" },
  // The response was lost too, so this one never even left "sending" —
  // but the Core has it, finished, and its receipt says so.
  { id: "app_m4", text: "Anything flagged red?", state: "sending" },
] as const;

/** The Core's history in its new numbering: every morning turn finished. */
function coreHistory() {
  const records: any[] = [];
  let sequence = 0;
  const push = (kind: string, data: unknown) =>
    records.push({ session_id: SESSION, sequence: ++sequence, kind, data, timestamp_ms: 1_767_000_000_000 + sequence * 1000 });
  push("native_identity", { id: "native-1" });
  for (const m of MORNING) {
    push("receipt", { request_id: m.id, command: "prompt", state: "accepted", input: { text: m.text } });
    push("state", { state: "starting_turn", request_id: m.id });
    push("receipt", { request_id: m.id, command: "prompt", state: "completed" });
  }
  push("state", { state: "idle" });
  return records;
}

async function desynced() {
  const harness = await createTestAppHarness();
  ensurePersonalProject(harness.db);
  const db = harness.db;
  const thread = seedThread(harness.deps, { projectId: getPersonalProject(db)!.id, title: "Northwind" });
  db.update(threads).set({ executionTarget: "cloud", providerId: "claude-code", status: "active" })
    .where(eq(threads.id, thread.id)).run();
  // Old numbering: far past the Core's new end. The finished turns are
  // missing here; only a stale pre-compaction event remains.
  db.insert(cloudroomThreads).values({
    threadId: thread.id, coreUrl: "http://core.test", sessionId: SESSION,
    startRequestId: "start-1", model: "m", reasoning: "medium", cursor: 9999,
    error: "cursor exceeds session history",
  }).run();
  db.insert(events).values({
    id: "ev-stale", threadId: thread.id, scopeKind: "thread", sequence: 1,
    type: "system/error" as any, data: JSON.stringify({ type: "system/error", message: "stale" }),
    createdAt: Date.now(),
  }).run();
  for (const [i, m] of MORNING.entries()) {
    db.insert(cloudroomCommands).values({
      id: m.id, threadId: thread.id, command: "prompt",
      input: JSON.stringify({ text: m.text }), state: m.state, createdAt: 1000 + i,
    } as any).run();
  }
  // A message the Core truly never saw. No receipt names it, so the
  // repair must not guess: delivery still owns it.
  db.insert(cloudroomCommands).values({
    id: "app_unsent", threadId: thread.id, command: "prompt",
    input: JSON.stringify({ text: "typed while offline" }), state: "sending", createdAt: 2000,
  } as any).run();
  return { harness, db, threadId: thread.id };
}

describe("cursor past the end, queue full of finished messages", () => {
  it("resyncs silently: turns appear, queue clears, zero resends", async () => {
    const { harness, db, threadId } = await desynced();
    try {
      // Before: the screenshot. Every morning input sits in the queue.
      expect(queuedPrompts(db, threadId).map((c) => c.id)).toEqual(
        expect.arrayContaining(MORNING.map((m) => m.id)));
      const records = coreHistory();
      const calls: string[] = [];
      const client = {
        session: async () => { calls.push("GET session"); return { session_id: SESSION, last_sequence: records.at(-1).sequence }; },
        events: async () => { calls.push("GET events"); return records; },
      };
      const outcome = await resyncCursorPastEnd(db, harness.deps.hub, threadId, client as any);
      expect(outcome).toMatchObject({ settled: 4, unmentioned: 1, rebuilt: true, cursor: 0 });
      // Reads only. The repair has no way to send, and didn't.
      expect(calls).toEqual(["GET session", "GET events"]);
      // The queue is already right before any stream restarts, and the
      // message with no receipt keeps its state for delivery.
      expect(commands(db, threadId).filter((c) => c.id !== "app_unsent").every((c) => c.state === "completed")).toBe(true);
      expect(commands(db, threadId).find((c) => c.id === "app_unsent")?.state).toBe("sending");
      expect(binding(db, threadId)?.error).toBeNull();

      // The catch-up stream replays from zero, exactly as it will live.
      projectRecords(db, threadId, records);
      const shown = db.select().from(events).where(eq(events.threadId, threadId)).all();
      const texts = shown.map((e) => e.data).join("\n");
      for (const m of MORNING) expect(texts).toContain(m.text);
      expect(shown.filter((e) => e.type === "turn/completed")).toHaveLength(4);
      expect(texts).not.toContain("stale");
      expect(queuedPrompts(db, threadId)).toEqual([]);
      expect(binding(db, threadId)?.cursor).toBe(records.at(-1).sequence);
      // Still exactly one unsent message, untouched, same request_id.
      expect(commands(db, threadId, "sending").map((c) => c.id)).toEqual(["app_unsent"]);
    } finally { await harness.cleanup(); }
  });


  it("teleported thread: the local half stays, the finished turns still appear", async () => {
    // The blind-review gap (2026-12-18). This branch used to settle the
    // receipts and jump the cursor to the Core's end, so a teleported or
    // imported thread kept its local half and lost every turn that
    // finished during the desync — Paul's exact Northwind symptom, with
    // the queue fixed and the conversation still missing.
    const { harness, db, threadId } = await desynced();
    try {
      // The Mac half of a teleport, plus the teleport command itself.
      db.insert(cloudroomCommands).values({
        id: "teleport-1", threadId, command: "teleport",
        input: "{}", state: "completed", createdAt: 500,
      } as any).run();
      db.insert(events).values({
        id: "ev-local", threadId, scopeKind: "thread", sequence: 2,
        type: "system/operation" as any,
        data: JSON.stringify({ type: "system/operation", message: "the local half, only this Mac has it" }),
        createdAt: 600,
      }).run();
      // One turn arrived in pieces before the desync: started, never
      // finished here. Its fragment must not double when it replays.
      db.insert(events).values({
        id: "ev-fragment", threadId, scopeKind: "turn", turnId: "app_m1", sequence: 3,
        type: "turn/started" as any,
        data: JSON.stringify({ type: "turn/started", scope: { kind: "turn", turnId: "app_m1" } }),
        createdAt: 700,
      }).run();
      const records = coreHistory();
      const calls: string[] = [];
      const client = {
        session: async () => { calls.push("GET session"); return { session_id: SESSION, last_sequence: records.at(-1).sequence }; },
        events: async () => { calls.push("GET events"); return records; },
      };
      const outcome = await resyncCursorPastEnd(db, harness.deps.hub, threadId, client as any);
      expect(outcome).toMatchObject({ rebuilt: false, replayedTurns: 4, cursor: records.at(-1).sequence });
      expect(calls).toEqual(["GET session", "GET events"]); // reads only, zero resends

      const shown = db.select().from(events).where(eq(events.threadId, threadId)).all();
      const texts = shown.map((e) => e.data).join("\n");
      // The local half never moved...
      expect(texts).toContain("the local half, only this Mac has it");
      // ...and every finished turn is in the conversation, once.
      for (const m of MORNING) expect(texts).toContain(m.text);
      expect(shown.filter((e) => e.type === "turn/completed")).toHaveLength(4);
      expect(shown.filter((e) => e.type === "turn/started" && e.turnId === "app_m1")).toHaveLength(1);
      expect(queuedPrompts(db, threadId)).toEqual([]);
      expect(binding(db, threadId)?.cursor).toBe(records.at(-1).sequence);
      expect(binding(db, threadId)?.error).toBeNull();
      // Still exactly one unsent message, untouched, same request_id.
      expect(commands(db, threadId, "sending").map((c) => c.id)).toEqual(["app_unsent"]);
      // Running the repair again changes nothing: the cursor is healthy.
      expect(await resyncCursorPastEnd(db, harness.deps.hub, threadId, client as any)).toBeNull();
      expect(db.select().from(events).where(eq(events.threadId, threadId)).all()).toHaveLength(shown.length);
    } finally { await harness.cleanup(); }
  });

  it("leaves a healthy cursor alone", async () => {
    const { harness, db, threadId } = await desynced();
    try {
      const client = {
        session: async () => ({ session_id: SESSION, last_sequence: 9999 }),
        events: async () => { throw new Error("must not read history"); },
      };
      expect(await resyncCursorPastEnd(db, harness.deps.hub, threadId, client as any)).toBeNull();
      expect(binding(db, threadId)?.cursor).toBe(9999);
    } finally { await harness.cleanup(); }
  });

  it("repairs once when two streams hit the same 409 together", async () => {
    const { harness, db, threadId } = await desynced();
    try {
      const records = coreHistory();
      const calls: string[] = [];
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const client = {
        session: async () => { calls.push("GET session"); return { session_id: SESSION, last_sequence: records.at(-1).sequence }; },
        events: async () => { calls.push("GET events"); await held; return records; },
      };
      const first = resyncCursorPastEnd(db, harness.deps.hub, threadId, client as any);
      const second = resyncCursorPastEnd(db, harness.deps.hub, threadId, client as any);
      // Delivery stays paused for the whole repair, not until the first caller is done.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(cursorResyncs.has(threadId)).toBe(true);
      expect(calls).toEqual(["GET session", "GET events"]);
      release();
      const [a, b] = await Promise.all([first, second]);
      expect(a).toMatchObject({ settled: 4, rebuilt: true });
      expect(b).toBe(a);
      expect(calls).toEqual(["GET session", "GET events"]);
      expect(cursorResyncs.has(threadId)).toBe(false);
      // A later desync isn't blocked by the finished one.
      expect(await resyncCursorPastEnd(db, harness.deps.hub, threadId, client as any)).toBeNull();
    } finally { await harness.cleanup(); }
  });

  it("recognises the refusal from new and old Cores", () => {
    expect(cursorExceedsHistory(new CloudroomError("This thread is resyncing with the core.", 409, "cursor_exceeds_history"))).toBe(true);
    expect(cursorExceedsHistory(new CloudroomError("Cloudroom rejected the request (HTTP 409): cursor exceeds session history", 409))).toBe(true);
    expect(cursorExceedsHistory(new CloudroomError("session not found", 404))).toBe(false);
  });
});
