// The order around the core, which is the promise build 66 makes: the local
// project only goes after the server answers success. The core's own guards are
// tested in Rust; what's pinned here is that a blocked, old or unreachable server
// throws instead of reading as "probably local-only", and that a genuinely local
// project still deletes the way it always did.
import { describe, expect, it, vi } from "vitest";

const bindings = new Map<string, { sessionId: string | null; coreUrl: string }>();
vi.mock("./store.js", () => ({ binding: (_db: unknown, id: string) => bindings.get(id) ?? null }));
import { ProjectDelete } from "./project-delete.js";
import { ProjectDeleteError } from "./client.js";

function runtime(options: {
  threads?: string[];
  selfHosted?: boolean;
  projectDelete?: boolean;
  preview?: unknown;
  previewError?: Error;
  deleteError?: Error;
  unreachable?: boolean;
}) {
  const calls: { deleted?: [string, string[]] } = {};
  const client = {
    capabilities: async () => {
      if (options.unreachable) throw new Error("ECONNREFUSED");
      return { version: 1, repository: "/code", stop: true, resume: true, launch_settings: true, project_delete: options.projectDelete ?? true, harnesses: [] };
    },
    projectDeletePreview: async () => {
      if (options.previewError) throw options.previewError;
      return options.preview ?? null;
    },
    deleteProject: async (id: string, sessions: string[]) => {
      calls.deleted = [id, sessions];
      if (options.deleteError) throw options.deleteError;
      return { workspaceId: id, folder: "/code/test", folderRemoved: true, threadsDeleted: 1, goneSessions: ["cr_1"] };
    },
  };
  const rt = {
    host: {
      db: {
        select: () => ({ from: () => ({ where: () => ({ all: () => (options.threads ?? []).map((id) => ({ id, executionTarget: "cloud" })) }) }) }),
      },
    },
    savedConnection: async () => (options.selfHosted === false ? { account: { id: "a" } } : { token: "t" }),
    client: async () => client,
  };
  return { service: new ProjectDelete(rt as never), calls };
}

const SERVER = { workspaceId: "bb_proj_1", folder: "/code/test", folderName: "test", folderOnDisk: true, serverThreads: 1 };

describe("project delete, the server half (Paul, 2026-12-19)", () => {
  it("purges through the core, naming this Mac's sessions", async () => {
    bindings.clear();
    bindings.set("thr_1", { sessionId: "cr_1", coreUrl: "http://core.test" });
    const { service, calls } = runtime({ threads: ["thr_1"], preview: SERVER });
    const result = await service.run("proj_1");
    expect(result?.done.folder).toBe("/code/test");
    expect(result?.plan.serverThreadIds).toEqual(["thr_1"]);
    expect(calls.deleted).toEqual(["bb_proj_1", ["cr_1"]]);
  });

  it("a local-only project has no server half, so its Mac folder question never arises", async () => {
    bindings.clear();
    const { service, calls } = runtime({ threads: ["thr_local"], preview: null });
    expect(await service.run("proj_local")).toBeNull();
    expect(calls.deleted).toBeUndefined();
  });

  it("an unreachable server blocks the delete instead of guessing local", async () => {
    bindings.clear();
    bindings.set("thr_1", { sessionId: "cr_1", coreUrl: "http://core.test" });
    const { service } = runtime({ threads: ["thr_1"], unreachable: true });
    await expect(service.run("proj_1")).rejects.toThrow(/Nothing was deleted/);
  });

  it("an old core blocks a project that has server threads", async () => {
    bindings.clear();
    bindings.set("thr_1", { sessionId: "cr_1", coreUrl: "http://core.test" });
    const { service } = runtime({ threads: ["thr_1"], projectDelete: false });
    await expect(service.run("proj_1")).rejects.toThrow(/older than project deletion/);
  });

  it("the core's refusal travels whole, running thread and all", async () => {
    bindings.clear();
    bindings.set("thr_1", { sessionId: "cr_1", coreUrl: "http://core.test" });
    const { service } = runtime({
      threads: ["thr_1"], preview: SERVER,
      deleteError: new ProjectDeleteError("A thread is still working in this project (Half-finished report). Stop it first, then delete the project. Nothing was deleted.", 409),
    });
    await expect(service.run("proj_1")).rejects.toThrow(/Half-finished report/);
  });

  it("names the threads App left here, with no sidecar to ask (build 76)", async () => {
    // A placed Checker is a bound thread in its Lead's project, whatever
    // workspace it ran in, so this Mac's own bindings name it. The Core's
    // cascade follows the parent in thread metadata as well, which is what
    // covers a gate this Mac never adopted. Capabilities above carry no
    // app_threads at all: a stopped sidecar used to block this delete, and
    // there isn't one any more.
    bindings.clear();
    bindings.set("thr_1", { sessionId: "cr_lead", coreUrl: "http://core.test" });
    bindings.set("thr_check", { sessionId: "cr_checker", coreUrl: "http://core.test" });
    const { service, calls } = runtime({ threads: ["thr_1", "thr_check"], preview: SERVER });
    const result = await service.run("proj_1");
    expect(result?.done.folderRemoved).toBe(true);
    expect(calls.deleted?.[1].sort()).toEqual(["cr_checker", "cr_lead"]);
  });

  it("server threads with no project folder aren't called local-only", async () => {
    bindings.clear();
    bindings.set("thr_1", { sessionId: "cr_1", coreUrl: "http://core.test" });
    const { service } = runtime({ threads: ["thr_1"], preview: null });
    await expect(service.run("proj_1")).rejects.toThrow(/aren't registered under a project folder/);
  });
});
