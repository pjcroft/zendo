// Build 72's removals, held removed.
//
// Paul froze features after build 70 broke starting a chat, and the
// stability build cut the local-versus-server boundary where the
// repeat failures lived: Teleport in both directions, local threads
// in the pickers, and Zendo's own git feature. A removal is only real
// if the routes are gone from the real app, an old Teleport row in a
// real database can't block a thread, /teleport says so plainly
// instead of reaching a bot, and a local thread that already exists
// still opens. The renderer half (no Local option, no branch chip)
// lives in the app's tests. App itself went in build 76, which has
// its own removals test beside this one.
import { afterEach, describe, expect, it } from "vitest";
import { threadPluginMetadata } from "@cloudroom/db";
import { createTestAppHarness, type TestAppHarness } from "../helpers/test-app.js";
import { seedHost, seedPrimaryHost, seedProjectWithSource, seedThread } from "../helpers/seed.js";

let harness: TestAppHarness | undefined;
afterEach(async () => { await harness?.cleanup(); harness = undefined; });

async function world() {
  harness = await createTestAppHarness();
  const host = seedHost(harness.deps);
  seedPrimaryHost(harness.deps, host.id);
  const { project } = seedProjectWithSource(harness.deps, { hostId: host.id });
  return { host, project };
}
const call = (path: string, init?: RequestInit) => harness!.app.fetch(new Request(`http://test${path}`, init));
const post = (body: unknown = {}): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("build 72 removals", { timeout: 90_000 }, () => {
  it("has no Teleport or cloud git routes left in the real app", async () => {
    await world();
    const routes = (harness!.app as unknown as { routes: { method: string; path: string }[] }).routes;
    const paths = routes.map((r) => `${r.method} ${r.path}`);
    for (const gone of [
      "GET /api/v1/cloudroom/threads/:id/teleport",
      "POST /api/v1/cloudroom/threads/:id/teleport",
      "GET /api/v1/cloudroom/account/repo-suggestions",
      "GET /api/v1/cloudroom/account/repo-suggestions/mac",
      "POST /api/v1/cloudroom/account/repo-suggestions/github",
      "POST /api/v1/cloudroom/account/repo-suggestions/gitlab",
      "GET /api/v1/cloudroom/account/github-branches",
      "GET /api/v1/cloudroom/account/project-branches",
    ]) expect(paths, `${gone} should be gone`).not.toContain(gone);
    expect(paths.filter((p) => p.includes("teleport"))).toEqual([]);
    // The cloud git middleware sat on the environments wildcard; the
    // ordinary environment routes remain, but nothing intercepts a
    // cloud git environment id anymore.
    const status = await call("/api/v1/environments/cloud-git:thr_nope/git/status");
    expect(status.status).toBe(404);
    const teleport = await call("/api/v1/cloudroom/threads/thr_nope/teleport", post({ action: "local" }));
    expect(teleport.status).toBe(404);
  });

  it("refuses /teleport plainly and lets a stale Teleport row block nothing", async () => {
    const { project } = await world();
    const thread = seedThread(harness!.deps, { projectId: project.id, title: "Once teleported" });
    // The row build 71 would have honored: an in-progress Teleport in
    // Paul's real database shape. Nothing reads it now.
    harness!.db.insert(threadPluginMetadata).values({
      threadId: thread.id, pluginId: "cloudroom.teleport",
      metadataJson: JSON.stringify({ phase: "copying", direction: "local", startedAt: Date.now() }),
    }).run();
    const renamed = await call(`/api/v1/threads/${thread.id}`, {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Renamed anyway" }),
    });
    expect(renamed.status, await renamed.clone().text()).toBe(200);
    const sent = await call(`/api/v1/threads/${thread.id}/send`, post({
      requestId: "b72-teleport", mode: "auto",
      input: [{ type: "text", text: "/teleport", mentions: [] }],
    }));
    expect(sent.status).toBe(409);
    expect(await sent.json()).toMatchObject({ code: "teleport_removed" });
  });

  it("still opens a local thread that already exists", async () => {
    const { project } = await world();
    const thread = seedThread(harness!.deps, { projectId: project.id, title: "Old local thread" });
    const opened = await call(`/api/v1/threads/${thread.id}`);
    expect(opened.status, await opened.clone().text()).toBe(200);
    const body = await opened.json() as any;
    expect(body.title ?? body.thread?.title).toBe("Old local thread");
    const timeline = await call(`/api/v1/threads/${thread.id}/timeline`);
    expect(timeline.status).toBeLessThan(500);
  });
});
