// Which folder a project has, and when its linked folder syncs.
//
// The record lives on this Mac, in Zendo's data folder, one file per
// project — because a linked folder belongs to one Mac. The manifest
// inside it is this Mac's agreement with the server about what both
// folders held last time; the other Mac has its own record, or none,
// and either way it can't act on this one's memory. That's the whole
// multi-Mac story, and it's deliberately boring: the Studio syncs
// APP Test to Documents, the MacBook shows the server copy and offers
// to link a folder of its own, and neither can delete anything on the
// other by syncing.
//
// Adoption matters as much as the sync. A project Paul already has —
// APP Test is the live one — was copied to the server once by the old
// project copy, which then forgot about it. The project record didn't
// forget: it still knows the folder on this Mac the copy came from. So
// a project with a folder here and no linked-folder record gets one,
// with no manifest, and the engine's first sync brings the server's
// work down without removing a thing. Orphaning the projects he
// already has to make the new ones tidy would have been backwards.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import { PERSONAL_PROJECT_ID } from "@cloudroom/domain";
import {
  getProject,
  getThread,
  listProjectSourcesByProjectIds,
  listPublicProjects,
} from "@cloudroom/db";
import type { AppDeps } from "../../types.js";
import { resolvePrimaryHostId } from "../hosts/primary-host.js";
import { cloudroom } from "../cloudroom/commands.js";
import { binding } from "../cloudroom/store.js";
import { homeFolder, workspaceId } from "../cloudroom/project-copy.js";
import {
  syncLinkedFolder,
  type ConflictResolution,
  type Manifest,
  type MassRemoval,
  type MassRemovalDecision,
  type SyncConflict,
  type SkippedFile,
} from "./engine.js";
import { serverFolder } from "./remote.js";

export interface LastSync {
  at: string;
  downloaded: number;
  uploaded: number;
  movedAside: number;
  removedOnServer: number;
  deferred: number;
  conflicts: SyncConflict[];
  /** A mass removal the breaker held for Paul's say-so, if one is waiting. */
  massRemoval: MassRemoval | null;
  /** Capped for the record; `skippedCount` is the true number the thread shows. */
  skipped: SkippedFile[];
  skippedCount: number;
  removedTo: string | null;
  firstSync: boolean;
  /** A few names for the thread to show, not the whole transfer. */
  sample: string[];
}

export interface LinkRecord {
  version: 1;
  projectId: string;
  mode: "linked" | "server-only";
  macPath: string | null;
  serverPath: string | null;
  manifest: Manifest | null;
  lastSync: LastSync | null;
  lastError: string | null;
  /** Build 76: older records may carry a `gateSignature` from the removed App feature. Nothing reads it, and the next save of a fresh record won't write one. */
  adopted?: boolean;
}

/**
 * What the thread and the picker show. Plain kinds, because the words
 * Paul reads come straight from these:
 *   linked      a folder on this Mac; the server works, files come back
 *   server-only the folder is on the Zendo server and stays there
 *   other-mac   linked to a folder on Paul's other Mac, not this one
 *   local       a local thread, which never leaves this Mac at all
 *   none        no project folder to talk about
 */
export interface LinkedFolderStatus {
  kind: "linked" | "server-only" | "other-mac" | "local" | "none";
  projectId: string | null;
  macPath: string | null;
  serverPath: string | null;
  otherMacPath: string | null;
  macFolderMissing?: boolean;
  /** Why Zendo won't sync this record at all, when it won't. */
  syncBlocked?: string | null;
  lastSync: LastSync | null;
  lastError: string | null;
  syncing?: boolean;
}

const dir = (dataDir: string) => join(dataDir, "linked-folders");
const recordPath = (dataDir: string, projectId: string) =>
  join(dir(dataDir), `${projectId.replace(/[^A-Za-z0-9._-]/g, "_")}.json`);

function loadRecord(dataDir: string, projectId: string): LinkRecord | null {
  try {
    const parsed = JSON.parse(
      readFileSync(recordPath(dataDir, projectId), "utf8"),
    ) as LinkRecord;
    return parsed.version === 1 && parsed.projectId === projectId
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function saveRecord(dataDir: string, record: LinkRecord): void {
  mkdirSync(dir(dataDir), { recursive: true });
  const path = recordPath(dataDir, record.projectId);
  // Whole-file rename, like the pending registrations: a crash leaves
  // the old manifest or the new one, and the engine heals from either.
  writeFileSync(`${path}.tmp`, JSON.stringify(record, null, 1));
  renameSync(`${path}.tmp`, path);
}

interface ProjectFolders {
  own: string | null;
  other: string | null;
}

function projectFolders(deps: AppDeps, projectId: string): ProjectFolders {
  const host = resolvePrimaryHostId(deps);
  const sources = listProjectSourcesByProjectIds(deps.db, [projectId]).filter(
    (s) => s.path,
  );
  const own = sources.filter((s) => host && s.hostId === host);
  const other = sources.filter((s) => !host || s.hostId !== host);
  const pick = (list: typeof sources) =>
    (
      list.find((s) => existsSync(s.path!)) ??
      list.find((s) => s.isDefault) ??
      list[0]
    )?.path ?? null;
  return { own: pick(own), other: pick(other) };
}

/**
 * The project's record, adopting it first if this Mac has its folder
 * and nobody has decided anything yet. A project Paul explicitly put
 * on the server only keeps that decision — adoption only fills a blank.
 */
function ensureRecord(deps: AppDeps, projectId: string): LinkRecord | null {
  const existing = loadRecord(deps.config.dataDir, projectId);
  if (existing) return existing;
  const { own } = projectFolders(deps, projectId);
  // The same check linking by hand gets. A project whose recorded
  // folder is a home folder, or holds one, isn't adopted into a sync
  // just because a status read asked about it — Paul can still link
  // the project's own folder by hand, and that path explains itself.
  if (!own || homeFolder(own)) return null;
  const record: LinkRecord = {
    version: 1,
    projectId,
    mode: "linked",
    macPath: own,
    serverPath: null,
    manifest: null,
    lastSync: null,
    lastError: null,
    adopted: true,
  };
  saveRecord(deps.config.dataDir, record);
  return record;
}

/**
 * An adopted record Zendo must not first-sync on its own (2026-12-21).
 *
 * Northwind is the live one: the Studio's project record names
 * /Volumes/Work/accounts/Northwind, adoption turned that into a linked
 * folder with no manifest, and nobody ever chose that. If Work remounted
 * and Paul opened the thread, the first sync would have reconciled a
 * 5.4 GB client tree against the five hand-copied files in
 * /code/Northwind, through his Mac, without asking. A /Volumes path can
 * be a share or a plugged-in drive and this record doesn't say which,
 * so the rule is the simple one: adopted, no manifest, under /Volumes
 * means no silent first sync. Paul can still keep the project on the
 * server only, or link a folder on purpose — linking by hand clears
 * the adopted mark, because then it's his choice and the guard warned
 * him first.
 */
export function adoptedVolumesBlock(record: LinkRecord | null): string | null {
  if (!record || record.mode !== "linked" || !record.adopted || record.manifest) return null;
  if (!record.macPath || !/^\/Volumes\/[^/]+/.test(record.macPath)) return null;
  return `Zendo found ${record.macPath} in this project's old record and adopted it as a linked folder, but nobody ever chose that, and the two folders have never synced. A first sync could reconcile a whole network share against this project's server folder through this Mac, so Zendo won't run one on its own. Keep the project on the server only, or link a folder here on purpose if a copy on this Mac is what you want.`;
}

const inFlight = new Map<string, { promise: Promise<LinkedFolderStatus> }>();

/**
 * Whether a new sync request can simply join the one already running.
 * It can't when Paul is answering a question the running sync started
 * before: joining would swallow the answer he just gave. Everything
 * else carries the same work, because the gate sync that used to hold
 * his uploads back went with App in build 76.
 */
export function shouldJoinSync(
  running: object | undefined,
  request: { hasAnswer: boolean },
): boolean {
  return Boolean(running) && !request.hasAnswer;
}

/**
 * A sync's outcome, applied to the record as it stands now — or
 * dropped, when the record no longer describes the folder the sync
 * ran on. Paul relinking to a different folder, or putting the
 * project on the server only, while a sync runs is a decision; the
 * sync finishing afterwards doesn't get to write the old folder,
 * manifest and mode back over it. Only the sync's own fields travel.
 */
export function applySyncOutcome(
  fresh: LinkRecord | null,
  started: { macPath: string | null; mode: LinkRecord["mode"] },
  patch: Partial<
    Pick<LinkRecord, "manifest" | "serverPath" | "lastSync" | "lastError">
  >,
): LinkRecord | null {
  if (
    !fresh ||
    fresh.macPath !== started.macPath ||
    fresh.mode !== started.mode
  )
    return null;
  return { ...fresh, ...patch };
}

export function linkedFolderStatus(
  deps: AppDeps,
  projectId: string | null,
): LinkedFolderStatus {
  const blank: LinkedFolderStatus = {
    kind: "none",
    projectId,
    macPath: null,
    serverPath: null,
    otherMacPath: null,
    lastSync: null,
    lastError: null,
  };
  if (!projectId || projectId === PERSONAL_PROJECT_ID) return blank;
  if (!getProject(deps.db, projectId)) return blank;
  const record = ensureRecord(deps, projectId);
  const { other } = projectFolders(deps, projectId);
  if (!record) {
    // No folder on this Mac. If the other Mac has one, say so — that's
    // the difference between "server-only on purpose" and "not linked
    // here yet", and only the second should offer to link one.
    return {
      ...blank,
      kind: other ? "other-mac" : "server-only",
      otherMacPath: other,
    };
  }
  if (record.mode === "server-only")
    return {
      ...blank,
      kind: "server-only",
      macPath: record.macPath,
      serverPath: record.serverPath,
      otherMacPath: other,
      lastSync: record.lastSync,
      lastError: record.lastError,
    };
  return {
    kind: "linked",
    projectId,
    macPath: record.macPath,
    serverPath: record.serverPath,
    otherMacPath: other,
    macFolderMissing: !record.macPath || !existsSync(record.macPath),
    syncBlocked: adoptedVolumesBlock(record),
    lastSync: record.lastSync,
    lastError: record.lastError,
    syncing: inFlight.has(projectId),
  };
}

/** Read-only: does this project need no checkout on any Mac? No adoption on a list read. */
export function projectServerOnly(deps: AppDeps, projectId: string): boolean {
  if (!projectId || projectId === PERSONAL_PROJECT_ID) return false;
  if (getProject(deps.db, projectId)?.grantFolder) return true;
  const record = loadRecord(deps.config.dataDir, projectId);
  if (record) return record.mode === "server-only";
  return !projectFolders(deps, projectId).own;
}

/** Every project's folder in one read, for the picker. */
export function allLinkedFolderStatuses(deps: AppDeps): LinkedFolderStatus[] {
  return listPublicProjects(deps.db)
    .filter((p) => p.id !== PERSONAL_PROJECT_ID)
    .map((p) => linkedFolderStatus(deps, p.id));
}

export interface ThreadWorkspaceIdentity {
  path?: string;
  shape?: string;
  workspace_id?: string;
}

/**
 * The one workspace a project's linked folder may sync with: the
 * project's own registered folder on the core. Identity decides,
 * never a folder name. A Checker copy, a chat under .chats, an old
 * thread in /code itself, the default repository, a subfolder
 * workspace, and any later scratch space Zendo makes all carry a
 * different registered identity (and usually a different shape), so
 * none of them can offer itself for sync merely because its thread
 * is filed under a project. Attachments aren't workspaces at all.
 */
export function isProjectSyncWorkspace(
  projectId: string,
  workspace: ThreadWorkspaceIdentity | null | undefined,
): boolean {
  return (
    workspace?.shape === "project" &&
    workspace.workspace_id === workspaceId(projectId)
  );
}

const workspaceBySession = new Map<string, ThreadWorkspaceIdentity>();

async function threadWorkspaceIdentity(
  deps: AppDeps,
  threadId: string,
): Promise<ThreadWorkspaceIdentity | null> {
  const saved = binding(deps.db, threadId);
  if (!saved?.sessionId) return null;
  const sessionId = `${saved.coreUrl}\n${saved.sessionId}`;
  // A session never changes workspace; a move mints a new session.
  // Caching by session keeps the eight-second status poll local.
  const cached = workspaceBySession.get(sessionId);
  if (cached) return cached;
  const workspace = (await cloudroom(deps)
    .threadWorkspace(threadId)
    .catch(() => null)) as ThreadWorkspaceIdentity | null;
  if (workspace?.path) workspaceBySession.set(sessionId, workspace);
  return workspace;
}

const noFolder = (projectId: string | null): LinkedFolderStatus => ({
  kind: "none",
  projectId,
  macPath: null,
  serverPath: null,
  otherMacPath: null,
  lastSync: null,
  lastError: null,
});

export async function threadLinkedFolderStatus(
  deps: AppDeps,
  threadId: string,
): Promise<LinkedFolderStatus> {
  const thread = getThread(deps.db, threadId);
  if (!thread) return noFolder(null);
  if (thread.executionTarget !== "cloud")
    return {
      ...linkedFolderStatus(deps, thread.projectId),
      kind: "local",
    };
  if (thread.projectId && thread.projectId !== PERSONAL_PROJECT_ID) {
    const workspace = await threadWorkspaceIdentity(deps, threadId);
    // An unstarted thread has no workspace yet and keeps the
    // project's ordinary face. A started one in anything but the
    // project's own folder gets no pill, no banner and no sync
    // trigger: "none" is how the provider already spells that.
    if (workspace && !isProjectSyncWorkspace(thread.projectId, workspace))
      return noFolder(thread.projectId);
  }
  return linkedFolderStatus(deps, thread.projectId);
}

async function runSync(
  deps: AppDeps,
  threadId: string,
  resolutions?: Record<string, ConflictResolution>,
  massRemoval?: MassRemovalDecision,
): Promise<LinkedFolderStatus> {
  const thread = getThread(deps.db, threadId);
  if (!thread || thread.executionTarget !== "cloud")
    return threadLinkedFolderStatus(deps, threadId);
  const projectId = thread.projectId;
  const workspace =
    projectId && projectId !== PERSONAL_PROJECT_ID
      ? await threadWorkspaceIdentity(deps, threadId)
      : null;
  if (workspace && projectId && !isProjectSyncWorkspace(projectId, workspace))
    return noFolder(projectId);
  const record =
    projectId && projectId !== PERSONAL_PROJECT_ID
      ? ensureRecord(deps, projectId)
      : null;
  if (!record || record.mode !== "linked" || !record.macPath)
    return linkedFolderStatus(deps, projectId);
  if (adoptedVolumesBlock(record)) return linkedFolderStatus(deps, projectId);
  const started = { macPath: record.macPath, mode: record.mode };
  const saveOutcome = (patch: Parameters<typeof applySyncOutcome>[2]): void => {
    const next = applySyncOutcome(
      loadRecord(deps.config.dataDir, projectId!),
      started,
      patch,
    );
    if (next) saveRecord(deps.config.dataDir, next);
  };
  try {
    if (!existsSync(record.macPath) || !statSync(record.macPath).isDirectory())
      throw new Error(
        `The folder on this Mac (${record.macPath}) isn't there any more, so Zendo didn't sync and didn't recreate it. Put it back, or link a different folder here.`,
      );
    const serverPath = workspace?.path;
    if (!serverPath)
      throw new Error(
        "This thread hasn't started on the server yet, so its project folder doesn't exist there. The sync will run once it has.",
      );
    if (record.serverPath && record.serverPath !== serverPath)
      throw new Error(
        `This thread's server folder is ${serverPath}, but this Mac's linked folder has been syncing with ${record.serverPath}. Zendo won't point one Mac folder at two server folders — nothing was changed.`,
      );
    const remote = serverFolder(async (command, stdin) => {
      const result = await cloudroom(deps).runOnVm(
        { command, stdin: stdin?.toString("hex") ?? "" },
        threadId,
      );
      if (result.truncated)
        throw new Error(
          "The server's answer about the project folder was cut off, so the sync stopped there rather than guess. Anything carried earlier in this sync is in place, and the next sync will check the whole folder again and finish the job.",
        );
      return {
        code: result.code,
        stdout: Buffer.from(result.stdout, "hex"),
        stderr: Buffer.from(result.stderr, "hex"),
      };
    }, serverPath);
    const { manifest, summary } = await syncLinkedFolder({
      macPath: record.macPath,
      manifest: record.manifest,
      remote,
      resolutions,
      massRemoval,
    });
    saveOutcome({
      manifest,
      serverPath,
      lastError: null,
      lastSync: {
        at: new Date().toISOString(),
        downloaded: summary.downloaded.length,
        uploaded: summary.uploaded.length,
        movedAside: summary.movedAside.length,
        removedOnServer: summary.removedOnServer.length,
        deferred: summary.deferred.length,
        conflicts: summary.conflicts,
        massRemoval: summary.massRemoval,
        skipped: summary.skipped.slice(0, 100),
        skippedCount: summary.skipped.length,
        removedTo: summary.removedTo,
        firstSync: summary.firstSync,
        sample: [
          ...summary.downloaded.slice(0, 5),
          ...summary.movedAside.slice(0, 3),
        ],
      },
    });
  } catch (error) {
    // The thread shows this rather than a sync that quietly didn't
    // happen. The manifest keeps its old value; the engine heals from
    // it on the next run, including work that landed before the drop.
    saveOutcome({
      lastError: error instanceof Error ? error.message : String(error),
    });
  }
  return linkedFolderStatus(deps, projectId);
}

/**
 * Syncs a thread's project, one sync per project at a time. A second
 * request while one runs joins it, unless it carries an answer.
 */
export function syncThreadLinkedFolder(
  deps: AppDeps,
  threadId: string,
  resolutions?: Record<string, ConflictResolution>,
  massRemoval?: MassRemovalDecision,
): Promise<LinkedFolderStatus> {
  const thread = getThread(deps.db, threadId);
  const projectId = thread?.projectId;
  if (!projectId)
    return threadLinkedFolderStatus(deps, threadId);
  const running = inFlight.get(projectId);
  if (
    running &&
    shouldJoinSync(running, {
      hasAnswer: Boolean(resolutions || massRemoval),
    })
  )
    return running.promise;
  // Chained, not parallel: a sync carrying an answer runs the moment
  // the one in flight finishes, with a fresh look at both folders.
  // The chain runs even if the earlier sync failed outright, because
  // Paul pressing the button after a failure is asking for a retry.
  const start = () =>
    runSync(deps, threadId, resolutions, massRemoval);
  const next = running ? running.promise.then(start, start) : start();
  const entry = { promise: next };
  inFlight.set(projectId, entry);
  const settle = () => {
    if (inFlight.get(projectId) === entry) inFlight.delete(projectId);
  };
  void next.then(settle, settle);
  return next;
}

export function linkFolderHere(
  deps: AppDeps,
  projectId: string,
  macPath: string,
): LinkedFolderStatus {
  if (
    !isAbsolute(macPath) ||
    !existsSync(macPath) ||
    !statSync(macPath).isDirectory()
  )
    throw new Error(
      "That isn't a folder on this Mac, so nothing was linked. Pick the folder itself and try again.",
    );
  if (homeFolder(macPath))
    throw new Error(
      "That's a home folder, or it holds one, so Zendo won't sync a project into it — the folder needs to be the project's own. Nothing was linked.",
    );
  const record = loadRecord(deps.config.dataDir, projectId) ?? {
    version: 1 as const,
    projectId,
    mode: "linked" as const,
    macPath: null,
    serverPath: null,
    manifest: null,
    lastSync: null,
    lastError: null,
  };
  // A different folder starts over with no manifest. The old manifest
  // describes an agreement with a folder this isn't, and believing it
  // is exactly how a sync talks itself into a deletion.
  if (record.macPath !== macPath) {
    record.manifest = null;
    record.lastSync = null;
    }
  record.mode = "linked";
  record.macPath = macPath;
  record.lastError = null;
  // Paul picked this one himself, guard and all. Leaving the adopted
  // mark on would keep the /Volumes block in force against his own
  // choice, including "Link it anyway" on the very path adoption found.
  record.adopted = false;
  saveRecord(deps.config.dataDir, record);
  return linkedFolderStatus(deps, projectId);
}

export function keepOnServerOnly(
  deps: AppDeps,
  projectId: string,
): LinkedFolderStatus {
  const record = ensureRecord(deps, projectId) ?? {
    version: 1 as const,
    projectId,
    mode: "server-only" as const,
    macPath: null,
    serverPath: null,
    manifest: null,
    lastSync: null,
    lastError: null,
  };
  record.mode = "server-only";
  saveRecord(deps.config.dataDir, record);
  return linkedFolderStatus(deps, projectId);
}

/** Whether a sync for this project is running right now. A project delete waits for
 *  Paul to retry rather than racing one: a sync mid-flight could put files back into
 *  a folder the server is removing, or recreate it just after. */
export function linkedFolderSyncing(projectId: string): boolean {
  return inFlight.has(projectId);
}

/** Drops this Mac's link record for a deleted project. The record only — the folder
 *  on this Mac is Paul's and a project delete never touches it. Without this the
 *  manifest would outlive the project and a same-ID record could confuse a later one. */
export function forgetLinkedFolder(deps: AppDeps, projectId: string): void {
  try {
    rmSync(recordPath(deps.config.dataDir, projectId), { force: true });
  } catch {
    // A leftover record for a project that no longer exists is inert; the delete stands.
  }
}
