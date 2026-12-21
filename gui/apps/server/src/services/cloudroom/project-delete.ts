// Deleting a project, the server half (build 66).
//
// Paul, 2026-12-19: "also the old test folder is still on the server and it wont let
// me delete .... i think the folder should delete too when i delete teh thread", scoped
// to "Only when I delete the project". Before this, deleting a project archived its
// server threads and never touched the folder, and Finder couldn't remove what was
// left either: the old test folder's only contents were a root-owned `.warroom/receipts`
// that the [Zendo] share vetoes, so it looked empty and Samba still refused.
//
// The core does the real work (core/src/session/project_delete.rs): folder first with
// its own preflight, then the threads through build 55's real delete. This side owns
// the order around it, and the order is the promise: the local project only goes after
// the server answers success. A running thread, an old core, an unreachable server or
// a folder the agent can't empty all leave the project in the sidebar with the reason
// in front of Paul, never a vanished project whose files are still on the server.
//
// Nothing here touches a folder on this Mac, ever. A local-only project has no server
// workspace, so its delete is the one it always was: threads and records go, the Mac
// folder stays exactly where it is. Deleting one thread is likewise unchanged.
import { eq } from "drizzle-orm";
import { threads } from "@cloudroom/db";
import { ApiError } from "../../errors.js";
import { ProjectDeleteError, type ProjectDeleted, type ProjectDeletePreview } from "./client.js";
import { workspaceId } from "./project-copy.js";
import { capabilitiesSchema } from "./protocol.js";
import type { CloudRuntime } from "./runtime.js";
import { sandboxThread } from "./sandboxes.js";
import { binding } from "./store.js";

export interface ProjectDeletePlan {
  /** The server's own record of the folder, or null for a local-only project. */
  server: ProjectDeletePreview | null;
  /** Why the server half can't run right now, in words for the confirmation. */
  blocked?: string;
  /** Server threads this Mac knows about in the project, archived ones included. */
  serverThreadIds: string[];
  /** Of those, the ones a website sandbox holds. Their archive flow is untouched. */
  sandboxThreadIds: string[];
}

const UNREACHABLE =
  "This project has threads or a folder on your server, and the server isn't answering. Nothing was deleted. Once the server is back, delete the project again.";
const OLD_CORE =
  "Your server's Core is older than project deletion, so it can't remove the project's folder or purge its threads. Nothing was deleted. The delete will work once the Core is updated.";

export class ProjectDelete {
  constructor(private readonly rt: CloudRuntime) {}

  /** The project's server threads as this Mac knows them: every thread with a core
   *  binding, archived included, because an archived thread's bytes are still on the
   *  server and a project delete takes them too. */
  private bound(projectId: string): { threadId: string; sessionId: string | null; sandbox: boolean }[] {
    const rows = this.rt.host.db
      .select({ id: threads.id, executionTarget: threads.executionTarget })
      .from(threads)
      .where(eq(threads.projectId, projectId))
      .all();
    return rows.flatMap((row) => {
      const saved = binding(this.rt.host.db, row.id);
      return saved ? [{ threadId: row.id, sessionId: saved.sessionId, sandbox: Boolean(sandboxThread(saved.coreUrl)) }] : [];
    });
  }

  /** Whether this Mac even talks to a self-hosted Core. A website account's projects
   *  live in sandboxes, where the old archive flow is still the right one. */
  private async selfHosted(): Promise<boolean> {
    const saved = await this.rt.savedConnection().catch(() => null);
    return Boolean(saved?.token && !saved.account);
  }

  /**
   * What the confirmation needs, asked live. A project counts as local-only only when
   * the server positively has no workspace for it and this Mac holds no server binding
   * in it; an unanswered question is `blocked`, not "probably local", because guessing
   * local is how a folder gets stranded behind a deleted sidebar row.
   */
  async plan(projectId: string): Promise<ProjectDeletePlan> {
    const bound = this.bound(projectId);
    const base = {
      serverThreadIds: bound.filter((b) => !b.sandbox).map((b) => b.threadId),
      sandboxThreadIds: bound.filter((b) => b.sandbox).map((b) => b.threadId),
    };
    if (!(await this.selfHosted())) {
      return { server: null, ...base, ...(base.serverThreadIds.length ? { blocked: UNREACHABLE } : {}) };
    }
    let client;
    try {
      client = await this.rt.client();
    } catch {
      return { server: null, ...base, blocked: UNREACHABLE };
    }
    let capabilities;
    try {
      capabilities = capabilitiesSchema.parse(await client.capabilities(undefined, { models: false }));
    } catch {
      return { server: null, ...base, blocked: UNREACHABLE };
    }
    if (!capabilities.project_delete) {
      // An old core can't answer the preview either, so a project with no server
      // bindings here is the one case that's still safe to call local-only.
      return { server: null, ...base, ...(base.serverThreadIds.length ? { blocked: OLD_CORE } : {}) };
    }
    try {
      const server = await client.projectDeletePreview(workspaceId(projectId));
      // Build 76 removed App, and with it the question that used to block this
      // delete whenever its sidecar was stopped. The Core doesn't need the
      // sidecar's record to find what App left here: placed gate sessions are
      // bound threads in this project on this Mac, and the Core's cascade
      // follows the parent in thread metadata anyway, Checker copies in their
      // own workspaces included (project_delete.rs). A working one still stops
      // the delete there, by name.
      if (!server && base.serverThreadIds.length) {
        // Bindings without a workspace: threads that ran at the root or before
        // workspaces existed. There's no folder to remove, but the threads are real,
        // and only the core can purge them — so this isn't local-only.
        return { server: null, ...base, blocked: "This project's server threads aren't registered under a project folder, so the server can't purge them as a project. Nothing was deleted. Deleting those threads one by one does purge them." };
      }
      return { server, ...base };
    } catch (error) {
      return { server: null, ...base, blocked: error instanceof ProjectDeleteError ? error.message : UNREACHABLE };
    }
  }

  /**
   * Runs the server half, or throws with the project untouched locally. Returns null
   * for a local-only project, which the caller then deletes the way it always did.
   */
  async run(projectId: string): Promise<{ done: ProjectDeleted; plan: ProjectDeletePlan } | null> {
    const plan = await this.plan(projectId);
    if (plan.blocked) throw new ApiError(409, "project_delete_blocked", plan.blocked);
    if (!plan.server) return null;
    const sessions = [...new Set([
      ...this.bound(projectId).filter((b) => !b.sandbox && b.sessionId).map((b) => b.sessionId!),
    ])];
    let done: ProjectDeleted | null;
    try {
      done = await (await this.rt.client()).deleteProject(workspaceId(projectId), sessions);
    } catch (error) {
      if (error instanceof ProjectDeleteError) {
        throw new ApiError(error.status === 500 ? 500 : 409, "project_delete_refused", error.message);
      }
      throw new ApiError(503, "project_delete_unreachable",
        "The server stopped answering during the delete, so this Mac can't say how far it got. The project is still in your sidebar; deleting it again finishes the job safely.");
    }
    // Null means the workspace wasn't there when the Core looked,
    // although the preview had just seen it -- another Mac deleted
    // the project in between, or an earlier attempt got further than
    // this Mac heard. Either way the server half is done, and the
    // local delete shouldn't strand a row over it.
    return {
      done: done ?? {
        workspaceId: workspaceId(projectId),
        folder: plan.server.folder,
        folderRemoved: false,
        threadsDeleted: 0,
        goneSessions: [],
      },
      plan,
    };
  }
}
