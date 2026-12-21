// Build 76's removal, held removed.
//
// Paul liked Zendo better with App switched off and asked for the
// feature itself to go: the checkbox and pills, the bar and card, the
// gate engine on the server, Full gates and Tester with it. A removal
// that size is only real if the real app has no App routes left, the
// status this Mac serves doesn't invent an app_threads capability,
// and the leftovers App wrote into real folders can't block an
// ordinary thread. The live smoke proves the same absence through
// the installed app's own path against a real Core; this test is the
// one that can seed the old shapes by hand, because nothing can
// create them any more.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createThread } from "@cloudroom/db";
import { createTestAppHarness, type TestAppHarness } from "../helpers/test-app.js";
import { seedHost, seedPrimaryHost, seedProjectWithSource, seedThread } from "../helpers/seed.js";

let harness: TestAppHarness | undefined;
afterEach(async () => { await harness?.cleanup(); harness = undefined; });

async function world() {
  harness = await createTestAppHarness();
  const host = seedHost(harness.deps);
  seedPrimaryHost(harness.deps, host.id);
  const folder = join(harness.config.dataDir, "old-app-project");
  mkdirSync(folder, { recursive: true });
  const { project } = seedProjectWithSource(harness.deps, { hostId: host.id, path: folder });
  return { host, project, folder };
}
const call = (path: string, init?: RequestInit) => harness!.app.fetch(new Request(`http://test${path}`, init));
const post = (body: unknown = {}): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("build 76 removals", { timeout: 90_000 }, () => {
  it("has no App routes left in the real app", async () => {
    const { project } = await world();
    const thread = seedThread(harness!.deps, { projectId: project.id, title: "Ordinary now" });
    const routes = (harness!.app as unknown as { routes: { method: string; path: string }[] }).routes;
    const paths = routes.map((r) => `${r.method} ${r.path}`);
    expect(paths.filter((p) => p.includes("app-thread"))).toEqual([]);
    // The shapes an old build, a bookmark or a stale renderer might
    // still ask for. A real thread and a real project, so a 404 can't
    // be explained by the id not existing.
    for (const [path, init] of [
      [`/api/v1/threads/${thread.id}/app-thread`, undefined],
      [`/api/v1/threads/${thread.id}/app-thread/convert`, post()],
      [`/api/v1/threads/${thread.id}/app-thread/go`, post({ mode: "quick" })],
      [`/api/v1/threads/${thread.id}/app-thread/continue`, post()],
      [`/api/v1/projects/${project.id}/app-thread`, undefined],
      [`/api/v1/projects/${project.id}/app-thread/go`, post()],
      [`/api/v1/projects/${project.id}/app-thread/progress`, undefined],
    ] as const) {
      const answer = await call(path, init);
      expect(answer.status, `${path} should be gone`).toBe(404);
    }
    // The same mutations on a server thread, which is the only kind
    // Paul has. The cloud-thread guard sits in front of routing there,
    // and its first live run answered the native refusal (409) for a
    // route that doesn't exist, because unlisted and native shared
    // the bottom of the guard. A missing route is a 404; a real local
    // action keeps its 409, so this can't pass by the guard going soft.
    const server = createThread(harness!.db, harness!.deps.hub, {
      projectId: project.id, providerId: "claude-code", executionTarget: "cloud",
      status: "idle", title: "On the server",
    });
    for (const path of [
      `/api/v1/threads/${server.id}/app-thread/convert`,
      `/api/v1/threads/${server.id}/app-thread/go`,
      `/api/v1/threads/${server.id}/app-thread/continue`,
    ]) {
      const answer = await call(path, post());
      expect(answer.status, `${path} should be gone on a server thread too`).toBe(404);
    }
    const native = await call(`/api/v1/threads/${server.id}/worktree`, post());
    expect(native.status, "a local action on a server thread is still refused, not missing").toBe(409);
  });

  it("doesn't invent an app_threads capability in the status it serves", async () => {
    await world();
    const answer = await call("/api/v1/cloudroom");
    expect(answer.status, await answer.clone().text()).toBe(200);
    const body = await answer.json() as Record<string, unknown>;
    // Absent, not false. A false here is what used to hide the checkbox
    // while the sidecar was stopped, and keeping the field would keep
    // every reader of it looking alive.
    expect("app_threads" in body).toBe(false);
  });

  it("opens and renames a thread whose folder still holds App's leftovers", async () => {
    const { project, folder } = await world();
    const thread = seedThread(harness!.deps, { projectId: project.id, title: "Built a counter" });
    // The Mac-local engine's record and brief, and a lineup that was
    // still waiting for its Lead when App went. Nothing reads any of
    // them now, and nothing deletes them either: they're Paul's files
    // in Paul's folder, and this build doesn't get to tidy those.
    mkdirSync(join(folder, ".warroom", "app"), { recursive: true });
    writeFileSync(join(folder, ".warroom", "app", "state.json"),
      JSON.stringify({ runStatus: "running", gates: [{ role: "checker" }] }));
    writeFileSync(join(folder, ".warroom", "app", "brief.md"), "A counter.\n");
    mkdirSync(join(harness!.config.dataDir, "app-thread-pending"), { recursive: true });
    writeFileSync(join(harness!.config.dataDir, "app-thread-pending", `${thread.id}.json`),
      JSON.stringify({ threadId: thread.id, lineup: {} }));

    const opened = await call(`/api/v1/threads/${thread.id}`);
    expect(opened.status, await opened.clone().text()).toBe(200);
    const body = await opened.json() as any;
    expect(body.title ?? body.thread?.title).toBe("Built a counter");
    const timeline = await call(`/api/v1/threads/${thread.id}/timeline`);
    expect(timeline.status).toBeLessThan(500);
    const renamed = await call(`/api/v1/threads/${thread.id}`, {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Renamed anyway" }),
    });
    expect(renamed.status, await renamed.clone().text()).toBe(200);
    // The thread list carries no App descriptor either, so the sidebar
    // has nothing to draw a second line from.
    const listed = await call("/api/v1/threads");
    expect(listed.status).toBe(200);
    expect(await listed.text()).not.toContain("appAgent");
  });
});
