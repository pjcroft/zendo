import { createServer } from "node:http";
import { once } from "node:events";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import {
  archiveThread,
  cloudroomThreads,
  coreThreadPending,
  coreThreadSync,
  ensurePersonalProject,
  getPersonalProject,
  getThread,
  markThreadDeleted,
  pinThread,
  projects,
  threads,
  unarchiveThread,
  updateThread,
} from "@cloudroom/db";
import { cloudroom } from "../../src/services/cloudroom/commands.js";
import { captureNewThread, recordPending } from "../../src/services/cloudroom/core-meta.js";
import { deleteThreadOnMac } from "../../src/services/threads/thread-lifecycle.js";
import { NotificationBuffer } from "../../src/services/lib/notification-buffer.js";
import { seedThread } from "../helpers/seed.js";
import { createTestAppHarness } from "../helpers/test-app.js";

/** Zendo cross-Mac sync, tested as the invariant Paul stated: two GUIs, one
 *  Core, and the same server threads on both — while a local thread never
 *  appears in any request the Core receives. The fake Core mirrors the Rust
 *  metadata rules (last writer wins per field, `gone` terminal, a real title
 *  over a fallback, the API's patch limits refused batch-whole); those rules
 *  have their own tests in core/src/session/state.rs. */

type Meta = Record<string, { value: Record<string, unknown>; changed_at: number; request_id: string }>;
type Fixture = Record<string, unknown> & { session_id: string; meta: Meta };

const session = (overrides: Record<string, unknown> = {}): Fixture => ({
  session_id: "cr_one",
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
  title: null,
  archived: false,
  parent_thread: null,
  last_app_prompt: { request_id: "app_x", sequence: 5 },
  thread_id: "thr_one",
  project_id: null,
  reasoning: "medium",
  pinned: false,
  queue_paused: false,
  last_prompt_state: "completed",
  continued_from: null,
  continuing: null,
  created_at_ms: 1_700_000_000_000,
  attention_at_ms: 1_700_000_100_000,
  meta: {},
  ...overrides,
} as Fixture);

async function setup() {
  const sessions = new Map<string, Fixture>();
  const requests: string[] = [];
  const control = { failMeta: false };
  const core = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString();
    if (body) requests.push(body);
    const json = (value: unknown, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); };
    if (req.url === "/v1/health") return json({});
    if (req.url === "/v1/ready") return json({ ready: true });
    if (req.url?.startsWith("/v1/capabilities")) return json({ version: 1, repository: "/test", stop: true, resume: true, launch_settings: true, thread_sync: true, thread_modes: true, harnesses: [{ id: "claude-code", model: "claude-haiku-5-5" }, { id: "codex", model: "gpt-x" }] });
    if (req.url?.includes("/stream")) { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.end(); return; }
    if (req.url === "/v1/sessions" && req.method === "GET") {
      return json({ total: sessions.size, thread_sync: true, thread_modes: true, sessions: [...sessions.values()] });
    }
    const meta = /^\/v1\/sessions\/([^/]+)\/thread-meta$/.exec(req.url ?? "");
    if (meta && req.method === "POST") {
      if (control.failMeta) return json({ error: "down" }, 503);
      const held = sessions.get(decodeURIComponent(meta[1]!));
      if (!held) return json({ error: "not found" }, 404);
      const patches = JSON.parse(body).patches;
      // The Rust API validates a batch whole and refuses it with one 409, naming no patch.
      const named = (value: Record<string, unknown>) => typeof value.title === "string" && value.title.length > 0;
      if (patches.length > 16 || patches.some((patch: any) => JSON.stringify(patch.value).length > 8192
        || (typeof patch.value.title === "string" && ([...patch.value.title].length > 2000 || /[\u0000-\u0008\u000b-\u001f]/.test(patch.value.title)))
        || (patch.field === "gone" && !["deleted", "local"].includes(patch.value.reason)))) {
        return json({ error: "Invalid thread metadata patch" }, 409);
      }
      const results = [];
      for (const patch of patches) {
        const current = held.meta[patch.field];
        const applied = patch.field === "gone"
          ? !held.meta.gone
          : !held.meta.gone && (!current
            || (patch.field === "title" && named(patch.value) !== named(current.value)
              ? named(patch.value)
              : patch.changed_at > current.changed_at
                || (patch.changed_at === current.changed_at && patch.request_id > current.request_id)));
        if (applied) {
          held.meta[patch.field] = { value: patch.value, changed_at: patch.changed_at, request_id: patch.request_id };
          if (patch.field === "title") held.title = patch.value.title;
          if (patch.field === "archived") held.archived = patch.value.archived_at !== null;
          if (patch.field === "gone") held.archived = true;
          if (patch.field === "reasoning") held.reasoning = patch.value.reasoning;
        }
        results.push({ field: patch.field, applied });
      }
      return json({ id: held.session_id, results, meta: held.meta }, 202);
    }
    return json({});
  });
  core.listen(0, "127.0.0.1");
  await once(core, "listening");
  const address = core.address();
  if (!address || typeof address === "string") throw new Error("fixture did not listen");
  const url = `http://127.0.0.1:${address.port}`;

  const mac = async () => {
    const harness = await createTestAppHarness();
    ensurePersonalProject(harness.db);
    const service = cloudroom(harness.deps);
    await service.configure({ url, token: "x".repeat(40) });
    const sync = async () => {
      const buffer = new NotificationBuffer();
      const changed = await service.syncSelfHostedCoreSessions(buffer);
      service.quietly(null, () => buffer.flushInto(harness.deps.hub));
      return changed;
    };
    return { harness, db: harness.db, hub: harness.deps.hub, service, sync, personal: getPersonalProject(harness.db)!.id };
  };
  const a = await mac();
  const b = await mac();
  const cleanup = async () => {
    a.service.stop(); b.service.stop();
    core.closeAllConnections();
    await new Promise<void>((resolve) => core.close(() => resolve()));
    await a.harness.cleanup(); await b.harness.cleanup();
  };
  return { sessions, requests, control, url, a, b, cleanup };
}

type Mac = Awaited<ReturnType<typeof setup>>["a"];

/** A server thread as creating one leaves it: the row, its Core binding, and the outbox capture. */
function serverThread(mac: Mac, url: string, sessionId: string, args: Parameters<typeof seedThread>[1]) {
  const thread = seedThread(mac.harness.deps, args);
  mac.db.update(threads).set({ executionTarget: "cloud" }).where(eq(threads.id, thread.id)).run();
  mac.db.insert(cloudroomThreads).values({
    threadId: thread.id, coreUrl: url, sessionId, startRequestId: sessionId, model: "claude-haiku-5-5", reasoning: "medium",
  }).run();
  captureNewThread(mac.db, thread.id);
  return getThread(mac.db, thread.id)!;
}

const rows = (mac: Mac) => mac.db.select().from(threads).all();
const bindingOf = (mac: Mac, threadId: string) =>
  mac.db.select().from(cloudroomThreads).where(eq(cloudroomThreads.threadId, threadId)).get();

it("shows the same server thread, child and state on both Macs, and never sends a local one", async () => {
  const { sessions, requests, url, a, b, cleanup } = await setup();
  try {
    // A project the other Mac can prove, by its repository.
    a.db.insert(projects).values({ id: "proj_a_scripts", name: "Scripts", gitRemoteUrl: "https://github.com/pjcroft/scripts.git", createdAt: 1, updatedAt: 1 }).run();
    const thread = serverThread(a, url, "cr_one", { projectId: "proj_a_scripts", title: "Draft name", titleFallback: "first prompt words" });
    sessions.set("cr_one", session({ thread_id: thread.id }));
    // A local thread with a name nothing may carry to the Core.
    const local = seedThread(a.harness.deps, { projectId: a.personal, title: "LOCAL-ONLY-SECRET-NAME" });
    updateThread(a.db, a.hub, local.id, { title: "LOCAL-ONLY-SECRET-NAME-2" });
    pinThread(a.db, a.hub, { threadId: local.id });

    await a.sync();
    await b.sync();
    const onB = getThread(b.db, thread.id);
    expect(onB?.title).toBe("Draft name");
    expect(onB?.createdAt).toBe(1_700_000_000_000);
    expect(b.db.select().from(projects).all().some((p) => p.gitRemoteUrl?.includes("scripts"))).toBe(true);
    expect(onB?.projectId).not.toBe(b.personal);

    // Everything below happens on A while B is "closed" — no sync calls at all.
    updateThread(a.db, a.hub, thread.id, { title: "Renamed on the MacBook" });
    pinThread(a.db, a.hub, { threadId: thread.id });
    a.db.update(threads).set({ pinSortKey: "a0V" }).where(eq(threads.id, thread.id)).run();
    a.hub.notifyThread(thread.id, ["pin-state-changed"], { projectId: thread.projectId });
    sessions.set("cr_child", session({
      session_id: "cr_child", thread_id: "thr_child", parent_session: "cr_one",
      title: "Child that finished overnight", last_app_prompt: null, state: "idle",
      last_prompt_state: "failed", attention_at_ms: 1_700_000_200_000, last_sequence: 40,
    }));
    const held = sessions.get("cr_one")!;
    held.state = "running"; held.current_request = "req_9"; held.queued = 2; held.last_sequence = 30;
    held.model = "claude-sonnet-5-5"; held.reasoning = "high";
    await a.sync();

    await b.sync();
    const seen = getThread(b.db, thread.id)!;
    expect(seen.title).toBe("Renamed on the MacBook");
    expect(seen.pinnedAt).not.toBeNull();
    expect(seen.pinSortKey).toBe("a0V");
    expect(seen.status).toBe("active");
    expect(bindingOf(b, thread.id)?.model).toBe("claude-sonnet-5-5");
    expect(bindingOf(b, thread.id)?.reasoning).toBe("high");
    const child = getThread(b.db, "thr_child")!;
    expect(child.parentThreadId).toBe(thread.id);
    expect(child.title).toBe("Child that finished overnight");
    expect(child.status).toBe("error"); // idle with a failed last prompt isn't idle
    expect(child.latestAttentionAt).toBe(1_700_000_200_000); // the Core's clock, not B's replay

    // Archive, then restore, each while B isn't looking. The restore is the one the old build re-archived.
    held.state = "idle"; held.current_request = null; held.queued = 0;
    archiveThread(a.db, a.hub, thread.id);
    a.service.archive(thread.id);
    await a.sync();
    await b.sync();
    expect(getThread(b.db, thread.id)?.archivedAt).not.toBeNull();
    unarchiveThread(a.db, a.hub, thread.id);
    await a.service.restore(thread.id);
    await a.sync();
    await b.sync();
    expect(getThread(b.db, thread.id)?.archivedAt).toBeNull();
    await b.sync();
    expect(getThread(b.db, thread.id)?.archivedAt).toBeNull();

    // The other direction, and a reparent to the top.
    updateThread(b.db, b.hub, "thr_child", { parentThreadId: null });
    updateThread(b.db, b.hub, thread.id, { title: "Renamed back on the Studio" });
        await b.sync();
    await a.sync();
    expect(getThread(a.db, thread.id)?.title).toBe("Renamed back on the Studio");
    expect(getThread(a.db, "thr_child")?.parentThreadId).toBeNull();

    expect(requests.join("\n")).not.toContain("LOCAL-ONLY");
    expect(rows(b).some((row) => row.id === local.id)).toBe(false);
  } finally { await cleanup(); }
});

it("keeps offline edits, lets the newer edit win, and makes a delete stick", async () => {
  const { sessions, control, url, a, b, cleanup } = await setup();
  try {
    const thread = serverThread(a, url, "cr_one", { projectId: a.personal, title: "Start" });
    sessions.set("cr_one", session({ thread_id: thread.id }));
    await a.sync(); await b.sync();

    // The Core is unreachable for writes: the rename stays saved here, and the pull in the same pass
    // doesn't revert it.
    control.failMeta = true;
    updateThread(a.db, a.hub, thread.id, { title: "Renamed while offline" });
    await a.sync();
    expect(getThread(a.db, thread.id)?.title).toBe("Renamed while offline");
        expect(a.db.select().from(coreThreadPending).all()).toHaveLength(1);
    // B renames it later, and B's edit reaches the Core first.
    control.failMeta = false;
    const waiting = a.db.select().from(coreThreadPending).all()[0]!;
    a.db.update(coreThreadPending).set({ changedAt: waiting.changedAt - 60_000 }).run();
    updateThread(b.db, b.hub, thread.id, { title: "The newer name" });
    await b.sync();
    await a.sync();
    expect(getThread(a.db, thread.id)?.title).toBe("The newer name"); // the stale edit lost, cleanly
    expect(a.db.select().from(coreThreadPending).all()).toHaveLength(0);

    // An offline edit that is still the newest lands when the Core comes back.
    control.failMeta = true;
    updateThread(a.db, a.hub, thread.id, { title: "Offline again" });
    await a.sync();
    control.failMeta = false;
    await a.sync(); await b.sync();
    expect(getThread(b.db, thread.id)?.title).toBe("Offline again");

    // Delete: a tombstone, so the other Mac deletes its row instead of archiving or re-adopting it.
    a.service.remove(thread.id);
    markThreadDeleted(a.db, a.hub, { threadId: thread.id });
    await a.sync(); await b.sync();
    expect(getThread(b.db, thread.id)?.deletedAt).not.toBeNull();
    await b.sync(); await a.sync();
    expect(rows(b).filter((row) => !row.deletedAt)).toHaveLength(0);
    expect(rows(a).filter((row) => !row.deletedAt)).toHaveLength(0);
  } finally { await cleanup(); }
});

it("backfills existing titles onto adopted rows, and a switch rebinds instead of duplicating", async () => {
  const { sessions, url, a, b, cleanup } = await setup();
  try {
    // Before sync: the MacBook holds the real title and pin, the Studio adopted the session as a blank
    // "Core session" under a different ID, and the Core holds neither.
    const mine = seedThread(a.harness.deps, { projectId: a.personal, title: "The real existing title", titleFallback: "words" });
    a.db.update(threads).set({ executionTarget: "cloud" }).where(eq(threads.id, mine.id)).run();
    a.db.insert(cloudroomThreads).values({ threadId: mine.id, coreUrl: url, sessionId: "cr_old", startRequestId: "old", model: "claude-haiku-5-5", reasoning: "medium" }).run();
    pinThread(a.db, a.hub, { threadId: mine.id });
    const adopted = seedThread(b.harness.deps, { projectId: b.personal, title: null, titleFallback: "Core session" });
    b.db.update(threads).set({ executionTarget: "cloud", title: null }).where(eq(threads.id, adopted.id)).run();
    b.db.insert(cloudroomThreads).values({ threadId: adopted.id, coreUrl: url, sessionId: "cr_old", startRequestId: "old", model: "claude-haiku-5-5", reasoning: "medium" }).run();
    sessions.set("cr_old", session({ session_id: "cr_old", thread_id: mine.id }));

    await b.sync(); // the Studio first: it has nothing to offer, and must not claim the title field
    await a.sync();
    await b.sync();
    expect(getThread(b.db, adopted.id)?.title).toBe("The real existing title");
    expect(getThread(b.db, adopted.id)?.pinnedAt).not.toBeNull();
    expect(rows(b)).toHaveLength(1);

    // A harness switch on the Core: a new session continues the old, and B even has the duplicate the old
    // pass would have adopted beside the original.
    const duplicate = seedThread(b.harness.deps, { projectId: b.personal, title: null, titleFallback: "Core session" });
    b.db.update(threads).set({ executionTarget: "cloud", title: null }).where(eq(threads.id, duplicate.id)).run();
    b.db.insert(cloudroomThreads).values({ threadId: duplicate.id, coreUrl: url, sessionId: "cr_new", startRequestId: "new", model: "gpt-x", reasoning: "high" }).run();
    sessions.get("cr_old")!.state = "closed";
    sessions.set("cr_new", session({
      session_id: "cr_new", thread_id: mine.id, continued_from: "cr_old", harness: "codex", model: "gpt-x",
      reasoning: "high", title: "The real existing title", last_sequence: 60,
      meta: sessions.get("cr_old")!.meta, // the Core carries metadata across a switch
    }));
    await b.sync();
    expect(rows(b).filter((row) => !row.deletedAt)).toHaveLength(1);
    expect(getThread(b.db, adopted.id)?.deletedAt).toBeNull();
    expect(bindingOf(b, adopted.id)?.sessionId).toBe("cr_new");
    expect(bindingOf(b, adopted.id)?.cursor).toBe(0);
    expect(getThread(b.db, adopted.id)?.providerId).toBe("codex");
    expect(getThread(b.db, adopted.id)?.title).toBe("The real existing title");
  } finally { await cleanup(); }
});

it("adopts archived threads into the Archived section and leaves blank shells and closed sessions alone", async () => {
  const { sessions, b, cleanup } = await setup();
  try {
    sessions.set("cr_arch", session({
      session_id: "cr_arch", thread_id: "thr_arch", title: "Finished in November", archived: true,
      meta: { archived: { value: { archived_at: 1_700_000_300_000 }, changed_at: 1_700_000_300_000, request_id: "meta_x" } },
    }));
    sessions.set("cr_blank", session({ session_id: "cr_blank", thread_id: "thr_blank", last_app_prompt: null }));
    sessions.set("cr_closed", session({ session_id: "cr_closed", thread_id: "thr_closed", title: "Moved to a Mac", state: "closed" }));
    await b.sync();
    expect(getThread(b.db, "thr_arch")?.archivedAt).toBe(1_700_000_300_000);
    expect(rows(b)).toHaveLength(1);
  } finally { await cleanup(); }
});

it("never lets a fallback or a spawn name take a real title away", async () => {
  const { sessions, url, a, b, cleanup } = await setup();
  try {
    // The Studio synced first and knew the thread only by its first prompt, so the Core holds a
    // fallback-only title timed after everything the MacBook is about to offer. The MacBook's row isn't
    // bound yet — the pull meets it before any backfill can speak — and its name has to survive that pull.
    const mine = seedThread(a.harness.deps, { projectId: a.personal, title: "The name Paul gave it", titleFallback: "older words" });
    a.db.update(threads).set({ executionTarget: "cloud" }).where(eq(threads.id, mine.id)).run();
    sessions.set("cr_one", session({
      thread_id: mine.id,
      meta: { title: { value: { title: null, title_fallback: "first prompt words" }, changed_at: Date.now() + 60_000, request_id: "meta_studio" } },
    }));
    await a.sync();
    expect(getThread(a.db, mine.id)?.title).toBe("The name Paul gave it");
    expect(getThread(a.db, mine.id)?.titleFallback).toBe("first prompt words");
    // Bound now, so the next backfill claims the field the fallback never really held, and B reads the name.
    await a.sync();
    expect(sessions.get("cr_one")!.meta.title?.value.title).toBe("The name Paul gave it");
    await b.sync();
    expect(getThread(b.db, mine.id)?.title).toBe("The name Paul gave it");

    // An agent's spawn name sits at the Core's floor of 0. A Mac that merely adopted that same name claims
    // nothing, and the Mac where Paul renamed the child under the old build still gets the field.
    const adopted = seedThread(b.harness.deps, { projectId: b.personal, title: "Spawn name", titleFallback: "Core session" });
    b.db.update(threads).set({ executionTarget: "cloud" }).where(eq(threads.id, adopted.id)).run();
    b.db.insert(cloudroomThreads).values({ threadId: adopted.id, coreUrl: url, sessionId: "cr_kid", startRequestId: "kid", model: "claude-haiku-5-5", reasoning: "medium" }).run();
    const renamed = seedThread(a.harness.deps, { projectId: a.personal, title: "Paul's name for the child", titleFallback: "child words" });
    a.db.update(threads).set({ executionTarget: "cloud" }).where(eq(threads.id, renamed.id)).run();
    a.db.insert(cloudroomThreads).values({ threadId: renamed.id, coreUrl: url, sessionId: "cr_kid", startRequestId: "kid", model: "claude-haiku-5-5", reasoning: "medium" }).run();
    sessions.set("cr_kid", session({
      session_id: "cr_kid", thread_id: renamed.id, parent_session: "cr_one", title: "Spawn name",
      meta: { title: { value: { title: "Spawn name", title_fallback: null }, changed_at: 0, request_id: "core_5" } },
    }));
    await b.sync();
    expect(sessions.get("cr_kid")!.meta.title?.changed_at).toBe(0);
    await a.sync();
    expect(sessions.get("cr_kid")!.meta.title?.value.title).toBe("Paul's name for the child");
    await b.sync();
    expect(getThread(b.db, adopted.id)?.title).toBe("Paul's name for the child");
  } finally { await cleanup(); }
});

it("drops a poisoned patch without jamming the thread, and ages out orphans", async () => {
  const { sessions, control, url, a, b, cleanup } = await setup();
  try {
    const thread = serverThread(a, url, "cr_one", { projectId: a.personal, title: "Start" });
    sessions.set("cr_one", session({ thread_id: thread.id }));
    await a.sync(); await b.sync();

    // A patch the Core will always refuse, sitting beside a good one. recordPending can't produce this
    // row any more, so it goes in the way an older build or a hand-edited database would have left it.
    a.db.insert(coreThreadPending).values({
      threadId: thread.id, field: "title", sessionId: "cr_one", requestId: "meta_poison",
      valueJson: JSON.stringify({ title: "x".repeat(3000), title_fallback: null }), changedAt: Date.now(),
    }).run();
    recordPending(a.db, thread.id, "pin", { pinned_at: 1_700_000_400_000, pin_sort_key: "a0V" }, Date.now(), "cr_one");
    // A 5xx keeps both rows: nothing here is decided yet.
    control.failMeta = true;
    await a.sync();
    expect(a.db.select().from(coreThreadPending).all()).toHaveLength(2);
    // The 409 splits the batch instead. The pin lands in the same pass, the poisoned title goes, and the
    // pull decides that field — the outbox is empty rather than jammed for good.
    control.failMeta = false;
    await a.sync();
    expect(a.db.select().from(coreThreadPending).all()).toHaveLength(0);
    expect(sessions.get("cr_one")!.meta.pin?.value.pinned_at).toBe(1_700_000_400_000);
    expect(getThread(a.db, thread.id)?.title).toBe("Start");
    await b.sync();
    expect(getThread(b.db, thread.id)?.pinnedAt).not.toBeNull();

    // recordPending itself keeps poison out: the rename is trimmed to the Core's cap rather than dropped,
    // control characters go, and the whole value fits the byte limit.
    recordPending(a.db, thread.id, "title", { title: `\u0007${"é".repeat(3000)}`, title_fallback: "y".repeat(9000) }, Date.now(), "cr_one");
    const queued = a.db.select().from(coreThreadPending).all();
    expect(queued).toHaveLength(1);
    expect(new TextEncoder().encode(queued[0]!.valueJson).length).toBeLessThanOrEqual(8192);
    expect([...JSON.parse(queued[0]!.valueJson).title].length).toBeLessThanOrEqual(2000);
    expect(queued[0]!.valueJson).not.toContain("\u0007");
    await a.sync();
    expect(a.db.select().from(coreThreadPending).all()).toHaveLength(0);

    // Edits for a session the Core no longer lists: last month's goes, yesterday's still waits in case the
    // Core comes back from a slightly older copy of itself. A row with no session yet always waits.
    const day = 24 * 60 * 60 * 1000;
    a.db.insert(coreThreadPending).values([
      { threadId: "thr_old", field: "title", sessionId: "cr_erased", requestId: "meta_old", valueJson: "{}", changedAt: Date.now() - 30 * day },
      { threadId: "thr_new", field: "title", sessionId: "cr_erased", requestId: "meta_new", valueJson: "{}", changedAt: Date.now() - day },
      { threadId: "thr_starting", field: "title", sessionId: null, requestId: "meta_starting", valueJson: "{}", changedAt: Date.now() - 30 * day },
    ]).run();
    await a.sync();
    expect(a.db.select().from(coreThreadPending).all().map((row) => row.threadId).sort()).toEqual(["thr_new", "thr_starting"]);

    // A pass where nothing moved doesn't rewrite the sync row.
    a.db.update(coreThreadSync).set({ updatedAt: 123 }).where(eq(coreThreadSync.threadId, thread.id)).run();
    await a.sync();
    expect(a.db.select().from(coreThreadSync).where(eq(coreThreadSync.threadId, thread.id)).get()?.updatedAt).toBe(123);
  } finally { await cleanup(); }
});

it("doesn't resurrect a purged delete whose tombstone hasn't landed", async () => {
  const { sessions, control, url, a, b, cleanup } = await setup();
  try {
    // The ordinary case: the canonical ID is this Mac's own. The purge
    // removes the row outright, the tombstone push fails with a 503, and
    // the same pass re-lists a Core that still calls the session live.
    const thread = serverThread(a, url, "cr_one", { projectId: a.personal, title: "Delete me" });
    sessions.set("cr_one", session({ thread_id: thread.id, title: "Delete me" }));
    await a.sync();
    control.failMeta = true;
    a.service.remove(thread.id);
    await deleteThreadOnMac(a.harness.deps, getThread(a.db, thread.id)!);
    expect(getThread(a.db, thread.id)).toBeNull(); // purged, no skeleton to refuse with
    await a.sync();
    expect(rows(a)).toHaveLength(0);
    await a.sync();
    expect(rows(a)).toHaveLength(0);

    // The harder one: B adopted a session under its own ID before sync, so
    // the Core knows it by another. The purge takes the mapping row with
    // it, which is why the ledger has to hold the canonical ID too.
    control.failMeta = false;
    const adopted = seedThread(b.harness.deps, { projectId: b.personal, title: "Adopted here", titleFallback: "Core session" });
    b.db.update(threads).set({ executionTarget: "cloud" }).where(eq(threads.id, adopted.id)).run();
    b.db.insert(cloudroomThreads).values({ threadId: adopted.id, coreUrl: url, sessionId: "cr_two", startRequestId: "two", model: "claude-haiku-5-5", reasoning: "medium" }).run();
    sessions.set("cr_two", session({ session_id: "cr_two", thread_id: "thr_canonical_two", title: "Adopted here" }));
    sessions.delete("cr_one");
    await b.sync();
    expect(b.db.select().from(coreThreadSync).where(eq(coreThreadSync.threadId, adopted.id)).get()?.coreThreadId).toBe("thr_canonical_two");

    control.failMeta = true;
    b.service.remove(adopted.id);
    await deleteThreadOnMac(b.harness.deps, getThread(b.db, adopted.id)!);
    await b.sync();
    expect(rows(b)).toHaveLength(0); // not back under thr_canonical_two either

    // And once the tombstone does land, nothing changes: still gone, and
    // the ledger isn't what a later pass depends on.
    control.failMeta = false;
    await b.sync();
    expect(sessions.get("cr_two")!.meta.gone).toBeTruthy();
    expect(rows(b)).toHaveLength(0);
  } finally { await cleanup(); }
});

it("keeps the agents App placed under the same Lead on both Macs, and holds unplaced gates back (build 76)", async () => {
  const { sessions, url, a, b, cleanup } = await setup();
  try {
    a.db
      .insert(projects)
      .values({
        id: "proj_a_network",
        name: "Network Security",
        gitRemoteUrl: "https://github.com/pjcroft/network.git",
        createdAt: 1,
        updatedAt: 1,
      })
      .run();
    const lead = serverThread(a, url, "cr_one", {
      projectId: "proj_a_network",
      title: "Network Security",
    });
    sessions.set("cr_one", session({ thread_id: lead.id }));
    const field = (
      value: Record<string, unknown>,
      at = 100,
      request = "at-meta-1",
    ) => ({ value, changed_at: at, request_id: request });
    const descriptor = (status: string, at = 100) =>
      field(
        {
          app_agent: {
            role: "checker",
            slice_id: "scan",
            slice_title: "Find everything on the network",
            slice_index: 0,
            round: 1,
            reask: true,
            run: 2,
            model: "gemini-x",
            model_label: "Gemini",
            harness: "antigravity",
            status,
            spawned_at: 1_700_000_050_000,
            finished_at: status === "done" ? 1_700_000_090_000 : null,
            error: status === "waiting" ? "It needs an answer." : null,
          },
        },
        at,
        `at-meta-${at}`,
      );
    const gate = session({
      session_id: "cr_checker",
      thread_id: "thr_checker",
      origin: "app-thread",
      origin_label: "checker scan round 1",
      harness: "codex",
      model: "gemini-x",
      title: null,
      state: "running",
      current_request: "gate_1",
      last_app_prompt: null,
    });
    sessions.set("cr_checker", gate);
    await a.sync();
    await b.sync();
    expect(getThread(a.db, "thr_checker")).toBeNull();
    expect(getThread(b.db, "thr_checker")).toBeNull();

    // What the removed sidecar published at spawn. No project value either Mac
    // can resolve: the Checker's throwaway workspace proves nothing,
    // so its Lead's row has to place it.
    gate.meta = {
      title: field({
        title:
          "Checker — Find everything on the network (run 2, repair 1, re-ask)",
        title_fallback: "Checker",
      }),
      parent: field({ parent_thread_id: lead.id, parent_session_id: "cr_one" }),
      visibility: field({ visibility: "visible" }),
      project: field({ project_id: "throwaway-checker-workspace" }),
      identity: descriptor("working"),
    };
    await a.sync();
    await b.sync();
    for (const mac of [a, b]) {
      const row = getThread(mac.db, "thr_checker")!;
      expect(row.parentThreadId).toBe(lead.id);
      expect(row.projectId).toBe(getThread(mac.db, lead.id)!.projectId);
      expect(row.projectId).not.toBe(mac.personal);
      expect(row.title).toContain("Checker — Find everything");
      expect(row.status).toBe("active");
      expect(bindingOf(mac, "thr_checker")?.sessionId).toBe("cr_checker");
    }

    // The descriptor is inert now (build 76). It used to count as a
    // change on its own, because the sidebar drew a verdict from it;
    // nothing draws one any more, so a descriptor moving alone isn't
    // news, and the session's own status is the whole story.
    gate.meta.identity = descriptor("waiting", 200);
    expect(await a.sync()).toBe(0);
    expect(getThread(a.db, "thr_checker")?.status).toBe("active");
    await b.sync();
    expect(
      JSON.parse(
        a.db
          .select()
          .from(coreThreadSync)
          .where(eq(coreThreadSync.threadId, "thr_checker"))
          .get()!.seenJson,
      ).identity.value.app_agent.status,
    ).toBe("waiting");

    // The runner's archive was cleanup, not Paul putting the work away.
    gate.state = "idle";
    gate.current_request = null;
    gate.archived = true;
    gate.meta.identity = descriptor("done", 300);
    gate.meta.archived = field(
      { archived_at: 1_700_000_090_000 },
      300,
      "core_archive",
    );
    await a.sync();
    await b.sync();
    expect(getThread(a.db, "thr_checker")?.archivedAt).toBeNull();
    expect(getThread(b.db, "thr_checker")?.archivedAt).toBeNull();

    // Paul's own archive carries a Mac request id and still stands.
    gate.meta.archived = field(
      { archived_at: 1_700_000_095_000 },
      400,
      "meta_paul",
    );
    await a.sync();
    await b.sync();
    expect(getThread(a.db, "thr_checker")?.archivedAt).toBe(1_700_000_095_000);
    expect(getThread(b.db, "thr_checker")?.archivedAt).toBe(1_700_000_095_000);
  } finally {
    await cleanup();
  }
});
