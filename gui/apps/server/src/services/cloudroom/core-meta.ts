// Zendo cross-Mac sync, the writing half: what a server-backed thread's
// metadata looks like on this Mac, and the durable outbox of edits the Core
// hasn't taken yet. The reconciling pass that pushes and pulls lives in
// core-sync.ts. A local thread has no Core binding, so nothing here ever
// sees one — that check is the whole local/server boundary, and every entry
// point makes it.
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  coreProjectMap,
  coreThreadPending,
  coreThreadSync,
  getThread,
  projects,
  threadSections,
  type DbQueryConnection,
} from "@cloudroom/db";
import { PERSONAL_PROJECT_ID, stripGitUrlCredentials } from "@cloudroom/domain";
import type { ThreadMeta, ThreadMetaField } from "./client.js";
import { sandboxThread } from "./sandboxes.js";
import { binding, type Binding } from "./store.js";

export type MetaValue = Record<string, unknown>;
export type { ThreadMeta, ThreadMetaField };

/** The placeholder adoption used before titles synced. It isn't a title this Mac can offer anyone. */
export const PLACEHOLDER_FALLBACK = "Core session";

/** A thread bound straight to a self-hosted Core. Sandbox threads sync through the website, local ones nowhere. */
export function directBinding(db: DbQueryConnection, threadId: string): Binding | null {
  const saved = binding(db, threadId);
  return saved && !sandboxThread(saved.coreUrl) ? saved : null;
}

export function syncRow(db: DbQueryConnection, threadId: string) {
  return db.select().from(coreThreadSync).where(eq(coreThreadSync.threadId, threadId)).get() ?? null;
}

/** The metadata the Core last told this Mac about a thread, which a local edit diffs against. */
export function seenMeta(db: DbQueryConnection, threadId: string): ThreadMeta {
  try {
    return JSON.parse(syncRow(db, threadId)?.seenJson ?? "{}") as ThreadMeta;
  } catch {
    return {};
  }
}

/** A local thread's ID as the Core knows it. Rows adopted before sync keep their local ID, so this translates. */
export function canonicalId(db: DbQueryConnection, threadId: string): string {
  return syncRow(db, threadId)?.coreThreadId ?? threadId;
}

export function pendingRows(db: DbQueryConnection, threadId?: string) {
  const query = db.select().from(coreThreadPending);
  return (threadId ? query.where(eq(coreThreadPending.threadId, threadId)) : query).all();
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The Core's own limits (core/src/api/mod.rs `thread_meta`), applied before an edit ever reaches the
 *  outbox. A patch the Core refuses isn't a retry problem, it's a poisoned row: the GUI schema puts no cap
 *  on a title, so one pasted essay of a rename would otherwise sit waiting forever and take the session's
 *  other fields down with it on every push. Display text is trimmed to fit rather than dropped — a rename
 *  cut to 2,000 characters is still the rename the user meant — while identifiers are never cut, because a
 *  shortened ID names something else. A value that can't be made to fit that way isn't recorded at all, and
 *  the pull stays in charge of the field. */
const CORE_VALUE_BYTES = 8192;
const CORE_TITLE_CHARS = 2000;
const TRIMMABLE = ["title_fallback", "name", "title"] as const;
const encoder = new TextEncoder();
// Control characters don't belong in a sidebar, and the Core refuses them in a title. Tab is the one it allows.
const printable = (text: string) => [...text].filter((c) => c === "\t" || !/\p{Cc}/u.test(c)).join("");

export function coreValue(field: ThreadMetaField, input: MetaValue): MetaValue | null {
  const value: MetaValue = { ...input };
  if (field === "gone" && value.reason !== "deleted" && value.reason !== "local") return null;
  for (const key of TRIMMABLE) {
    if (typeof value[key] === "string") value[key] = printable(value[key]);
  }
  if (typeof value.title === "string") {
    // Code points, as the Core counts them, so an emoji isn't charged twice and never cut in half.
    value.title = [...value.title].slice(0, CORE_TITLE_CHARS).join("") || null;
  }
  const bytes = () => encoder.encode(JSON.stringify(value)).length;
  while (bytes() > CORE_VALUE_BYTES) {
    // A repository remote this long isn't one the other Mac could match on anyway; the project ID still travels.
    if (typeof value.git_remote_url === "string" && value.git_remote_url.length > 512) {
      value.git_remote_url = null;
      continue;
    }
    const longest = TRIMMABLE.filter((key) => typeof value[key] === "string" && (value[key] as string).length > 0)
      .sort((a, b) => (value[b] as string).length - (value[a] as string).length)[0];
    if (!longest) return null;
    const chars = [...(value[longest] as string)];
    value[longest] = chars.slice(0, Math.floor(chars.length / 2)).join("") || null;
  }
  return value;
}

/** One field's edit, saved until the Core takes it. A newer edit to the same field replaces the waiting one:
 *  only the latest value is worth sending, and its time is what last-writer-wins compares. */
export function recordPending(
  db: DbQueryConnection,
  threadId: string,
  field: ThreadMetaField,
  input: MetaValue,
  changedAt = Date.now(),
  sessionId?: string | null,
): void {
  const value = coreValue(field, input);
  if (!value) {
    console.warn(`Zendo sync: a ${field} edit for thread ${threadId} can't fit the Core's limits, so it wasn't queued; the Core's copy stands.`);
    return;
  }
  const session = sessionId !== undefined ? sessionId : binding(db, threadId)?.sessionId ?? null;
  const row = {
    threadId,
    field,
    sessionId: session,
    requestId: `meta_${randomUUID().replaceAll("-", "")}`,
    valueJson: JSON.stringify(value),
    // The Core reads this as an unsigned time and refuses anything else outright.
    changedAt: Number.isFinite(changedAt) ? Math.max(0, Math.floor(changedAt)) : Date.now(),
  };
  db.insert(coreThreadPending).values(row)
    .onConflictDoUpdate({ target: [coreThreadPending.threadId, coreThreadPending.field], set: row })
    .run();
}

/** The metadata a push answer carried back, saved as what the Core last said. The reconcile in the same pass
 *  usually overwrites it from a fresh list, but when that list fails this keeps the baseline a local edit
 *  diffs against from going stale — a stale baseline re-queues edits the Core already decided. A thread with
 *  no sync row yet gets one from the reconcile, which is the pass that knows its canonical ID. */
export function noteSeen(db: DbQueryConnection, threadId: string, meta: ThreadMeta): void {
  const row = syncRow(db, threadId);
  const seenJson = JSON.stringify(meta);
  if (!row || row.seenJson === seenJson) return;
  db.update(coreThreadSync).set({ seenJson, updatedAt: Date.now() }).where(eq(coreThreadSync.threadId, threadId)).run();
}

export function dropPending(db: DbQueryConnection, threadId: string, field: string): void {
  db.delete(coreThreadPending)
    .where(and(eq(coreThreadPending.threadId, threadId), eq(coreThreadPending.field, field)))
    .run();
}

/** The project descriptor this Mac can prove elsewhere: a personal project, a GitHub repo, or a remote. The
 *  name rides along for a project the other Mac has to create, never as the match itself. Credentials in
 *  a remote never leave this Mac. */
function projectValue(db: DbQueryConnection, projectId: string): MetaValue | undefined {
  const project = db.select().from(projects).where(eq(projects.id, projectId)).get();
  if (!project) return undefined;
  const mapped = db.select().from(coreProjectMap).where(eq(coreProjectMap.projectId, projectId)).get();
  return {
    project_id: project.id === PERSONAL_PROJECT_ID ? PERSONAL_PROJECT_ID : mapped?.coreProjectId ?? project.id,
    name: project.name,
    git_remote_url: project.gitRemoteUrl ? stripGitUrlCredentials(project.gitRemoteUrl) : null,
    github_repo_id: project.githubRepoId,
    // Where the real files live, when they're in a grant. The other
    // Mac stores it on adoption, so a new thread there starts with
    // the same boundary instead of an empty-looking project.
    grant_folder: project.grantFolder,
    personal: project.id === PERSONAL_PROJECT_ID,
  };
}

/** Every metadata field this Mac holds for a server thread. A field left out is one this Mac can't speak for:
 *  a cloud child of a local parent doesn't upload the parent, so its parent stays a local fact. */
export function localMeta(db: DbQueryConnection, thread: NonNullable<ReturnType<typeof getThread>>, saved: Binding): Partial<Record<ThreadMetaField, MetaValue>> {
  const parent = thread.parentThreadId ? directBinding(db, thread.parentThreadId) : null;
  const source = thread.sourceThreadId && directBinding(db, thread.sourceThreadId) ? canonicalId(db, thread.sourceThreadId) : null;
  const section = thread.sectionId
    ? db.select({ name: threadSections.name }).from(threadSections).where(eq(threadSections.id, thread.sectionId)).get()
    : null;
  const project = projectValue(db, thread.projectId);
  return {
    title: {
      title: thread.title,
      title_fallback: thread.titleFallback === PLACEHOLDER_FALLBACK ? null : thread.titleFallback,
    },
    pin: { pinned_at: thread.pinnedAt, pin_sort_key: thread.pinSortKey },
    archived: { archived_at: thread.archivedAt },
    section: { name: section?.name ?? null },
    visibility: { visibility: thread.visibility },
    identity: {
      thread_id: canonicalId(db, thread.id),
      source_thread_id: source,
      origin_kind: thread.originKind,
      origin_plugin_id: thread.originPluginId,
    },
    reasoning: { reasoning: thread.reasoningLevelOverride ?? saved.reasoning },
    // A thread from before the toggles has neither mode set, and this Mac can't speak for it: sending
    // "both off" would claim the field at today's time against a Mac where Paul already flipped one.
    ...(thread.shortMode === null && thread.leanMode === null ? {} : { modes: { short: thread.shortMode, lean: thread.leanMode } }),
    ...(project ? { project } : {}),
    // No parent at all is a fact worth syncing (a reparent to the top). A local parent isn't ours to send.
    ...(thread.parentThreadId === null
      ? { parent: { parent_thread_id: null, parent_session_id: null } }
      : parent
        ? { parent: { parent_thread_id: canonicalId(db, thread.parentThreadId), parent_session_id: parent.sessionId } }
        : {}),
  };
}

/** Records the named fields if they differ from what the Core last said. `title-changed` also fires for a
 *  section, provider, visibility or project move, and even for a title that didn't change, so the diff is what
 *  keeps a rename from pushing this Mac's stale copy of everything else. An edit that lands back on the Core's
 *  value drops its waiting row instead of sending a change that isn't one.
 *
 *  Before the first sync there's no baseline, and an adopted row's local copy may be the stale one. Only the
 *  field the user plainly just touched goes up then — the caller names those in `always`. */
export function captureLocalMeta(
  db: DbQueryConnection,
  threadId: string,
  fields: readonly ThreadMetaField[],
  always: readonly ThreadMetaField[] = fields,
): void {
  const saved = directBinding(db, threadId);
  const thread = saved && getThread(db, threadId);
  if (!saved || !thread || thread.deletedAt) return;
  const row = syncRow(db, threadId);
  const seen = seenMeta(db, threadId);
  const local = localMeta(db, thread, saved);
  for (const field of fields) {
    const value = local[field];
    if (!value) continue;
    if (!row && !always.includes(field)) continue;
    // A blank title before the first sync is an adopted row that never learned its name, not a rename to nothing.
    if (!row && field === "title" && !value.title && !value.title_fallback) continue;
    // A field the Core has never held, holding its empty value here, isn't an edit. Parent is the
    // exception: no parent is a real answer for a child the Core spawned under one.
    if (!seen[field] && ((field === "section" && !value.name) || (field === "pin" && !value.pinned_at)
      || (field === "archived" && !value.archived_at) || (field === "visibility" && value.visibility === "visible")
      || (field === "project" && value.personal))) continue;
    if (same(value, seen[field]?.value)) {
      dropPending(db, threadId, field);
      continue;
    }
    recordPending(db, threadId, field, value, Date.now(), saved.sessionId);
  }
}

/** A server thread this Mac just created: its identity and placement go up with the first sync that finds a
 *  session, however long the start itself waits. */
export function captureNewThread(db: DbQueryConnection, threadId: string): void {
  const saved = directBinding(db, threadId);
  const thread = saved && getThread(db, threadId);
  if (!saved || !thread) return;
  const local = localMeta(db, thread, saved);
  for (const field of ["identity", "parent", "project", "section", "visibility", "pin", "modes"] as const) {
    const value = local[field];
    if (!value) continue;
    if (field === "pin" && !value.pinned_at) continue;
    if (field === "section" && !value.name) continue;
    recordPending(db, threadId, field, value, Date.now(), saved.sessionId);
  }
  if (local.title?.title || local.title?.title_fallback) {
    recordPending(db, threadId, "title", local.title, Date.now(), saved.sessionId);
  }
}

/** A project move, recorded where it happens and unconditionally.
 *
 *  The smoke suite found what the diff-based capture couldn't say: a
 *  chat created and given a folder inside one sync interval has no
 *  sync row yet, so `captureLocalMeta` skipped its project as a field
 *  nobody plainly touched, the creation's waiting "personal" went up
 *  instead, and the next pass moved the thread back to Personal with
 *  its linked folder suddenly "none". A move is the plainest touch
 *  there is, so it records the new project outright — personal
 *  included, because moving back there before the first sync has the
 *  same shape in reverse. */
export function captureProjectMove(db: DbQueryConnection, threadId: string): void {
  const saved = directBinding(db, threadId);
  const thread = saved && getThread(db, threadId);
  if (!saved || !thread || thread.deletedAt) return;
  const project = localMeta(db, thread, saved).project;
  if (project) recordPending(db, threadId, "project", project, Date.now(), saved.sessionId);
}

/** Archive, restore and delete, recorded where they happen. `gone` carries its session ID because a delete
 *  and a Teleport to Local both leave the binding useless or gone, and the tombstone still has to land. */
export function captureArchived(db: DbQueryConnection, threadId: string, archivedAt: number | null): void {
  const saved = directBinding(db, threadId);
  if (!saved) return;
  recordPending(db, threadId, "archived", { archived_at: archivedAt }, Date.now(), saved.sessionId);
}

export function captureGone(db: DbQueryConnection, threadId: string, reason: "deleted" | "local", sessionId?: string | null): void {
  const saved = directBinding(db, threadId);
  const session = sessionId ?? saved?.sessionId ?? null;
  if (!session) return;
  recordPending(db, threadId, "gone", { reason }, Date.now(), session);
  // Nothing else about a gone thread is worth sending, and the Core would refuse it anyway.
  for (const row of pendingRows(db, threadId)) {
    if (row.field !== "gone") dropPending(db, threadId, row.field);
  }
}

/** Whether this Mac has a project it can prove is the Core's. Re-exported shape for core-sync's matcher. */
export function allProjects(db: DbQueryConnection) {
  return db.select().from(projects).all();
}
