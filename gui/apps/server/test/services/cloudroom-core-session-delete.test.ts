import { createServer } from "node:http";
import { once } from "node:events";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { cloudroom } from "../../src/services/cloudroom/commands.js";
import { NotificationBuffer } from "../../src/services/lib/notification-buffer.js";
import { createTestAppHarness } from "../helpers/test-app.js";
import { cloudroomThreads, ensurePersonalProject, threads } from "@cloudroom/db";

/** War Room tweak #46: deleting a thread bound straight to a
 *  self-hosted Core must archive the backing Core session as part of
 *  the delete. The local delete alone left the session live, and once
 *  the local row and its binding were gone the adoption pass
 *  (syncSelfHostedCoreSessions) re-imported it as a fresh
 *  "Core session" row. An archived session is never adopted, so the
 *  row stays gone. */

type FixtureSession = Record<string, unknown>;

const session = (overrides: FixtureSession = {}): FixtureSession => ({
  session_id: "cr_doomed",
  harness: "claude-code",
  model: "claude-haiku-5-5",
  provider: null,
  state: "sleeping",
  workspace: null,
  parent_session: null,
  current_request: null,
  queued: 0,
  last_sequence: 18000,
  last_activity_ms: 1797289426604,
  title: "Delete me",
  archived: false,
  parent_thread: null,
  last_app_prompt: { request_id: "app_del", sequence: 12 },
  ...overrides,
});

async function setup(fixtures: FixtureSession[]) {
  const harness = await createTestAppHarness();
  ensurePersonalProject(harness.db);
  const service = cloudroom(harness.deps);
  const archiveCalls: { sessionId: string; body: Record<string, unknown> }[] = [];
  const core = createServer(async (req, res) => {
    const json = (body: unknown) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
    if (req.url === "/v1/health") return json({});
    if (req.url === "/v1/ready") return json({ ready: true });
    if (req.url === "/v1/capabilities") return json({ version: 1, repository: "/test", stop: true, resume: true, launch_settings: true, harnesses: [{ id: "claude-code", model: "claude-haiku-5-5" }] });
    if (req.url?.includes("/stream")) { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.end(); return; }
    if (req.url === "/v1/sessions" && req.method === "GET") return json({ total: fixtures.length, sessions: fixtures });
    const archive = req.url?.match(/^\/v1\/sessions\/([^/]+)\/archive$/);
    if (archive && req.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      archiveCalls.push({ sessionId: decodeURIComponent(archive[1]!), body });
      const fixture = fixtures.find((item) => item.session_id === archive[1]);
      if (fixture) fixture.archived = body.archived === true;
      return json({});
    }
    return json({});
  });
  core.listen(0, "127.0.0.1");
  await once(core, "listening");
  const address = core.address();
  if (!address || typeof address === "string") throw new Error("fixture did not listen");
  const url = `http://127.0.0.1:${address.port}`;
  await service.configure({ url, token: "x".repeat(40) });
  const sync = async () => {
    const buffer = new NotificationBuffer();
    const changed = await service.syncSelfHostedCoreSessions(buffer);
    buffer.flushInto(harness.deps.hub);
    return changed;
  };
  const cleanup = async () => {
    service.stop();
    core.closeAllConnections();
    await new Promise<void>((resolve) => core.close(() => resolve()));
    await harness.cleanup();
  };
  return { harness, service, sync, cleanup, archiveCalls, url };
}

const allThreads = (harness: Awaited<ReturnType<typeof createTestAppHarness>>) => harness.db.select().from(threads).all();
const allBindings = (harness: Awaited<ReturnType<typeof createTestAppHarness>>) => harness.db.select().from(cloudroomThreads).all();

async function waitFor(condition: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

it("archives the Core session on delete, so the adoption pass cannot resurrect the thread", async () => {
  const fixtures = [session()];
  const { harness, service, sync, cleanup, archiveCalls } = await setup(fixtures);
  try {
    // The session is adopted first (it has carried a prompt, so the
    // Tweak #38 blank-shell filter does not apply to it).
    expect(await sync()).toBe(1);
    const binding = allBindings(harness)[0]!;
    expect(binding.sessionId).toBe("cr_doomed");
    const threadId = binding.threadId;

    // The app's delete: the Cloud lifecycle remove runs first, then
    // the local row and its binding are deleted (the route's
    // deleteThreadOnMac, whose storage deletion hard-deletes the row;
    // the binding cascades with it).
    service.remove(threadId);
    await waitFor(() => archiveCalls.length === 1);
    expect(archiveCalls[0]!.sessionId).toBe("cr_doomed");
    expect(archiveCalls[0]!.body.archived).toBe(true);
    expect(fixtures[0]!.archived).toBe(true);

    harness.db.delete(cloudroomThreads).where(eq(cloudroomThreads.threadId, threadId)).run();
    harness.db.delete(threads).where(eq(threads.id, threadId)).run();
    expect(allThreads(harness)).toHaveLength(0);

    // The next adoption passes leave the deleted thread gone.
    expect(await sync()).toBe(0);
    expect(await sync()).toBe(0);
    expect(allThreads(harness)).toHaveLength(0);
    expect(allBindings(harness)).toHaveLength(0);
  } finally { await cleanup(); }
});

/** War Room tweak #47 (Opus review M2): the archive-on-delete gate
 *  must stay shut for connections and bindings it does not apply to.
 *  remove() fires the archive without awaiting it, so give it ample
 *  time to (not) land before asserting zero calls. */
async function expectNoArchiveCalls(archiveCalls: { sessionId: string }[], graceMs = 1_500): Promise<void> {
  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline && archiveCalls.length === 0) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  expect(archiveCalls).toHaveLength(0);
}

it("does not archive on delete when the saved connection has a website account", async () => {
  const fixtures = [session()];
  const { harness, service, sync, cleanup, archiveCalls, url } = await setup(fixtures);
  try {
    expect(await sync()).toBe(1);
    const threadId = allBindings(harness)[0]!.threadId;

    // Re-save the same connection with a website account attached:
    // a managed install, where the website flow owns deletion.
    await service.configure(
      { url, token: "x".repeat(40) },
      { id: "11111111-1111-4111-8111-111111111111", email: "owner@example.com" },
    );

    service.remove(threadId);
    await expectNoArchiveCalls(archiveCalls);
    expect(fixtures[0]!.archived).toBe(false);
  } finally { await cleanup(); }
});

it("does not archive on delete when the binding is a sandbox binding", async () => {
  const fixtures = [session()];
  const { harness, service, sync, cleanup, archiveCalls } = await setup(fixtures);
  try {
    expect(await sync()).toBe(1);
    const binding = allBindings(harness)[0]!;

    // Repoint the binding at the thread's own sandbox: deletion then
    // belongs to the website sandbox flow, not the self-hosted Core.
    harness.db.update(cloudroomThreads)
      .set({ coreUrl: `sandbox:${binding.threadId}` })
      .where(eq(cloudroomThreads.threadId, binding.threadId)).run();

    service.remove(binding.threadId);
    await expectNoArchiveCalls(archiveCalls);
    expect(fixtures[0]!.archived).toBe(false);
  } finally { await cleanup(); }
});

it("does not archive on delete when the binding has no session", async () => {
  const fixtures = [session()];
  const { harness, service, sync, cleanup, archiveCalls } = await setup(fixtures);
  try {
    expect(await sync()).toBe(1);
    const binding = allBindings(harness)[0]!;

    harness.db.update(cloudroomThreads)
      .set({ sessionId: null })
      .where(eq(cloudroomThreads.threadId, binding.threadId)).run();

    service.remove(binding.threadId);
    await expectNoArchiveCalls(archiveCalls);
    expect(fixtures[0]!.archived).toBe(false);
  } finally { await cleanup(); }
});

it("a live session whose local row is deleted without the Core archive still resurrects (the pre-fix state)", async () => {
  const fixtures = [session({ session_id: "cr_orphan" })];
  const { harness, sync, cleanup } = await setup(fixtures);
  try {
    expect(await sync()).toBe(1);
    const binding = allBindings(harness)[0]!;
    // Local delete only — no remove(), so nothing archives the Core
    // session. This pins the adoption behaviour the fix relies on:
    // a live, unbound, non-blank session is re-imported.
    harness.db.delete(cloudroomThreads).where(eq(cloudroomThreads.threadId, binding.threadId)).run();
    harness.db.delete(threads).where(eq(threads.id, binding.threadId)).run();

    expect(await sync()).toBe(1);
    expect(allThreads(harness)).toHaveLength(1);
    expect(allBindings(harness)[0]!.sessionId).toBe("cr_orphan");
  } finally { await cleanup(); }
});
