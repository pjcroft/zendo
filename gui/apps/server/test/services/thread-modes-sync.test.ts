import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  cloudroomThreads,
  coreThreadPending,
  ensurePersonalProject,
  getPersonalProject,
  getThread,
  threads,
  updateThread,
} from "@cloudroom/db";
import { cloudroom } from "../../src/services/cloudroom/commands.js";
import { CoreThreadSync } from "../../src/services/cloudroom/core-sync.js";
import { seedThread } from "../helpers/seed.js";
import { createTestAppHarness } from "../helpers/test-app.js";

/** Short / Lean across Macs. The Core owns the shared copy, so these prove this Mac's half against the
 *  contract's list shape, the same way real-delete.test.ts does. */

const URL = "http://core.test";

async function setup() {
  const harness = await createTestAppHarness();
  ensurePersonalProject(harness.db);
  const personal = getPersonalProject(harness.db)!.id;
  const rt = (cloudroom(harness.deps) as any).rt;
  const thread = seedThread(harness.deps, {
    projectId: personal,
    title: "Server thread",
  });
  harness.db
    .update(threads)
    .set({ executionTarget: "cloud" })
    .where(eq(threads.id, thread.id))
    .run();
  harness.db
    .insert(cloudroomThreads)
    .values({
      threadId: thread.id,
      coreUrl: URL,
      sessionId: "cr_modes",
      startRequestId: "start-cr_modes",
      model: "m",
      reasoning: "medium",
      cursor: 10,
    })
    .run();
  return { harness, db: harness.db, hub: harness.deps.hub, rt, thread };
}

const session = (meta: Record<string, unknown> = {}) =>
  ({
    session_id: "cr_modes",
    harness: "claude-code",
    model: "claude-haiku-5-5",
    provider: null,
    state: "idle",
    workspace: null,
    parent_session: null,
    current_request: null,
    queued: 0,
    last_sequence: 10,
    last_activity_ms: 1_700_000_100_000,
    title: "Server thread",
    archived: false,
    parent_thread: null,
    last_app_prompt: { request_id: "app_x", sequence: 5 },
    thread_id: null,
    project_id: null,
    reasoning: "medium",
    pinned: false,
    queue_paused: false,
    last_prompt_state: "completed",
    continued_from: null,
    continuing: null,
    created_at_ms: 1_700_000_000_000,
    attention_at_ms: 1_700_000_100_000,
    meta,
  }) as any;

/** A Core that keeps what it's sent and lists it back, so a round trip is a real one. */
function core(knowsModes: boolean, meta: Record<string, any> = {}) {
  const sent: any[] = [];
  const client: any = {
    listSessions: async () => ({
      total: 1,
      sessions: [session(meta)],
      thread_sync: true,
      ...(knowsModes ? { thread_modes: true } : {}),
    }),
    threadMeta: async (_id: string, patches: any[]) => {
      sent.push(...patches);
      for (const patch of patches)
        meta[patch.field] = {
          value: patch.value,
          changed_at: patch.changed_at,
        };
      return {
        results: patches.map((p) => ({ field: p.field, applied: true })),
        meta,
      };
    },
  };
  return {
    client,
    sent,
    meta,
    list: () => ({
      sessions: [session(meta)],
      ...(knowsModes ? { threadModes: true } : {}),
    }),
  };
}

describe("Short and Lean sync", () => {
  it("offers this Mac's modes to a Core that knows them, and takes the other Mac's word back", async () => {
    const ctx = await setup();
    try {
      const server = core(true);
      await new CoreThreadSync(ctx.rt).run(
        ctx.hub,
        server.client,
        URL,
        server.list() as any,
      );
      expect(server.meta.modes?.value).toEqual({ short: true, lean: true });
      expect(ctx.db.select().from(coreThreadPending).all()).toEqual([]);
      // Paul flips Short off on the other Mac. This one takes it, and doesn't echo it back.
      server.meta.modes = {
        value: { short: false, lean: true },
        changed_at: Date.now() + 1000,
      };
      server.sent.length = 0;
      await new CoreThreadSync(ctx.rt).run(
        ctx.hub,
        server.client,
        URL,
        server.list() as any,
      );
      expect(getThread(ctx.db, ctx.thread.id)).toMatchObject({
        shortMode: false,
        leanMode: true,
      });
      expect(server.sent.filter((p) => p.field === "modes")).toEqual([]);
      expect(
        ctx.db
          .select()
          .from(coreThreadPending)
          .all()
          .filter((r) => r.field === "modes"),
      ).toEqual([]);
      // A value that isn't a boolean is no answer, not an off.
      server.meta.modes = {
        value: { short: "yes", lean: null },
        changed_at: Date.now() + 2000,
      };
      await new CoreThreadSync(ctx.rt).run(
        ctx.hub,
        server.client,
        URL,
        server.list() as any,
      );
      expect(getThread(ctx.db, ctx.thread.id)).toMatchObject({
        shortMode: null,
        leanMode: null,
      });
    } finally {
      await ctx.harness.cleanup();
    }
  });

  it("holds modes back from an older Core without jamming the thread's other edits", async () => {
    const ctx = await setup();
    try {
      // A modes edit and a rename, both waiting.
      ctx.db
        .insert(coreThreadPending)
        .values([
          {
            threadId: ctx.thread.id,
            field: "modes",
            sessionId: "cr_modes",
            requestId: "r-modes",
            valueJson: JSON.stringify({ short: false, lean: true }),
            changedAt: Date.now(),
          },
          {
            threadId: ctx.thread.id,
            field: "title",
            sessionId: "cr_modes",
            requestId: "r-title",
            valueJson: JSON.stringify({
              title: "Renamed here",
              title_fallback: null,
            }),
            changedAt: Date.now(),
          },
        ])
        .run();
      updateThread(ctx.db, ctx.hub, ctx.thread.id, {
        shortMode: false,
        title: "Renamed here",
      });
      const old = core(false);
      await new CoreThreadSync(ctx.rt).run(
        ctx.hub,
        old.client,
        URL,
        old.list() as any,
      );
      // The rename landed. Modes never entered the batch, because the Core validates a batch whole and
      // a refused field would have taken the rename down with it.
      expect(old.sent.map((p) => p.field)).toContain("title");
      expect(old.sent.map((p) => p.field)).not.toContain("modes");
      const waiting = ctx.db.select().from(coreThreadPending).all();
      expect(waiting.map((r) => r.field)).toEqual(["modes"]);
      expect(JSON.parse(waiting[0]!.valueJson)).toEqual({
        short: false,
        lean: true,
      });
      // Once the server has the new build, the same row goes up as saved.
      const updated = core(true, old.meta);
      await new CoreThreadSync(ctx.rt).run(
        ctx.hub,
        updated.client,
        URL,
        updated.list() as any,
      );
      expect(updated.meta.modes?.value).toEqual({ short: false, lean: true });
      expect(ctx.db.select().from(coreThreadPending).all()).toEqual([]);
    } finally {
      await ctx.harness.cleanup();
    }
  });

  it("says nothing about a thread from before the toggles", async () => {
    const ctx = await setup();
    try {
      ctx.db
        .update(threads)
        .set({ shortMode: null, leanMode: null })
        .where(eq(threads.id, ctx.thread.id))
        .run();
      const server = core(true);
      await new CoreThreadSync(ctx.rt).run(
        ctx.hub,
        server.client,
        URL,
        server.list() as any,
      );
      // Claiming "both off" at today's time could beat a Mac where Paul already flipped one.
      expect(server.meta.modes).toBeUndefined();
      expect(getThread(ctx.db, ctx.thread.id)).toMatchObject({
        shortMode: null,
        leanMode: null,
      });
    } finally {
      await ctx.harness.cleanup();
    }
  });
});
