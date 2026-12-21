// Add or change a folder: a cloud chat that started as a conversation
// and turned into real files gets a project folder (build 70), and a
// thread that already has one can leave it for another (build 74),
// without losing the conversation either way.
//
// Paul asked for the second half on 2026-12-20, after a mistaken pick
// stranded a thread in an empty Storage project: "cant add additional
// folder or change the folder either", then overnight, "add the extra
// folder additions in the next build". Build 70 was add-only on
// purpose, and the buried Move to project only lists projects that
// already exist, so a new server folder and a Mac folder were both
// out of reach. This reuses the same dialog, routes and Core
// continuation rather than growing a second move path.
//
// Paul's words: "when i start a thread and start discussing an idea …
// it doesnt look like i can add a folder afterwards? … i could
// sometime starting a chat but then it turns into an idea of real
// files that need a folder".
//
// The move itself already existed, buried in a thread menu. What this
// adds is the part that makes it usable where he actually looks: a new
// folder on the server with its real path shown before he commits, a
// folder on this Mac through the linked-folder engine, or a project he
// already has — and, in the same breath, the files the thread already
// made. Those files come in two honest shapes. A chat from build 70
// has its own directory, so its files are its own and the dialog says
// so plainly. An older thread ran in `/code` next to everything else,
// and nothing can prove which loose entries were its, so the core lists
// what belongs to no project and Paul ticks.
//
// Sequencing is the risk here, not the UI. The project's own files land
// first — clone or copy, then the linked sync — and only then do the
// ticked files copy in, without overwriting. The other order would let
// a loose `notes.md` convince the project copy that the folder already
// held work, and the Mac's real notes would never arrive.
//
// A change is deliberately quieter about files than an add. The old
// project is a real folder that other threads may share, so Zendo
// doesn't copy, move, delete or overwrite any of it, and it doesn't
// offer a tick list that would let a `.env`, a `.git` or a stale tree
// ride along by accident. Reads stay broad under every boundary, so
// Paul can ask the agent to bring a named file across when he wants
// one. The linked record belongs to the old project, not this thread,
// so it stays put for the project's other threads; only this thread
// stops syncing with it.
import { existsSync, statSync } from "node:fs";
import { basename } from "node:path";
import {
  createEventId,
  createProjectId,
  createServerOnlyProject,
  deleteProject,
  findOrCreateProjectByLocalPathSource,
  getProject,
  getPublicProjectByLocalPathSource,
  getThread,
  listPublicProjects,
  listUnarchivedAssignedChildThreads,
  setProjectHidden,
  type ProjectRow,
} from "@cloudroom/db";
import { PERSONAL_PROJECT_ID, threadScope, type Thread } from "@cloudroom/domain";
import { ApiError } from "../../errors.js";
import type { AppDeps } from "../../types.js";
import { cloudroom, isCloudThread } from "../cloudroom/commands.js";
import type { FolderCopyResult, ThreadBoundary } from "../cloudroom/client.js";
import { homeFolder, workspaceId, workspaceName } from "../cloudroom/project-copy.js";
import { binding } from "../cloudroom/store.js";
import { requirePrimaryHostId } from "../hosts/primary-host.js";
import {
  forgetLinkedFolder,
  linkFolderHere,
  linkedFolderStatus,
  linkedFolderSyncing,
  syncThreadLinkedFolder,
} from "../linked-folder/service.js";
import { allowGrantFolder, grantFolderOk, rememberGrantFolder } from "../linked-folder/mounted-drive.js";
import { fillProjectGitRemote } from "../projects/project-source-setup.js";
import { appendThreadEvent } from "./thread-events.js";
import { moveThreadToProject, pendingMove, type MoveFollowUp } from "./thread-move.js";

export type AddFolderChoice =
  | { kind: "server"; name: string; draftProjectId: string }
  | { kind: "mac"; macPath: string; name?: string }
  | { kind: "existing"; projectId: string }
  | { kind: "grant"; name: string; draftProjectId: string; grantFolder: string };

const settled = (thread: Pick<Thread, "status">) =>
  thread.status === "idle" || thread.status === "error";

/**
 * Why this thread can't be given a folder or moved to another one, or
 * null when it can. Cloud threads only: a local personal thread's
 * workspace can be detached and retired by the existing local move,
 * which could take files away as a side effect, and that's not a thing
 * to hide behind a friendly button. Children share their parent's
 * folder, and an archived thread isn't being worked in.
 */
export function addFolderRefusal(thread: Thread | null): string | null {
  if (!thread || thread.deletedAt) return "That thread doesn't exist.";
  if (!isCloudThread(thread))
    return "This thread runs on this Mac, where its own workspace already holds its files. Adding or changing a folder here is for cloud threads, so nothing was changed.";
  if (thread.archivedAt) return "Unarchive the thread first, then change its folder.";
  if (thread.parentThreadId)
    return "This thread works in its parent's folder. Change the parent's folder and this one follows.";
  return null;
}

/** A folder name from the thread's title, in the shape the server accepts. */
export function suggestedFolderName(thread: Pick<Thread, "title" | "titleFallback">): string {
  const title = (thread.title ?? thread.titleFallback ?? "").trim();
  // The first prompt makes a long, questioning title. A few words of it
  // are a better folder than all of it, and Paul edits it either way.
  const words = title.replace(/[?…!.,:;'"()[\]]/g, " ").split(/\s+/).filter(Boolean);
  const picked = words.slice(0, 5).join("-");
  return workspaceName(picked || "New-project").replace(/-+$/, "") || "New-project";
}

async function coreFor(deps: AppDeps, threadId: string) {
  const saved = binding(deps.db, threadId);
  if (!saved?.sessionId)
    throw new ApiError(409, "add_folder_unstarted", "This thread hasn't started on the server yet, so there's no conversation to move. Send a message first.");
  return { client: await cloudroom(deps).threadClient(threadId), sessionId: saved.sessionId };
}

export type FolderMode = "add" | "change";

/**
 * Where the thread really runs, checked against where this Mac files
 * it. Identity decides, never a folder name: a thread filed under a
 * project has to be running in that project's own registered workspace
 * before Zendo offers to change it. A Checker copy, a chat, the old
 * shared root and the default repository all carry a different
 * identity, and moving one of those on the strength of its sidebar
 * label would be a guess dressed as a button. The dialog names both
 * folders instead, so the mismatch is something Paul can act on.
 */
async function inspectFolder(deps: AppDeps, thread: Thread) {
  const { client, sessionId } = await coreFor(deps, thread.id);
  const report = await client.folderFiles(sessionId).catch((error: unknown) => {
    throw new ApiError(409, "add_folder_core_old", `The server's Core doesn't know about chat folders yet, so Zendo can't offer this safely. Update the Core first — nothing was changed. (${error instanceof Error ? error.message : String(error)})`);
  });
  const mode: FolderMode = thread.projectId === PERSONAL_PROJECT_ID ? "add" : "change";
  const current = mode === "change" ? getProject(deps.db, thread.projectId) : null;
  let refusal: string | null = null;
  if (mode === "add" && report.shape === "project")
    refusal = "This thread already runs in a project folder on the server, even though this Mac files it under Personal. Zendo won't guess which one you meant, so nothing was changed.";
  else if (mode === "change" && (!current || current.deletedAt))
    refusal = "The project this thread belongs to isn't here any more, so Zendo can't tell you honestly what it would be leaving. Nothing was changed.";
  else if (mode === "change" && (report.shape !== "project" || report.workspace_id !== workspaceId(thread.projectId)))
    refusal = `This thread is filed under ${current!.name}, but the server runs it in ${report.workspace}, which isn't ${current!.name}'s own folder. That happens with a checker's copy and a few older threads, and Zendo won't move it on a guess — nothing was changed.`;
  // The boundary comes from the Core that enforces it. A Core that
  // won't answer this one read doesn't get to block the move, though:
  // the continuation inherits the boundary either way, and the dialog
  // says it stays without pretending to list what it couldn't read.
  const boundary = await client.boundary(sessionId)
    .then((answer) => answer.boundary)
    .catch(() => null);
  return { client, sessionId, report, mode, current, refusal, boundary };
}

export async function addFolderState(deps: AppDeps, threadId: string) {
  const thread = getThread(deps.db, threadId);
  const refusal = addFolderRefusal(thread);
  if (!thread || refusal) return { eligible: false, reason: refusal };
  const seen = await inspectFolder(deps, thread);
  if (seen.refusal) return { eligible: false, reason: seen.refusal, mode: seen.mode };
  const { report, mode, current } = seen;
  const children = listUnarchivedAssignedChildThreads(deps.db, { parentThreadId: thread.id });
  const currentStatus = current ? linkedFolderStatus(deps, current.id) : null;
  return {
    eligible: true,
    reason: null,
    mode,
    shape: report.shape,
    workspace: report.workspace,
    attributable: report.attributable,
    // A change offers no tick list. The old project may be shared, and
    // its `.env` files, history and stale trees shouldn't ride along
    // because a dialog made them easy to tick.
    files: mode === "add" ? (report.files ?? []) : [],
    current: current ? {
      id: current.id,
      name: current.name,
      kind: currentStatus!.kind,
      macPath: currentStatus!.macPath,
      otherMacPath: currentStatus!.otherMacPath,
      serverPath: report.workspace,
      syncing: linkedFolderSyncing(current.id),
    } : null,
    boundary: seen.boundary,
    // Minted here so the dialog can show the real path, collision
    // suffix and all: the suffix carries this ID, and a preview with a
    // different ID would show a path that never happens.
    draftProjectId: createProjectId(),
    suggestedName: suggestedFolderName(thread),
    busy: !settled(thread),
    subagentsBusy: children.some((child) => !settled(child)),
    queued: pendingMove(thread.id),
    projects: listPublicProjects(deps.db)
      .filter((project) => project.id !== PERSONAL_PROJECT_ID && project.id !== thread.projectId)
      .map((project) => {
        const status = linkedFolderStatus(deps, project.id);
        return {
          id: project.id,
          name: project.name,
          kind: status.kind,
          macPath: status.macPath,
          serverPath: status.serverPath,
        };
      }),
  };
}

export async function planServerFolder(deps: AppDeps, threadId: string, draftProjectId: string, name: string) {
  const { client } = await coreFor(deps, threadId);
  const clean = workspaceName(name.trim());
  const plan = await client.workspacePlan(workspaceId(draftProjectId), clean).catch((error: unknown) => {
    throw new ApiError(409, "add_folder_plan", error instanceof Error ? error.message : String(error));
  });
  return { ...plan, name: clean, taken: plan.folder !== clean };
}

/** Whether a folder on this Mac is already a project here. */
export function checkMacFolder(deps: AppDeps, macPath: string) {
  if (!existsSync(macPath) || !statSync(macPath).isDirectory())
    throw new ApiError(409, "add_folder_mac", "That isn't a folder on this Mac, so nothing was linked. Pick the folder itself and try again.");
  if (homeFolder(macPath))
    throw new ApiError(409, "add_folder_mac", "That's a home folder, or it holds one, so Zendo won't sync a project into it — the folder needs to be the project's own. Nothing was linked.");
  const hostId = requirePrimaryHostId(deps);
  const existing = getPublicProjectByLocalPathSource(deps.db, { type: "local_path", hostId, path: macPath });
  return {
    macPath,
    name: basename(macPath),
    existing: existing ? { id: existing.id, name: existing.name } : null,
  };
}

/** What the thread records afterwards. Durable, and specific enough to act on. */
export function folderNotice(input: {
  projectName: string;
  workspacePath: string | null;
  macPath: string | null;
  attributable: boolean;
  ticked: string[];
  copy: FolderCopyResult | null;
  copyError?: string;
  syncError?: string | null;
  /** Set only on a change: what the thread left, and what followed it. */
  change?: {
    fromName: string;
    fromWorkspace: string;
    /** The old project's folder on this Mac, when it's linked here. */
    fromMacPath: string | null;
    boundary: ThreadBoundary | null;
  };
  /** The grant the /Volumes guard recognised, and what allowing it did. */
  grantNote?: string;
}): string {
  const where = input.workspacePath
    ? `The agent restarted in ${input.workspacePath}`
    : `The agent restarted in ${input.projectName}'s folder on the server`;
  const lines = [
    `${where}${input.macPath ? `, linked to ${input.macPath} on this Mac` : ""}. The conversation came across; tool output didn't, so the agent re-reads the folder rather than remembering what commands printed.`,
  ];
  const names = (list: string[]) => list.join(", ");
  if (input.copyError) {
    lines.push(`The move itself worked, but the files you ticked didn't copy: ${input.copyError} They're still where they were.`);
  } else if (input.copy) {
    const copied = input.copy.copied.map((file) => file.name);
    if (copied.length)
      lines.push(`Copied in: ${names(copied)}. ${input.attributable ? "The chat's own folder still holds the originals." : `The originals are still loose in ${input.copy.from} — Zendo copied, it didn't move or delete anything.`}`);
    if (input.copy.already_there.length)
      lines.push(`Already in the folder, so left alone: ${names(input.copy.already_there)}. Zendo doesn't overwrite a file that's already there.`);
    if (input.copy.failed.length)
      lines.push(`Didn't copy: ${input.copy.failed.map((file) => `${file.name} (${file.error})`).join(", ")}.`);
    if (input.copy.missing.length)
      lines.push(`No longer there to copy: ${names(input.copy.missing)}.`);
    const links = input.copy.copied.reduce((total, file) => total + file.skipped_links, 0);
    if (links) lines.push(`${links} link${links === 1 ? "" : "s"} inside those folders didn't come across, because a link can point anywhere on the server.`);
  } else if (input.change) {
    const { fromName, fromWorkspace, fromMacPath, boundary } = input.change;
    lines.push(`${fromName} stays exactly where it was, at ${fromWorkspace}. Zendo didn't copy, move, delete or overwrite any of its files; the thread's own attachments followed it, as they do in Move to project. Reads stay broad, so you can ask the agent to bring a named file across.`);
    if (fromMacPath)
      lines.push(`${fromName} stays linked to ${fromMacPath} on this Mac for its other threads. This thread won't sync with that folder again.`);
    lines.push(
      boundary?.mode === "full"
        ? "The edit boundary is still Full access. Changing folders didn't narrow it behind your back."
        : boundary?.mode === "custom" && boundary.folders.length
          ? `The edit boundary followed the thread: the new folder, plus the extra folders you granted (${boundary.folders.join(", ")}). The project part of the boundary now means the new folder, and an extra folder you granted on purpose stays granted until you remove it in the pill.`
          : boundary?.mode === "project"
            ? "The edit boundary followed the thread, and Project only now means the new folder rather than the old one."
            : "The edit boundary followed the thread unchanged; the pill shows where it landed.",
    );
  } else if (!input.ticked.length) {
    lines.push("No files were copied in.");
  }
  if (input.syncError) lines.push(`The linked folder didn't sync cleanly: ${input.syncError}`);
  if (input.grantNote) lines.push(input.grantNote);
  return lines.join("\n\n");
}

/** A sync in flight is a decision already running. The move waits for Paul to ask again rather than racing the engine over the same folders. */
function refuseWhileSyncing(projectId: string, name: string): void {
  if (linkedFolderSyncing(projectId))
    throw new ApiError(409, "folder_syncing", `${name}'s linked folder is syncing right now. Give it a moment to finish, then change the folder — nothing was changed.`);
}

async function projectFor(
  deps: AppDeps,
  choice: AddFolderChoice,
  current: ProjectRow | null,
): Promise<{ project: ProjectRow; created: boolean; macPath: string | null }> {
  const same = (name: string) => {
    throw new ApiError(409, "folder_same", `This thread is already in ${name}, so there's nothing to change. Pick a different folder, or cancel.`);
  };
  if (choice.kind === "existing") {
    const project = getProject(deps.db, choice.projectId);
    if (!project || project.deletedAt || project.id === PERSONAL_PROJECT_ID)
      throw new ApiError(404, "project_not_found", "That project isn't here any more, so nothing was changed.");
    if (project.id === current?.id) same(project.name);
    refuseWhileSyncing(project.id, project.name);
    return { project, created: false, macPath: linkedFolderStatus(deps, project.id).macPath };
  }
  if (choice.kind === "grant") {
    // The same grant folder again is the project it already made, not
    // a twin beside it. The dialog preselects that project when it
    // knows; this is the same answer when it didn't.
    const already = listPublicProjects(deps.db, "all")
      .find((project) => project.grantFolder === choice.grantFolder);
    if (already) {
      if (already.id === current?.id) same(already.name);
      setProjectHidden(deps.db, deps.hub, already.id, false);
      return { project: getProject(deps.db, already.id)!, created: false, macPath: null };
    }
  }
  if (choice.kind === "server" || choice.kind === "grant") {
    if (!/^proj_[A-Za-z0-9_-]{4,40}$/.test(choice.draftProjectId))
      throw new ApiError(400, "add_folder_draft", "That folder request doesn't fit, so nothing was created.");
    const existing = getProject(deps.db, choice.draftProjectId);
    if (existing && existing.id === current?.id) same(existing.name);
    if (existing) return { project: existing, created: false, macPath: null };
    const name = choice.name.trim() || "New project";
    // No Git repository, because Paul didn't ask for one. The footer
    // goes on saying so, and he can init one when the work wants it.
    const project = createServerOnlyProject(deps.db, deps.hub, {
      id: choice.draftProjectId, name,
      ...(choice.kind === "grant" ? { grantFolder: choice.grantFolder } : {}),
    });
    return { project, created: true, macPath: null };
  }
  const checked = checkMacFolder(deps, choice.macPath);
  if (checked.existing) {
    if (checked.existing.id === current?.id)
      throw new ApiError(409, "folder_same", `That folder is already ${checked.existing.name}, the project this thread is in, so there's nothing to change. If you unlinked it and want the sync back, the folder pill in the thread links it again.`);
    refuseWhileSyncing(checked.existing.id, checked.existing.name);
    // Already a project here: use it rather than making a twin that
    // syncs the same Mac folder to a second server folder.
    setProjectHidden(deps.db, deps.hub, checked.existing.id, false);
    const project = getProject(deps.db, checked.existing.id)!;
    linkFolderHere(deps, project.id, choice.macPath);
    return { project, created: false, macPath: choice.macPath };
  }
  const hostId = requirePrimaryHostId(deps);
  const source = { type: "local_path" as const, hostId, path: choice.macPath };
  const { project } = findOrCreateProjectByLocalPathSource(deps.db, deps.hub, {
    name: choice.name?.trim() || checked.name,
    source,
  });
  await fillProjectGitRemote(deps, project, source).catch(() => undefined);
  linkFolderHere(deps, project.id, choice.macPath);
  return { project, created: true, macPath: choice.macPath };
}

export async function addFolder(
  deps: AppDeps,
  threadId: string,
  choice: AddFolderChoice,
  files: string[],
) {
  const thread = getThread(deps.db, threadId);
  const refusal = addFolderRefusal(thread);
  if (!thread || refusal) throw new ApiError(409, "add_folder_refused", refusal ?? "That thread doesn't exist.");
  const seen = await inspectFolder(deps, thread);
  if (seen.refusal) throw new ApiError(409, "add_folder_refused", seen.refusal);
  const { client, report, mode, current } = seen;
  if (mode === "change" && files.length)
    throw new ApiError(400, "folder_change_files", "Changing a folder doesn't copy the old project's files, so that request doesn't fit and nothing was changed. Ask the agent to bring a named file across once it's in the new folder.");
  const children = listUnarchivedAssignedChildThreads(deps.db, { parentThreadId: thread.id });
  if (children.some((child) => !settled(child)))
    throw new ApiError(409, "thread_busy", "This thread's subagents are still working in the folder it has. Wait until they finish, then change its folder — nothing was changed.");
  // Checked before anything is created or linked, so a refusal leaves
  // the sidebar exactly as it was. A sync that starts later still
  // carries the old project's own folders, because the engine captured
  // them; this is about not knowingly racing one Paul can see running.
  if (current) refuseWhileSyncing(current.id, current.name);
  const fromStatus = current ? linkedFolderStatus(deps, current.id) : null;

  if (choice.kind === "grant") {
    // Before anything is created: the grant has to be a grant, and it
    // has to be there. Listing it also wakes an idle automount, so the
    // boundary the Core canonicalises afterwards isn't the first touch.
    if (!grantFolderOk(choice.grantFolder))
      throw new ApiError(400, "add_folder_grant", "That isn't a grant folder on the server, so nothing was created.");
    await client.boundaryFolders(choice.grantFolder).catch(() => {
      throw new ApiError(409, "add_folder_grant", `${choice.grantFolder} isn't there on the server right now — the grant may not be mounted. Nothing was created, and this thread stays where it was.`);
    });
  }
  const { project, created, macPath } = await projectFor(deps, choice, current);
  const ticked = mode === "add" ? [...new Set(files)].slice(0, 500) : [];

  const followUp: MoveFollowUp = async (info) => {
    let syncError: string | null = null;
    const syncIfLinked = async () => {
      if (linkedFolderStatus(deps, project.id).kind !== "linked") return;
      const status = await syncThreadLinkedFolder(deps, threadId);
      syncError = status.lastError;
    };
    let copy: FolderCopyResult | null = null;
    let copyError: string | undefined;
    try {
      // The Mac's files first, so a name that's already the project's
      // stays the project's.
      await syncIfLinked();
      if (ticked.length) {
        if (!info.fromSession || !info.toSession)
          throw new Error("the server didn't name both sessions");
        copy = await client.copyFolderFiles(info.fromSession, info.toSession, ticked);
        // And back again, so what just landed on the server is in the
        // folder Paul picked rather than only in the server copy.
        if (copy.copied.length) await syncIfLinked();
      }
    } catch (error) {
      copyError = error instanceof Error ? error.message : String(error);
    }
    let grantNote: string | undefined;
    if (choice.kind === "grant") {
      // The project is deliberately small and empty apart from the
      // ticked files; the work itself happens in the grant. If the
      // boundary won't take it, say so here rather than leaving Paul
      // with a thread that looks set up and can't write.
      rememberGrantFolder(deps, project.id, choice.grantFolder);
      grantNote = await allowGrantFolder(deps, threadId, choice.grantFolder)
        .then((allowed) => allowed.note)
        .catch((error: unknown) =>
          `The server project is made, but ${choice.grantFolder} couldn't be allowed in this thread: ${error instanceof Error ? error.message : String(error)} You can add it from the boundary pill in the composer.`);
    }
    appendThreadEvent(deps, {
      threadId,
      environmentId: getThread(deps.db, threadId)?.environmentId ?? null,
      type: "system/operation",
      scope: threadScope(),
      data: {
        operation: mode === "change" ? "folder_changed" : "folder_added",
        operationId: createEventId(),
        status: copyError ? "failed" : "completed",
        message: folderNotice({
          projectName: project.name,
          workspacePath: info.workspacePath ?? copy?.to ?? null,
          macPath,
          attributable: report.attributable,
          ticked,
          copy,
          copyError,
          syncError,
          change: current ? {
            fromName: current.name,
            fromWorkspace: report.workspace,
            fromMacPath: fromStatus?.kind === "linked" ? fromStatus.macPath : null,
            boundary: seen.boundary,
          } : undefined,
          grantNote,
        }),
        metadata: {
          projectId: project.id,
          workspacePath: info.workspacePath,
          from: report.workspace,
          shape: report.shape,
          copied: copy?.copied.map((file) => file.name) ?? [],
          alreadyThere: copy?.already_there ?? [],
          mode,
          fromProjectId: current?.id ?? null,
        },
      },
    });
  };

  try {
    const result = await moveThreadToProject(deps, threadId, project.id, "local", followUp);
    return {
      mode,
      moved: result.moved,
      queued: !result.moved,
      filesPending: result.filesPending ?? false,
      workspacePath: result.workspacePath ?? null,
      project: { id: project.id, name: project.name },
      thread: result.thread,
    };
  } catch (error) {
    // A failed switch leaves everything as it was, the sidebar
    // included. The draft ID stays usable, so trying again recreates
    // the same row and the server folder the plan promised.
    if (created && getThread(deps.db, threadId)?.projectId !== project.id) {
      forgetLinkedFolder(deps, project.id);
      deleteProject(deps.db, deps.hub, project.id);
    }
    throw error;
  }
}
