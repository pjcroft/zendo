import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  archiveThread,
  cloudroomCommands,
  cloudroomThreads,
  coreThreadPending,
  coreThreadSync,
  ensurePersonalProject,
  events,
  getPersonalProject,
  getThread,
  pluginKv,
  queuedThreadMessages,
  threads,
  deletedThreadAt,
} from "@cloudroom/db";
import { cloudroom } from "../../src/services/cloudroom/commands.js";
import {
  CorePurgeSync,
  readCoreSessionList,
  readCoreStorage,
} from "../../src/services/cloudroom/core-purge-sync.js";
import { CoreThreadSync } from "../../src/services/cloudroom/core-sync.js";
import { seedThread } from "../helpers/seed.js";
import { createTestAppHarness } from "../helpers/test-app.js";

/** Real delete (Paul, 2026-12-17: "When I delete something, I want it gone
 *  forever. That's the purpose of delete."), the GUI half. The Core client
 *  still strips the new list fields at the time of writing, so the sync
 *  tests hand CoreThreadSync/CorePurgeSync the contract's list shape
 *  directly; they prove this Mac's half, not the wire. */

const CANARY = "CANARY-7f3d9a-real-delete";
const URL = "http://core.test";

async function setup() {
  const harness = await createTestAppHarness();
  ensurePersonalProject(harness.db);
  const personal = getPersonalProject(harness.db)!.id;
  const rt = (cloudroom(harness.deps) as any).rt;
  return { harness, db: harness.db, hub: harness.deps.hub, personal, rt };
}

function cloudThread(ctx: Awaited<ReturnType<typeof setup>>, args: {
  session: string; title?: string; parentThreadId?: string; sourceThreadId?: string;
  visibility?: "visible" | "hidden"; cursor?: number; originKind?: any;
}) {
  const thread = seedThread(ctx.harness.deps, {
    projectId: ctx.personal, title: args.title ?? "Server thread",
    parentThreadId: args.parentThreadId ?? null, sourceThreadId: args.sourceThreadId ?? null,
    visibility: args.visibility, originKind: args.originKind,
  });
  ctx.db.update(threads).set({ executionTarget: "cloud" }).where(eq(threads.id, thread.id)).run();
  ctx.db.insert(cloudroomThreads).values({
    threadId: thread.id, coreUrl: URL, sessionId: args.session,
    startRequestId: `start-${args.session}`, model: "m", reasoning: "medium",
    cursor: args.cursor ?? 0,
  }).run();
  return thread;
}

let seq = 0;
function addEvent(ctx: any, threadId: string, data: unknown, type = "client/turn/requested") {
  seq += 1;
  ctx.db.insert(events).values({
    id: `ev-${seq}-${threadId}`, threadId, scopeKind: "thread", sequence: seq,
    type: type as any, data: JSON.stringify(data), createdAt: Date.now(),
  }).run();
}

const session = (overrides: Record<string, unknown> = {}) => ({
  session_id: "cr_one", harness: "claude-code", model: "claude-haiku-5-5", provider: null,
  state: "idle", workspace: null, parent_session: null, current_request: null, queued: 0,
  last_sequence: 10, last_activity_ms: 1_700_000_100_000, title: null, archived: false,
  parent_thread: null, last_app_prompt: { request_id: "app_x", sequence: 5 },
  thread_id: null, project_id: null, reasoning: "medium", pinned: false, queue_paused: false,
  last_prompt_state: "completed", continued_from: null, continuing: null,
  created_at_ms: 1_700_000_000_000, attention_at_ms: 1_700_000_100_000, meta: {},
  ...overrides,
} as any);

async function deleteViaRoute(ctx: any, id: string) {
  return ctx.harness.app.request(`/api/v1/threads/${id}`, {
    method: "DELETE", headers: { "content-type": "application/json" },
    body: JSON.stringify({ childThreadsConfirmed: true }),
  });
}

async function grepDir(dir: string, needle: string): Promise<string[]> {
  const hits: string[] = [];
  const walk = async (at: string): Promise<void> => {
    for (const entry of await readdir(at, { withFileTypes: true }).catch(() => [])) {
      const path = join(at, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if ((await readFile(path).catch(() => Buffer.alloc(0))).includes(needle)) hits.push(path);
    }
  };
  await walk(dir);
  return hits;
}

describe("real delete on this Mac", () => {
  it("leaves the canary nowhere: rows, database bytes, attachment, snapshot, outbox content", async () => {
    const ctx = await setup();
    try {
      const thread = cloudThread(ctx, { session: "cr_canary", title: `Title ${CANARY}` });
      const dir = join(ctx.harness.config.dataDir, "attachments", ctx.personal);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "notes.txt"), `attachment ${CANARY}`);
      addEvent(ctx, thread.id, { input: [
        { type: "text", text: `message ${CANARY}` },
        { type: "localFile", path: "notes.txt" },
      ] });
      ctx.db.insert(coreThreadSync).values({
        threadId: thread.id, coreThreadId: thread.id, sessionId: "cr_canary",
        seenJson: JSON.stringify({ title: { value: { title: CANARY } } }), updatedAt: Date.now(),
      }).run();
      ctx.db.insert(coreThreadPending).values({
        threadId: thread.id, field: "title", sessionId: "cr_canary", requestId: "r1",
        valueJson: JSON.stringify({ title: CANARY }), changedAt: Date.now(),
      }).run();
      ctx.db.insert(pluginKv).values({
        pluginId: "p", key: `thread:${thread.id}`, value: CANARY, updatedAt: Date.now(),
      }).run();
      ctx.db.insert(cloudroomCommands).values({
        id: "cmd-canary", threadId: thread.id, command: "prompt",
        input: JSON.stringify({ text: CANARY }), state: "completed", createdAt: Date.now(),
      } as any).run();

      const response = await deleteViaRoute(ctx, thread.id);
      expect(response.status).toBe(200);
      expect(getThread(ctx.db, thread.id)).toBeFalsy();
      // The whole database as bytes: secure_delete means freed pages don't keep the words.
      expect(ctx.db.$client.serialize().includes(CANARY)).toBe(false);
      expect(await grepDir(ctx.harness.config.dataDir, CANARY)).toEqual([]);
      // Only the ID-only tombstone waits for the Core.
      const pending = ctx.db.select().from(coreThreadPending).all();
      expect(pending.map((row) => row.field)).toEqual(["gone"]);
      expect(JSON.stringify(pending)).not.toContain(CANARY);
    } finally { await ctx.harness.cleanup(); }
  });

  it("keeps an attachment another thread still references", async () => {
    const ctx = await setup();
    try {
      const a = cloudThread(ctx, { session: "cr_a" });
      const b = cloudThread(ctx, { session: "cr_b" });
      const dir = join(ctx.harness.config.dataDir, "attachments", ctx.personal);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "shared.txt"), "shared");
      for (const t of [a, b]) addEvent(ctx, t.id, { input: [{ type: "localFile", path: "shared.txt" }] });
      expect((await deleteViaRoute(ctx, a.id)).status).toBe(200);
      expect(await readFile(join(dir, "shared.txt"), "utf8")).toBe("shared");
      expect((await deleteViaRoute(ctx, b.id)).status).toBe(200);
      await expect(readFile(join(dir, "shared.txt"))).rejects.toThrow();
    } finally { await ctx.harness.cleanup(); }
  });

  it("takes children, grandchildren and archived side chats; a child alone leaves the parent", async () => {
    const ctx = await setup();
    try {
      const parent = cloudThread(ctx, { session: "cr_p" });
      const child = cloudThread(ctx, { session: "cr_c", parentThreadId: parent.id });
      const grandchild = cloudThread(ctx, { session: "cr_g", parentThreadId: child.id });
      const side = cloudThread(ctx, { session: "cr_s", sourceThreadId: parent.id, visibility: "hidden" });
      archiveThread(ctx.db, ctx.hub, side.id);
      const summary = await (await ctx.harness.app.request(`/api/v1/threads/${parent.id}/child-summary`)).json();
      expect(summary.descendantCount).toBe(3);

      expect((await deleteViaRoute(ctx, grandchild.id)).status).toBe(200);
      expect(getThread(ctx.db, parent.id)).toBeTruthy();
      expect(getThread(ctx.db, child.id)).toBeTruthy();

      expect((await deleteViaRoute(ctx, parent.id)).status).toBe(200);
      for (const t of [parent, child, side]) expect(getThread(ctx.db, t.id)).toBeFalsy();
      const gone = ctx.db.select().from(coreThreadPending).all().filter((r) => r.field === "gone");
      expect(new Set(gone.map((r) => r.sessionId))).toEqual(new Set(["cr_p", "cr_c", "cr_g", "cr_s"]));
    } finally { await ctx.harness.cleanup(); }
  });

  it("sends nothing to the Core for a local thread", async () => {
    const ctx = await setup();
    try {
      const local = seedThread(ctx.harness.deps, { projectId: ctx.personal, title: "Local only" });
      addEvent(ctx, local.id, { input: [{ type: "text", text: CANARY }] });
      expect((await deleteViaRoute(ctx, local.id)).status).toBe(200);
      expect(getThread(ctx.db, local.id)).toBeFalsy();
      expect(ctx.db.select().from(coreThreadPending).all()).toEqual([]);
      expect(ctx.db.$client.serialize().includes(CANARY)).toBe(false);
    } finally { await ctx.harness.cleanup(); }
  });
});

describe("purge sync", () => {
  it("converges a Mac that was offline through a purge, drops queued edits, never resurrects", async () => {
    const ctx = await setup();
    try {
      const parent = cloudThread(ctx, { session: "cr_dead", title: CANARY });
      const child = cloudThread(ctx, { session: "cr_dead_child", parentThreadId: parent.id });
      addEvent(ctx, parent.id, { input: [{ type: "text", text: CANARY }] });
      ctx.db.insert(coreThreadPending).values([
        { threadId: parent.id, field: "title", sessionId: "cr_dead", requestId: "r1", valueJson: JSON.stringify({ title: CANARY }), changedAt: Date.now() },
        { threadId: parent.id, field: "gone", sessionId: "cr_dead", requestId: "r2", valueJson: JSON.stringify({ reason: "deleted" }), changedAt: Date.now() },
      ]).run();
      const sent: unknown[] = [];
      const client: any = {
        listSessions: async () => ({ total: 0, sessions: [], thread_sync: true }),
        threadMeta: async (...args: unknown[]) => { sent.push(args); return { results: [], meta: {} }; },
      };
      const list = {
        sessions: [], generation: "gen-2",
        tombstones: [{ session_id: "cr_dead", deleted_at_ms: Date.now() }],
        storage: { live: 0, archived: 0, tombstones: 1, journal_bytes: 123 },
      };
      await new CoreThreadSync(ctx.rt).run(ctx.hub, client, URL, list as any);
      expect(getThread(ctx.db, parent.id)).toBeFalsy();
      expect(getThread(ctx.db, child.id)).toBeFalsy();
      expect(ctx.db.select().from(coreThreadPending).all()).toEqual([]);
      expect(sent).toEqual([]);
      expect(ctx.db.$client.serialize().includes(CANARY)).toBe(false);
      expect(readCoreStorage(ctx.db)).toMatchObject({ tombstones: 1, journal_bytes: 123 });
      // A second pass with the same news changes nothing and offers nothing back.
      await new CoreThreadSync(ctx.rt).run(ctx.hub, client, URL, list as any);
      expect(ctx.db.select().from(threads).all().filter((t) => t.id === parent.id)).toEqual([]);
      expect(sent).toEqual([]);
    } finally { await ctx.harness.cleanup(); }
  });

  it("remaps caught-up cursors, rebuilds changed threads, keeps local-only history", async () => {
    const ctx = await setup();
    try {
      const caught = cloudThread(ctx, { session: "cr_caught", cursor: 500 });
      const changed = cloudThread(ctx, { session: "cr_changed", cursor: 500 });
      const local = cloudThread(ctx, { session: "cr_local", cursor: 500, originKind: "import" });
      for (const t of [caught, changed, local]) addEvent(ctx, t.id, { input: [{ type: "text", text: `history-${t.id}` }] });
      const purge = new CorePurgeSync(ctx.rt);
      const before = (activity: number) => [
        session({ session_id: "cr_caught", last_sequence: 500, last_activity_ms: 1000 }),
        session({ session_id: "cr_changed", last_sequence: 500, last_activity_ms: activity }),
        session({ session_id: "cr_local", last_sequence: 500, last_activity_ms: 1000 }),
      ];
      purge.remember(URL, { sessions: before(1000), generation: "gen-1" });
      purge.apply(ctx.hub, URL, {
        generation: "gen-2",
        sessions: [
          session({ session_id: "cr_caught", last_sequence: 40, last_activity_ms: 1000 }),
          session({ session_id: "cr_changed", last_sequence: 60, last_activity_ms: 2000 }),
          session({ session_id: "cr_local", last_sequence: 30, last_activity_ms: 2000 }),
        ],
      });
      const binding = (id: string) => ctx.db.select().from(cloudroomThreads).where(eq(cloudroomThreads.threadId, id)).get()!;
      const history = (id: string) => ctx.db.select().from(events).where(eq(events.threadId, id)).all();
      expect(binding(caught.id).cursor).toBe(40);
      expect(history(caught.id)).toHaveLength(1); // untouched: no replay, no duplicates
      expect(binding(changed.id).cursor).toBe(0);
      expect(history(changed.id)).toHaveLength(0); // rebuilt from the Core by the ordinary stream
      expect(getThread(ctx.db, changed.id)).toBeTruthy();
      // One past the end, deliberately (build 57's cursor resync):
      // the Core's refusal is what hands the thread to the merge.
      // This test still said 30, so it had been failing unnoticed
      // until the smoke gate ran it on 2026-12-20.
      expect(binding(local.id).cursor).toBe(31);
      expect(history(local.id)).toHaveLength(1); // history only this Mac has is never wiped
    } finally { await ctx.harness.cleanup(); }
  });

  it("treats an older Core's missing fields as nothing to do", async () => {
    const ctx = await setup();
    try {
      const thread = cloudThread(ctx, { session: "cr_old", cursor: 500 });
      addEvent(ctx, thread.id, { input: [{ type: "text", text: "keep me" }] });
      const list = readCoreSessionList({ sessions: [session({ session_id: "cr_old", last_sequence: 500 })] } as any);
      expect(list).toEqual({ sessions: expect.any(Array) });
      expect(new CorePurgeSync(ctx.rt).apply(ctx.hub, URL, list)).toBe(0);
      expect(getThread(ctx.db, thread.id)).toBeTruthy();
      // Malformed fields don't become deletes either.
      const junk = readCoreSessionList({ sessions: [], generation: 7, tombstones: [{ nope: true }, null], storage: { live: "x" } } as any);
      expect(junk.generation).toBeFalsy();
      expect(junk.tombstones).toEqual([]);
      expect(junk.storage).toBeFalsy();
      expect(ctx.db.select().from(queuedThreadMessages).all()).toEqual([]);
    } finally { await ctx.harness.cleanup(); }
  });

  it("answers a repeat delete from the ledger, children included (build 56)", async () => {
    const ctx = await setup();
    try {
      const parent = cloudThread(ctx, { session: "cr_ledger" });
      const child = cloudThread(ctx, { session: "cr_ledger_child", parentThreadId: parent.id });
      const first = await deleteViaRoute(ctx, parent.id);
      expect(first.status).toBe(200);
      expect(await first.json()).toEqual({ ok: true });
      // The response Paul's app might never have seen: the retry succeeds
      // instead of 404ing, and the child is in the ledger too.
      const repeat = await deleteViaRoute(ctx, parent.id);
      expect(repeat.status).toBe(200);
      expect(await repeat.json()).toEqual({ ok: true, alreadyDeleted: true });
      expect(deletedThreadAt(ctx.db, child.id)).not.toBeNull();
      // A thread that never existed still 404s.
      expect((await deleteViaRoute(ctx, "thr_never_existed")).status).toBe(404);
    } finally { await ctx.harness.cleanup(); }
  });
});
