import { createServer } from "node:http";
import { once } from "node:events";
import { expect, it } from "vitest";
import { cloudroom } from "../../src/services/cloudroom/commands.js";
import { NotificationBuffer } from "../../src/services/lib/notification-buffer.js";
import { createTestAppHarness } from "../helpers/test-app.js";
import { seedThread } from "../helpers/seed.js";
import { cloudroomThreads, ensurePersonalProject, getPersonalProject, getThread, threads } from "@cloudroom/db";

/** War Room tweak #38: the self-hosted Core session adoption pass
 *  (Tweak #28/#29) must not adopt blank session shells — sessions the
 *  Core minted that never carried a conversation (no title, no app
 *  prompt, nothing in flight or queued). Real untitled threads with
 *  activity still adopt, and #29's archive mirroring is unchanged. */

type FixtureSession = Record<string, unknown>;

const session = (overrides: FixtureSession = {}): FixtureSession => ({
  session_id: "cr_blank",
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
  title: null,
  archived: false,
  parent_thread: null,
  last_app_prompt: null,
  ...overrides,
});

async function setup(fixtures: FixtureSession[]) {
  const harness = await createTestAppHarness();
  ensurePersonalProject(harness.db);
  const service = cloudroom(harness.deps);
  const core = createServer(async (req, res) => {
    const json = (body: unknown) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
    if (req.url === "/v1/health") return json({});
    if (req.url === "/v1/ready") return json({ ready: true });
    if (req.url === "/v1/capabilities") return json({ version: 1, repository: "/test", stop: true, resume: true, launch_settings: true, harnesses: [{ id: "claude-code", model: "claude-haiku-5-5" }] });
    if (req.url?.includes("/stream")) { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.end(); return; }
    if (req.url === "/v1/sessions" && req.method === "GET") return json({ total: fixtures.length, sessions: fixtures });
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
  return { harness, service, sync, cleanup, url };
}

const allThreads = (harness: Awaited<ReturnType<typeof createTestAppHarness>>) => harness.db.select().from(threads).all();
const allBindings = (harness: Awaited<ReturnType<typeof createTestAppHarness>>) => harness.db.select().from(cloudroomThreads).all();

it("does not adopt a blank Core session shell", async () => {
  const { harness, sync, cleanup } = await setup([session()]);
  try {
    expect(await sync()).toBe(0);
    expect(allThreads(harness)).toHaveLength(0);
    expect(allBindings(harness)).toHaveLength(0);
  } finally { await cleanup(); }
});

it("adopts an untitled session that has carried an app prompt", async () => {
  const { harness, sync, cleanup } = await setup([
    session({ session_id: "cr_real", last_app_prompt: { request_id: "app_abc", sequence: 12 } }),
  ]);
  try {
    expect(await sync()).toBe(1);
    const rows = allThreads(harness);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.title).toBeNull();
    expect(allBindings(harness).map((row) => row.sessionId)).toEqual(["cr_real"]);
  } finally { await cleanup(); }
});

it("adopts a titled session with no prompt, and keeps its title", async () => {
  const { harness, sync, cleanup } = await setup([
    session({ session_id: "cr_titled", title: "Started on the Studio" }),
  ]);
  try {
    expect(await sync()).toBe(1);
    expect(allThreads(harness)[0]!.title).toBe("Started on the Studio");
  } finally { await cleanup(); }
});

it("adopts a session with work in flight or queued", async () => {
  const { harness, sync, cleanup } = await setup([
    session({ session_id: "cr_running", current_request: "req_1", state: "running" }),
    session({ session_id: "cr_queued", queued: 2 }),
  ]);
  try {
    expect(await sync()).toBe(2);
    expect(allBindings(harness).map((row) => row.sessionId).sort()).toEqual(["cr_queued", "cr_running"]);
  } finally { await cleanup(); }
});

it("adopts a blank shell on a later pass once it gains a prompt", async () => {
  const fixtures = [session({ session_id: "cr_late" })];
  const { harness, sync, cleanup } = await setup(fixtures);
  try {
    expect(await sync()).toBe(0);
    fixtures[0]!.last_app_prompt = { request_id: "app_late", sequence: 30 };
    expect(await sync()).toBe(1);
    expect(allBindings(harness).map((row) => row.sessionId)).toEqual(["cr_late"]);
  } finally { await cleanup(); }
});

it("never adopts a child session, even with a prompt", async () => {
  const { harness, sync, cleanup } = await setup([
    session({ session_id: "cr_child", parent_session: "cr_parent", last_app_prompt: { request_id: "app_kid", sequence: 3 } }),
  ]);
  try {
    expect(await sync()).toBe(0);
    expect(allThreads(harness)).toHaveLength(0);
  } finally { await cleanup(); }
});

it("mirrors archive onto a row this pass adopted, and only those rows (#29)", async () => {
  const fixtures = [
    session({ session_id: "cr_adopted", last_app_prompt: { request_id: "app_a", sequence: 7 } }),
    session({ session_id: "cr_own", last_app_prompt: { request_id: "app_b", sequence: 8 } }),
  ];
  const { harness, sync, cleanup, url } = await setup(fixtures);
  try {
    // An app-created thread bound to cr_own, never adopted by this pass.
    const personal = getPersonalProject(harness.db)!;
    const own = seedThread(harness.deps, { projectId: personal.id, title: "Mine" });
    harness.db.insert(cloudroomThreads).values({
      threadId: own.id, coreUrl: url, sessionId: "cr_own", startRequestId: "own", model: "claude-haiku-5-5", reasoning: "medium",
    }).run();

    expect(await sync()).toBe(1); // only cr_adopted is adopted; cr_own is already bound
    const adoptedRow = allBindings(harness).find((row) => row.sessionId === "cr_adopted")!;

    for (const fixture of fixtures) fixture.archived = true;
    expect(await sync()).toBe(1); // only the adopted row is archived away
    expect(getThread(harness.db, adoptedRow.threadId)!.archivedAt).not.toBeNull();
    expect(getThread(harness.db, own.id)!.archivedAt).toBeNull();
  } finally { await cleanup(); }
});
