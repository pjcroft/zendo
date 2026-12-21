import { describe, expect, it } from "vitest";
import { createServerOnlyProject, deleteProject, ensurePersonalProject, getPersonalProject, getProject, getThread, listProjectSourcesByProjectIds, markProjectDeleted } from "@cloudroom/db";
import { cloudroom } from "../../src/services/cloudroom/commands.js";
import { CoreThreadSync } from "../../src/services/cloudroom/core-sync.js";
import { createTestAppHarness } from "../helpers/test-app.js";

const URL = "http://core.test";
const session = (projectId = "proj_shop", name = "Shop-Floor") => ({
  session_id: "cr_shop", harness: "claude-code", model: "claude-haiku-5-5", provider: null,
  state: "idle", workspace: { id: `bb_${projectId}`, path: `/code/${name}` }, parent_session: null,
  current_request: null, queued: 0, last_sequence: 10, last_activity_ms: 1_700_000_100_000,
  title: "Shop floor dashboard", archived: false, parent_thread: null,
  last_app_prompt: { request_id: "app_x", sequence: 5 }, thread_id: "thr_shop", project_id: projectId,
  reasoning: "medium", pinned: false, queue_paused: false, last_prompt_state: "completed",
  continued_from: null, continuing: null, created_at_ms: 1_700_000_000_000,
  attention_at_ms: 1_700_000_100_000,
  meta: { project: { value: { project_id: projectId, name, git_remote_url: null, github_repo_id: null, personal: false }, changed_at: 1_700_000_100_000, request_id: "r-project" } },
} as any);
const client: any = { listSessions: async () => ({ sessions: [] }), threadMeta: async () => ({ results: [], meta: {} }) };
async function sync(harness: any, s: any) {
  const rt = (cloudroom(harness.deps) as any).rt;
  await new CoreThreadSync(rt).run(harness.deps.hub, client, URL, { sessions: [s], tombstones: [] } as any);
}

describe("server-only project sync", () => {
  it("creates the same ID on the second GUI, with no local source and the thread inside", async () => {
    const harness = await createTestAppHarness();
    try {
      ensurePersonalProject(harness.db);
      await sync(harness, session());
      expect(getProject(harness.db, "proj_shop")).toMatchObject({ id: "proj_shop", name: "Shop-Floor", gitRemoteUrl: null });
      expect(listProjectSourcesByProjectIds(harness.db, ["proj_shop"])).toEqual([]);
      expect(getThread(harness.db, "thr_shop")?.projectId).toBe("proj_shop");
      await sync(harness, session());
      expect(getThread(harness.db, "thr_shop")?.projectId).toBe("proj_shop");
    } finally { await harness.cleanup(); }
  });

  it("doesn't resurrect a deleted project ID", async () => {
    const harness = await createTestAppHarness();
    try {
      ensurePersonalProject(harness.db);
      const personal = getPersonalProject(harness.db)!.id;
      const project = createServerOnlyProject(harness.db, harness.deps.hub, { id: "proj_gone", name: "Gone" });
      markProjectDeleted(harness.db, harness.deps.hub, { projectId: project.id });
      deleteProject(harness.db, harness.deps.hub, project.id);
      await sync(harness, session("proj_gone", "Gone"));
      expect(getProject(harness.db, "proj_gone")).toBeFalsy();
      expect(getThread(harness.db, "thr_shop")?.projectId).toBe(personal);
    } finally { await harness.cleanup(); }
  });
});
