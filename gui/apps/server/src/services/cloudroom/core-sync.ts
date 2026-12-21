// Zendo cross-Mac sync: the Core owns the shared view of every server-backed
// thread, and this pass makes the GUI a client of that view. It replaces
// tweak #28's adoption-only pass on a Core that carries `thread_sync`; an
// older Core keeps the old behaviour exactly, so nothing here runs until the
// server has the new build.
//
// Each pass, in order:
//   1. Backfill once per thread — a field the Core has never held takes this
//      Mac's value, which is how the MacBook's existing titles reach the
//      Studio's already-adopted rows without re-adopting anything.
//   2. Push the durable outbox. A patch the Core refuses as older is dropped
//      and the Core's value stands; a network failure leaves the row waiting.
//   3. Pull the session list again and reconcile, skipping any field that
//      still has a waiting edit, so a pull can never revert a fresh rename.
//
// Local threads never enter any of this. They have no Core binding, so they
// get no outbox row, and a session whose canonical ID names a local row here
// (a Teleport to Local from before tombstones existed) is left alone.
import { and, eq, isNull } from "drizzle-orm";
import {
  cloudroomCommands,
  cloudroomThreads,
  coreProjectMap,
  coreThreadPending,
  coreThreadSync,
  createServerOnlyProject,
  deletedProjectAt,
  createThread,
  createThreadSection,
  deletedThreadAt,
  getPersonalProject,
  getProject,
  grantFolderOk,
  setProjectGrantFolder,
  getThread,
  listThreadDeleteFamilyRows,
  markThreadDeleted,
  pinThread,
  projects,
  threads,
  updateThread,
  type DbNotifier,
} from "@cloudroom/db";
import { PERSONAL_PROJECT_ID, reasoningLevelSchema, stripGitUrlCredentials, type ThreadChangeKind } from "@cloudroom/domain";
import { isLegacyAppGate } from "./legacy-app-gates.js";
import { CloudroomError, type CloudroomClient, type SessionSummary, type ThreadMetaPatch } from "./client.js";
import { ELSEWHERE } from "./cloud-threads.js";
import {
  captureGone,
  directBinding,
  dropPending,
  localMeta,
  noteSeen,
  pendingRows,
  PLACEHOLDER_FALLBACK,
  recordPending,
  syncRow,
  type MetaValue,
  type ThreadMetaField,
} from "./core-meta.js";
import { CorePurgeSync, readCoreSessionList, type CoreSessionList } from "./core-purge-sync.js";
import { normalizeCloudProvider } from "./events.js";
import { emitPluginThreadCreated } from "../plugins/plugin-thread-events.js";
import { cloudRepository } from "./project-copy.js";
import type { CloudRuntime } from "./runtime.js";
import { sandboxThread } from "./sandboxes.js";
import { binding, coreCatchUp, saveBinding, sessionThreads, statusOf } from "./store.js";

const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
/**
 * The outbox rows this Core can be offered. A Core from before Short / Lean refuses the `modes` field by
 * name, and the Core validates a batch whole — so sending one anyway wouldn't just lose the modes, it would
 * take the thread's other edits down with it and then sit there being dropped as a permanent refusal. The
 * rows wait instead, exactly as saved, and go up on the first pass after the Core is updated. Nothing is
 * lost in the meantime: this Mac already has the modes, and its messages already carry them.
 */
export function pendingForCore<T extends { field: string }>(rows: readonly T[], knowsModes: boolean): T[] {
  return rows.filter((row) => knowsModes || row.field !== "modes");
}

/** One mode as the Core holds it. Anything that isn't a boolean is no answer, not an off. */
export function metaMode(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** A session with nothing in it: no title, no prompt, no work, no parent. The Core mints these on its own
 *  (tweak #38), and adopting one puts a blank row in the sidebar that resurrects after every delete. */
function blankShell(session: SessionSummary): boolean {
  return !session.title && !session.meta?.title && !session.meta?.identity
    && !session.last_app_prompt && !session.current_request && !session.queued && !session.parent_session;
}

function sessionModel(session: SessionSummary): string | null {
  if (!session.model) return null;
  // Core keeps Pi's provider apart from its model; the app saves them as `provider/model`.
  return session.harness === "pi" && session.provider && !session.model.includes("/")
    ? `${session.provider}/${session.model}`
    : session.model;
}

/** What the sidebar shows for a session this Mac isn't streaming. An idle thread whose last prompt failed is
 *  an error, not idle, and queued work on an idle session is still work waiting. */
function derivedStatus(session: SessionSummary): (typeof threads.$inferSelect)["status"] | null {
  const status = statusOf(session.state);
  if (!status) return null;
  if (status === "idle") {
    if (["failed", "unknown", "unknown_after_restart"].includes(session.last_prompt_state ?? "")) return "error";
    if (session.queued > 0 && !session.queue_paused) return "pending";
  }
  return status;
}

export class CoreThreadSync {
  constructor(private readonly rt: CloudRuntime) {}

  private get db() { return this.rt.host.db; }

  async run(notifier: DbNotifier, client: CloudroomClient, url: string, first: CoreSessionList): Promise<number> {
    // Real delete first: tombstones and a compacted journal's new numbering land before anything
    // backfills, pushes or pulls, so a dead thread never gets offered back and no stale cursor streams.
    // An older Core sends none of the fields and this is a no-op.
    const purge = new CorePurgeSync(this.rt);
    let removed = this.rt.quietly(null, () => purge.apply(notifier, url, first));
    this.backfill(first.sessions, first.threadModes === true);
    const pushed = await this.push(client, first.sessions, first.threadModes === true);
    let list = first;
    if (pushed) {
      list = readCoreSessionList(await client.listSessions() as never);
      removed += this.rt.quietly(null, () => purge.apply(notifier, url, list));
    }
    const changed = this.rt.quietly(null, () => this.reconcile(notifier, url, list.sessions));
    purge.remember(url, list);
    return changed + removed;
  }

  // ---- Backfill ------------------------------------------------------------

  /** Fields the Core has never held take this Mac's value. Where the Core already holds one and this Mac
   *  disagrees, the Core wins — it's the copy another client may already have seen. The exceptions are
   *  the ones the old build couldn't send at all: a real name where the Core holds only a fallback or an
   *  agent's spawn name, an archive that never left this Mac (sent only when it's newer than the Core's
   *  last archive word), and a delete. */
  private backfill(sessions: SessionSummary[], knowsModes: boolean): void {
    const bound = sessionThreads(this.db, sessions.map((s) => s.session_id));
    for (const session of sessions) {
      const threadId = bound.get(session.session_id);
      if (!threadId) continue;
      const saved = directBinding(this.db, threadId);
      const thread = saved && getThread(this.db, threadId);
      if (!saved || !thread) continue;
      const meta = session.meta ?? {};
      if (meta.gone) continue;
      if (thread.deletedAt) {
        captureGone(this.db, threadId, "deleted", session.session_id);
        continue;
      }
      const waiting = new Set(pendingRows(this.db, threadId).map((row) => row.field));
      const local = localMeta(this.db, thread, saved);
      const offer = (field: ThreadMetaField, value: MetaValue | undefined, at = Date.now()) => {
        if (value && !meta[field] && !waiting.has(field)) recordPending(this.db, threadId, field, value, at, session.session_id);
      };
      // A fallback isn't a title, on either side. A Core entry holding only the first prompt's words —
      // or only an agent's spawn name, which the Core floors at 0 — is still open to a Mac holding a real
      // name, so the Studio syncing first can't claim the field against the MacBook's rename. A Mac whose
      // name is the very one the Core already shows offers nothing: it adopted that name, and claiming it
      // at today's time would lock out the Mac that renamed the thread under the old build.
      const held = meta.title;
      if (!held) {
        if (local.title?.title || local.title?.title_fallback) offer("title", local.title);
      } else if (local.title?.title && !waiting.has("title")
        && (!str(held.value.title) || (held.changed_at === 0 && local.title.title !== held.value.title))) {
        recordPending(this.db, threadId, "title", local.title, Date.now(), session.session_id);
      }
      if (local.pin?.pinned_at) offer("pin", local.pin);
      if (local.section?.name) offer("section", local.section);
      if (local.visibility?.visibility === "hidden") offer("visibility", local.visibility);
      if (local.parent?.parent_thread_id) offer("parent", local.parent);
      if (local.project && !local.project.personal) offer("project", local.project);
      // Modes are: a thread this Mac created, or one Paul flipped here before the Core learned the
      // field, is the only copy of that setting. A thread from before the toggles offers nothing.
      if (knowsModes) offer("modes", local.modes);
      // Reasoning isn't backfilled: the session's own level comes from its prompts, and a local override
      // may just be what an earlier pass read from the Core. Picks made from now on sync as edits.
      if (local.identity) offer("identity", { ...local.identity, thread_id: session.thread_id ?? local.identity.thread_id });
      // An archive made here under the old build never reached the Core. It goes up now, timed when the user
      // made it, so a restore on the other Mac since then still wins.
      if (thread.archivedAt && !waiting.has("archived") && thread.archivedAt > (meta.archived?.changed_at ?? 0)
        && num(meta.archived?.value.archived_at) === null) {
        recordPending(this.db, threadId, "archived", { archived_at: thread.archivedAt }, thread.archivedAt, session.session_id);
      }
    }
  }

  // ---- Push ----------------------------------------------------------------

  /** How long an edit waits for a session the Core no longer lists before this Mac gives up on it. The list
   *  isn't capped on a sync Core and a session only enters it by existing, so a missing one is a session
   *  that was erased or a Core that was replaced — but a week costs nothing and covers a Core restored from
   *  a slightly older copy of itself. A row with no session at all is a thread whose start hasn't landed
   *  yet, and it waits however long that takes. */
  private static readonly ORPHAN_MS = 7 * 24 * 60 * 60 * 1000;

  private async push(client: CloudroomClient, sessions: SessionSummary[], knowsModes: boolean): Promise<boolean> {
    const known = new Set(sessions.map((s) => s.session_id));
    const bySession = new Map<string, { threadId: string; patch: ThreadMetaPatch }[]>();
    for (const row of pendingForCore(pendingRows(this.db), knowsModes)) {
      // The binding's session wins over the one captured with the edit: a switch may have moved the thread
      // since, and the edit belongs to the thread. A `gone` has no binding left to ask, which is the point
      // of carrying its session.
      const session = binding(this.db, row.threadId)?.sessionId ?? row.sessionId;
      if (!session) continue;
      if (!known.has(session)) {
        if (Date.now() - row.changedAt > CoreThreadSync.ORPHAN_MS) {
          dropPending(this.db, row.threadId, row.field);
          this.rt.host.logger?.warn({ session, threadId: row.threadId, field: row.field }, "Zendo sync: the Core hasn't listed this session in a week, so its waiting edit was dropped");
        }
        continue;
      }
      let value: MetaValue;
      try { value = JSON.parse(row.valueJson) as MetaValue; } catch { dropPending(this.db, row.threadId, row.field); continue; }
      const list = bySession.get(session) ?? [];
      list.push({ threadId: row.threadId, patch: { field: row.field as ThreadMetaField, value, changed_at: row.changedAt, request_id: row.requestId } });
      bySession.set(session, list);
    }
    for (const [session, edits] of bySession) await this.send(client, session, edits);
    return bySession.size > 0;
  }

  /** One session's edits. The Core validates a batch whole, so a refusal says nothing about which patch it
   *  objected to — and treating that as "try again later" is how one bad row jams a thread's outbox forever,
   *  blocking the pull for every field it holds waiting. A permanent refusal therefore splits the batch until
   *  the offending patch is alone, drops that row, and lets the pull decide the field; the rest land in the
   *  same pass. Anything that might pass later — the Core unreachable, a 5xx, a token the user is about to
   *  fix, a timeout or a rate limit — keeps every row exactly as it was. */
  private async send(client: CloudroomClient, session: string, edits: { threadId: string; patch: ThreadMetaPatch }[]): Promise<void> {
    try {
      const answer = await client.threadMeta(session, edits.map((edit) => edit.patch));
      // Taken or refused as older, the Core has decided the field. Only drop the exact rows sent: an edit
      // made while the request was in flight has a new request ID and stays waiting.
      for (const edit of edits) {
        this.settle(edit);
        noteSeen(this.db, edit.threadId, answer.meta);
      }
    } catch (error) {
      const status = error instanceof CloudroomError ? error.status : null;
      const permanent = status !== null && status >= 400 && status < 500 && ![401, 403, 408, 429].includes(status);
      if (!permanent) {
        this.rt.host.logger?.warn({ session, error: error instanceof Error ? error.message : String(error) }, "Zendo sync: thread edits couldn't reach the Core yet; they stay saved here");
        return;
      }
      if (edits.length > 1) {
        for (const edit of edits) await this.send(client, session, [edit]);
        return;
      }
      const edit = edits[0]!;
      this.settle(edit);
      this.rt.host.logger?.warn(
        { session, threadId: edit.threadId, field: edit.patch.field, status, error: error instanceof Error ? error.message : String(error) },
        "Zendo sync: the Core refused this edit for good, so it was dropped and the Core's copy stands",
      );
    }
  }

  private settle(edit: { threadId: string; patch: ThreadMetaPatch }): void {
    const current = pendingRows(this.db, edit.threadId).find((row) => row.field === edit.patch.field);
    if (current?.requestId === edit.patch.request_id) dropPending(this.db, edit.threadId, edit.patch.field);
  }

  // ---- Reconcile -----------------------------------------------------------

  private reconcile(notifier: DbNotifier, url: string, sessions: SessionSummary[]): number {
    const personal = getPersonalProject(this.db);
    if (!personal) return 0;
    const byId = new Map(sessions.map((s) => [s.session_id, s]));
    // A session another one continued from is the same thread's past, never a thread of its own.
    const superseded = new Set(sessions.flatMap((s) => (s.continued_from ? [s.continued_from] : [])));
    const live = sessions.filter((s) => !superseded.has(s.session_id));
    const chainOf = (session: SessionSummary): string[] => {
      const chain: string[] = [];
      for (let at: SessionSummary | undefined = session; at && !chain.includes(at.session_id); at = at.continued_from ? byId.get(at.continued_from) : undefined) {
        chain.push(at.session_id);
      }
      return chain;
    };
    let changed = 0;
    const rowOf = new Map<string, string>(); // session ID (live or superseded) -> local thread ID
    const placed: { session: SessionSummary; threadId: string }[] = [];

    // First phase: every live session gets its row, so the second phase can always name a parent.
    for (const session of live) {
      try {
        const found = this.place(notifier, url, session, chainOf(session), personal.id);
        if (!found) continue;
        changed += found.changed;
        for (const id of chainOf(session)) rowOf.set(id, found.threadId);
        placed.push({ session, threadId: found.threadId });
      } catch (error) {
        this.rt.host.logger?.warn({ session: session.session_id, error: error instanceof Error ? error.message : String(error) }, "Zendo sync: a Core session couldn't be placed; the next pass tries again");
      }
    }
    for (const { session, threadId } of placed) {
      try {
        if (this.apply(notifier, url, session, threadId, rowOf)) changed += 1;
      } catch (error) {
        this.rt.host.logger?.warn({ session: session.session_id, error: error instanceof Error ? error.message : String(error) }, "Zendo sync: a thread couldn't be updated; the next pass tries again");
      }
    }
    if (changed) this.rt.host.logger?.info({ changed }, `Zendo sync: reconciled ${changed} thread change(s) with the Core`);
    return changed;
  }

  /** The local row for a live session: the row bound to it or to a session it continues, else the row this
   *  Mac mapped to its canonical ID, else a row with that ID, else a fresh adoption under the canonical ID.
   *  A duplicate left by the old pass — the switched session adopted beside the original — merges into the
   *  original, which holds the history. */
  private place(notifier: DbNotifier, url: string, session: SessionSummary, chain: string[], personalId: string): { threadId: string; changed: number } | null {
    const canonical = session.thread_id ?? session.session_id;
    const bound = sessionThreads(this.db, chain);
    // Oldest bound row first: it holds the conversation the user has been reading.
    const chainRows = [...chain].reverse().flatMap((id) => (bound.get(id) ? [bound.get(id)!] : []));
    const mapped = this.db.select().from(coreThreadSync).where(eq(coreThreadSync.coreThreadId, canonical)).get()?.threadId;
    const sameId = getThread(this.db, canonical);
    // A local row with this ID is a thread that moved to this Mac. The server copy never comes back over it.
    if (!chainRows.length && !mapped && sameId && sameId.executionTarget === "local") return null;
    let threadId = chainRows[0] ?? (mapped && getThread(this.db, mapped) ? mapped : undefined)
      ?? (sameId && sameId.executionTarget === "cloud" ? canonical : undefined);
    let changed = 0;

    if (session.meta?.gone && !threadId) return null;
    if (!threadId) {
      // Deleted here, and the Core hasn't heard yet. A purge leaves no row
      // for the soft-delete check in apply() to refuse, so a tombstone push
      // that failed transiently — or a delete that landed mid-pass, after
      // the list was fetched — used to bring the thread straight back as a
      // fresh adoption seconds after Paul deleted it. The ledger knows
      // every ID it went by, and it covers exactly the window until the
      // tombstone lands. The push itself is unchanged.
      if (deletedThreadAt(this.db, canonical) !== null || deletedThreadAt(this.db, session.session_id) !== null) return null;
      if (blankShell(session) || session.state === "closed") return null;
      const provider = normalizeCloudProvider(session.harness, session.model);
      const model = sessionModel(session);
      if (!provider || !model) return null;
      const at = session.created_at_ms ?? session.last_activity_ms ?? Date.now();
      const project = this.resolveProject(notifier, session.meta?.project?.value, session.workspace?.id) ?? personalId;
      const created = this.db.transaction((tx) => {
        if (tx.select().from(cloudroomThreads).where(eq(cloudroomThreads.sessionId, session.session_id)).get()) return null;
        const id = getThread(tx, canonical) ? undefined : canonical;
        const thread = createThread(tx, notifier, {
          ...(id ? { id } : {}),
          executionTarget: "cloud", projectId: project, providerId: provider, shortMode: null, leanMode: null,
          title: str(session.meta?.title?.value.title) ?? session.title ?? null,
          titleFallback: str(session.meta?.title?.value.title_fallback) ?? PLACEHOLDER_FALLBACK,
          status: derivedStatus(session) ?? "idle",
          createdAt: at, latestAttentionAt: session.attention_at_ms ?? session.last_activity_ms ?? at,
        });
        tx.insert(cloudroomThreads).values({
          threadId: thread.id, coreUrl: url, sessionId: session.session_id,
          startRequestId: session.session_id.replace(/^cr_/, ""), model,
          reasoning: str(session.meta?.reasoning?.value.reasoning) ?? session.reasoning ?? "medium",
          queuePaused: session.queue_paused ?? false,
        }).run();
        return thread;
      });
      if (!created) return null;
      threadId = created.id;
      this.rt.threadStates.set(threadId, { session: session.session_id, actFrom: null, home: ELSEWHERE, from: null, adopted: true });
      emitPluginThreadCreated(created);
      changed += 1;
    }

    // Duplicates from before sync: repoint their children at the keeper, drop their binding, and delete the
    // row the way a click would. Their history is a subset of what the keeper streams from the Core.
    for (const duplicate of new Set(chainRows.filter((id) => id !== threadId))) {
      this.db.transaction((tx) => {
        tx.update(threads).set({ parentThreadId: threadId }).where(eq(threads.parentThreadId, duplicate)).run();
        tx.update(threads).set({ sourceThreadId: threadId }).where(eq(threads.sourceThreadId, duplicate)).run();
        tx.delete(cloudroomThreads).where(eq(cloudroomThreads.threadId, duplicate)).run();
        tx.delete(coreThreadSync).where(eq(coreThreadSync.threadId, duplicate)).run();
      });
      this.rt.detach(duplicate);
      const row = getThread(this.db, duplicate);
      if (row && !row.deletedAt) markThreadDeleted(this.db, notifier, { threadId: duplicate });
      changed += 1;
    }

    // A switch or move made on the other Mac: this row follows the new session from its start, exactly as a
    // switch made here rebinds it. Earlier history stays in the row; the stream shows the new session's.
    const saved = binding(this.db, threadId);
    if (saved && saved.sessionId !== session.session_id && !session.meta?.gone) {
      this.rt.detach(threadId);
      saveBinding(this.db, threadId, { sessionId: session.session_id, cursor: 0, nativeId: null, turnId: null, error: null, coreUrl: sandboxThread(saved.coreUrl) ? saved.coreUrl : url });
      const known = this.rt.threadStates.get(threadId);
      this.rt.threadStates.set(threadId, { session: session.session_id, actFrom: null, home: known?.home ?? ELSEWHERE, from: known?.from ?? null, ...(known?.adopted ? { adopted: true } : {}) });
      changed += 1;
    } else if (!saved && !session.meta?.gone) {
      const model = sessionModel(session);
      if (!model) return null;
      this.db.insert(cloudroomThreads).values({
        threadId, coreUrl: url, sessionId: session.session_id,
        startRequestId: session.session_id.replace(/^cr_/, ""), model,
        reasoning: session.reasoning ?? "medium",
      }).onConflictDoNothing().run();
      changed += 1;
    }
    return { threadId, changed };
  }

  /** A Core project this Mac can prove is one of its own, or one it can create. A name
   *  alone never matches an existing row: two Macs' "Scripts" folders aren't the same
   *  project, and guessing would move threads into the wrong one. But an ID nobody here
   *  has is a different question, and build 70 answers it the other way. A folder that
   *  only lives on the server has no repository to match on, so the Core's project ID —
   *  checked against the workspace the session actually runs in, which is `bb_<id>` —
   *  is itself the proof, and this Mac creates the row under that same ID with no local
   *  source. Without it, a thread Paul gave a server folder on the MacBook would sit in
   *  Personal on the Studio forever. A deleted ID stays deleted: the ledger is checked
   *  before anything is created, so sync can't resurrect a project he removed. */
  private resolveProject(notifier: DbNotifier, value: MetaValue | undefined, workspaceId?: string): string | null {
    if (!value) return null;
    if (value.personal === true || value.project_id === PERSONAL_PROJECT_ID) return PERSONAL_PROJECT_ID;
    const coreId = str(value.project_id);
    if (!coreId) return null;
    // The workspace names the folder the thread really runs in. When it disagrees with
    // the metadata — a project matched by remote on the Mac that made it, say — the
    // folder wins for a row this Mac has to create, or the new row would point at a
    // server folder that doesn't hold the work.
    const folderId = workspaceId?.startsWith("bb_") ? workspaceId.slice(3) : null;
    if ([coreId, folderId].some((id) => id && deletedProjectAt(this.db, id) !== null)) return null;
    const mapped = this.db.select().from(coreProjectMap).where(eq(coreProjectMap.coreProjectId, coreId)).get();
    if (mapped && getProject(this.db, mapped.projectId) && !getProject(this.db, mapped.projectId)?.deletedAt) {
      const grantFolder = str(value.grant_folder);
      if (grantFolder && grantFolderOk(grantFolder)) setProjectGrantFolder(this.db, mapped.projectId, grantFolder);
      return mapped.projectId;
    }
    const all = this.db.select().from(projects).where(isNull(projects.deletedAt)).all();
    const remote = str(value.git_remote_url) ? stripGitUrlCredentials(str(value.git_remote_url)!) : null;
    const normalize = (value: string | null) => { const clean = value ? stripGitUrlCredentials(value) : null; return (cloudRepository(clean) ?? clean)?.toLowerCase().replace(/\.git$/, "").replace(/\/$/, "") ?? null; };
    const wanted = normalize(remote);
    const found = all.find((p) => p.id === coreId || (folderId !== null && p.id === folderId))
      ?? (num(value.github_repo_id) !== null ? all.find((p) => p.githubRepoId === value.github_repo_id) : undefined)
      ?? (wanted ? all.find((p) => normalize(p.gitRemoteUrl) === wanted) : undefined)
      ?? (str(value.name)
        ? createServerOnlyProject(this.db, notifier, {
            id: folderId ?? coreId,
            name: str(value.name)!,
            ...(remote ? { gitRemoteUrl: remote } : {}),
            ...(num(value.github_repo_id) !== null ? { githubRepoId: num(value.github_repo_id)! } : {}),
            ...(str(value.grant_folder) && grantFolderOk(str(value.grant_folder)!) ? { grantFolder: str(value.grant_folder)! } : {}),
          })
        : undefined);
    if (!found) return null;
    // A row this Mac already had may predate the grant, or have been
    // created before the descriptor carried it. Fill-only: a standing
    // grant Paul set here doesn't get repointed by a sync pass.
    const grantFolder = str(value.grant_folder);
    if (grantFolder && grantFolderOk(grantFolder)) setProjectGrantFolder(this.db, found.id, grantFolder);
    this.db.insert(coreProjectMap).values({ coreProjectId: coreId, projectId: found.id })
      .onConflictDoUpdate({ target: coreProjectMap.coreProjectId, set: { projectId: found.id } }).run();
    return found.id;
  }

  private localRowFor(canonical: string | null, sessionId: string | null, rowOf: Map<string, string>): string | null {
    if (sessionId && rowOf.get(sessionId)) return rowOf.get(sessionId)!;
    if (!canonical) return null;
    const mapped = this.db.select().from(coreThreadSync).where(eq(coreThreadSync.coreThreadId, canonical)).get();
    if (mapped && getThread(this.db, mapped.threadId)) return mapped.threadId;
    return getThread(this.db, canonical) ? canonical : null;
  }

  /** The Core's view onto one row, field by field, skipping whatever still has a waiting local edit. */
  private apply(notifier: DbNotifier, url: string, session: SessionSummary, threadId: string, rowOf: Map<string, string>): boolean {
    const thread = getThread(this.db, threadId);
    if (!thread) return false;
    const meta = session.meta ?? {};
    const waiting = new Set(pendingRows(this.db, threadId).map((row) => row.field));
    const canonical = session.thread_id ?? threadId;
    // This pass runs every 15 seconds over every server thread, and almost none of them moved. Writing the
    // row anyway would keep SQLite busy and make `updated_at` mean "a pass ran" instead of "something changed".
    const seenJson = JSON.stringify(meta);
    const held = syncRow(this.db, threadId);
    const metaMoved = held?.seenJson !== seenJson;
    if (!held || held.coreThreadId !== canonical || held.sessionId !== session.session_id || metaMoved) {
      this.db.insert(coreThreadSync).values({ threadId, coreThreadId: canonical, sessionId: session.session_id, seenJson, updatedAt: Date.now() })
        .onConflictDoUpdate({ target: coreThreadSync.threadId, set: { coreThreadId: canonical, sessionId: session.session_id, seenJson, updatedAt: Date.now() } })
        .run();
    }

    if (meta.gone) {
      // Deleted elsewhere, not yet compacted away. The whole family goes through the same local
      // machinery a click uses (children first), and queued edits for the dead IDs drop with it —
      // there's nothing left for them to edit, and the Core saying `gone` means it already has the
      // tombstone, so this Mac's own waiting copy goes too.
      const purge = new CorePurgeSync(this.rt);
      let went = false;
      for (const target of listThreadDeleteFamilyRows(this.db, threadId)) {
        if (target.deletedAt) continue;
        purge.removeLocal(notifier, target.id);
        went = true;
      }
      this.db.delete(coreThreadPending)
        .where(and(eq(coreThreadPending.sessionId, session.session_id)))
        .run();
      return went;
    }
    if (thread.deletedAt) return false; // deleted here, tombstone still waiting: the pull doesn't revive it

    const set: Partial<typeof threads.$inferInsert> = {};
    const changes = new Set<ThreadChangeKind>();
    const put = <K extends keyof typeof threads.$inferInsert>(key: K, value: (typeof threads.$inferInsert)[K], change?: ThreadChangeKind) => {
      if (thread[key as keyof typeof thread] !== value) {
        set[key] = value;
        if (change) changes.add(change);
      }
    };

    // Through updateThread, so title search follows the name the Core gave this Mac. A Core entry with no
    // name in it — another Mac knew the thread only by its first prompt — never takes a name away from this
    // one; the backfill sends this Mac's name up instead, and the fallback still travels either way.
    let titled = false;
    if (!waiting.has("title") && (meta.title || (session.title && !thread.title))) {
      const title = (meta.title ? str(meta.title.value.title) : session.title) ?? thread.title;
      const fallback = meta.title ? str(meta.title.value.title_fallback) : null;
      if (fallback && fallback !== thread.titleFallback) {
        this.db.update(threads).set({ titleFallback: fallback }).where(eq(threads.id, threadId)).run();
        titled = true;
      }
      if (title !== thread.title || titled) { updateThread(this.db, notifier, threadId, { title }); titled = true; }
    }
    // A legacy App gate's archive is the removed runner cleaning up after itself, not Paul
    // putting a thread away (build 66, legacy-app-gates.ts). Taking it at face value now would
    // make every placed gate vanish from under its Lead the first time this build syncs. The
    // Core's own records carry a `core_` request id where a Mac's edit carries `meta_`, which
    // is what tells that cleanup from Paul archiving the row himself — his archive still stands.
    const gate = isLegacyAppGate(session);
    const runnerCleanup = gate && (meta.archived?.request_id.startsWith("core_") ?? false);
    if (runnerCleanup) {
      if (!waiting.has("archived")) put("archivedAt", null, "archived-changed");
    } else if (!waiting.has("archived") && meta.archived) {
      put("archivedAt", num(meta.archived.value.archived_at), "archived-changed");
    } else if (!waiting.has("archived") && session.archived && !thread.archivedAt && !gate) {
      put("archivedAt", session.last_activity_ms ?? Date.now(), "archived-changed");
    }
    if (!waiting.has("pin") && meta.pin) {
      const pinnedAt = num(meta.pin.value.pinned_at);
      const key = str(meta.pin.value.pin_sort_key);
      if (pinnedAt && !key && !thread.pinnedAt) {
        // An agent's pin carries no sort key, so the app's own pin places it.
        if (pinThread(this.db, notifier, { threadId, pinnedAt })) titled = true;
      } else {
        put("pinnedAt", pinnedAt, "pin-state-changed");
        if (pinnedAt ? key : true) put("pinSortKey", pinnedAt ? key ?? thread.pinSortKey : null, "pin-state-changed");
      }
    }
    if (!waiting.has("visibility") && meta.visibility) {
      put("visibility", meta.visibility.value.visibility === "hidden" ? "hidden" : "visible", "title-changed");
    }
    if (!waiting.has("section") && meta.section) {
      const name = str(meta.section.value.name);
      put("sectionId", name ? createThreadSection(this.db, notifier, { name }).section.id : null, "title-changed");
    }
    if (!waiting.has("identity") && meta.identity) {
      const source = this.localRowFor(str(meta.identity.value.source_thread_id), null, rowOf);
      if (source && source !== threadId) put("sourceThreadId", source);
      if (meta.identity.value.origin_kind === "fork") put("originKind", "fork");
      const plugin = str(meta.identity.value.origin_plugin_id);
      if (plugin) put("originPluginId", plugin);
    }
    // Parent: the Core's word, unless the parent here is a local thread the Core was never told about.
    const localParent = thread.parentThreadId !== null && !directBinding(this.db, thread.parentThreadId) && !binding(this.db, thread.parentThreadId);
    let parentRow: string | null = thread.parentThreadId;
    if (!waiting.has("parent") && !localParent) {
      if (meta.parent) {
        const parent = this.localRowFor(str(meta.parent.value.parent_thread_id), str(meta.parent.value.parent_session_id), rowOf);
        if (meta.parent.value.parent_thread_id === null) { put("parentThreadId", null, "parent-changed"); parentRow = null; }
        else if (parent && parent !== threadId) { put("parentThreadId", parent, "parent-changed"); parentRow = parent; }
      } else if (session.parent_session) {
        const parent = rowOf.get(session.parent_session);
        if (parent && parent !== threadId) { put("parentThreadId", parent, "parent-changed"); parentRow = parent; }
      }
    }
    if (!waiting.has("project") && meta.project) {
      const project = this.resolveProject(notifier, meta.project.value, session.workspace?.id);
      if (project) put("projectId", project, "title-changed");
    }
    // A gate belongs to its Lead's project, whatever folder it sat in. The Checker runs in a
    // throwaway workspace with a random name, so its own placement proves nothing, and a project
    // value this Mac can't resolve would leave the row in the personal project while the Lead sits
    // in the real one — a child the tree can't draw under its parent. The Lead's row here is the
    // proof, and following it also means a Lead Paul moves takes its agents with it.
    if (gate && parentRow) {
      const lead = getThread(this.db, parentRow);
      if (lead && !lead.deletedAt) put("projectId", lead.projectId, "title-changed");
    }

    const sending = this.db.select({ id: cloudroomCommands.id }).from(cloudroomCommands)
      .where(and(eq(cloudroomCommands.threadId, threadId), eq(cloudroomCommands.state, "sending"))).get();
    const provider = normalizeCloudProvider(session.harness, session.model);
    // A model pick still on its way to the Core is this Mac's newer word than the session summary.
    if (provider && !sending) put("providerId", provider, "execution-options-changed");
    const status = derivedStatus(session);
    if (status && !sending) put("status", status, "status-changed");
    if (session.created_at_ms) put("createdAt", Math.min(thread.createdAt, session.created_at_ms));
    if (session.attention_at_ms) {
      put("latestAttentionAt", sending ? Math.max(thread.latestAttentionAt, session.attention_at_ms) : session.attention_at_ms, "order-changed");
    }
    if (session.last_activity_ms) put("lastActivityAt", session.last_activity_ms);

    if (!waiting.has("modes") && meta.modes) {
      put("shortMode", metaMode(meta.modes.value.short), "execution-options-changed");
      put("leanMode", metaMode(meta.modes.value.lean), "execution-options-changed");
    }

    const reasoning = str(meta.reasoning?.value.reasoning) ?? session.reasoning ?? null;
    if (!waiting.has("reasoning") && reasoning && reasoningLevelSchema.safeParse(reasoning).success) {
      put("reasoningLevelOverride", reasoning as never, "execution-options-changed");
    }

    let changed = titled;
    if (Object.keys(set).length) {
      if (Object.keys(set).length) this.db.update(threads).set({ ...set, updatedAt: Date.now() }).where(eq(threads.id, threadId)).run();
      changed = true;
      const kinds = [...changes];
      notifier.notifyThread(threadId, kinds.length ? kinds : ["title-changed"], { projectId: (set.projectId as string) ?? thread.projectId });
      if (set.projectId) notifier.notifyProject(thread.projectId, ["threads-changed"]);
    }
    const saved = binding(this.db, threadId);
    if (saved) {
      const model = sessionModel(session);
      const next = {
        ...(model && model !== saved.model && !sending ? { model } : {}),
        ...(!sandboxThread(saved.coreUrl) && saved.coreUrl !== url ? { coreUrl: url } : {}),
        ...(!waiting.has("reasoning") && reasoning && reasoning !== saved.reasoning ? { reasoning } : {}),
        ...(session.queue_paused !== undefined && session.queue_paused !== saved.queuePaused && !sending ? { queuePaused: session.queue_paused } : {}),
      };
      if (Object.keys(next).length) { saveBinding(this.db, threadId, next); changed = true; }
      // History keeps up without streaming everything forever: a thread behind the Core streams in the
      // background (delivery-pick caps the fan-out), and one that's caught up and isn't open here lets go.
      const archived = (set.archivedAt !== undefined ? set.archivedAt : thread.archivedAt) !== null;
      if (!archived && saved.cursor < session.last_sequence) coreCatchUp.add(threadId);
      else {
        coreCatchUp.delete(threadId);
        if (!archived && !this.rt.host.watching(threadId) && !this.rt.isHome(threadId) && status === "idle") this.rt.detach(threadId);
      }
    }
    return changed;
  }
}
