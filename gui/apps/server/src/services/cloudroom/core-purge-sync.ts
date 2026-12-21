// Zendo real delete, the sync half: what a Core that actually purges tells
// this Mac, and what this Mac does about it. The reconciling pass in
// core-sync.ts calls in here before it backfills, pushes or pulls, because a
// thread the Core says is dead must not get a vote in any of those.
//
// A purging Core adds three things to `GET /v1/sessions`, and an older Core
// sends none of them, so every path here treats absence as "nothing to do":
//
//   generation  changes whenever a compaction rewrote and renumbered the
//               journal, which is what makes saved stream cursors meaningless
//   tombstones  [{session_id, deleted_at_ms}] — IDs only, kept so a Mac that
//               was offline through a purge drops its copy instead of
//               offering the thread back as new
//   storage     {live, archived, tombstones, journal_bytes} for Settings
//
// Test and probe sessions never appear in the list at all. That's the Core's
// side of the bargain, and nothing here needs to filter for it.
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import {
  appSettingsValues,
  cloudroomCommands,
  cloudroomThreads,
  coreThreadPending,
  coreThreadSync,
  events,
  getThread,
  listThreadDeleteFamilyRows,
  markThreadDeleted,
  purgeThreadHistoryRows,
  updateThread,
  type DbNotifier,
  type DbQueryConnection,
} from "@cloudroom/db";
import { isLegacyAppGate, isPlacedLegacyAppGate } from "./legacy-app-gates.js";
import type { SessionSummary } from "./client.js";
import type { CloudRuntime } from "./runtime.js";
import { sandboxThread } from "./sandboxes.js";
import { coreCatchUp, saveBinding } from "./store.js";

export interface CoreTombstone {
  session_id: string;
  deleted_at_ms: number;
}

export interface CoreStorage {
  live: number;
  archived: number;
  tombstones: number;
  journal_bytes: number;
}

export interface CoreSessionList {
  sessions: SessionSummary[];
  generation?: string;
  tombstones?: CoreTombstone[];
  storage?: CoreStorage;
  /** The Core knows the `modes` metadata field (see core-sync's push gate). */
  threadModes?: boolean;
}

const count = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null;

/**
 * The new fields, read defensively off whatever the client handed back. A Core (or a client build)
 * that doesn't carry them yields a plain session list and the old behaviour, which is the whole
 * compatibility story: nothing here may turn a missing field into a delete.
 */
/**
 * Sessions the removed App feature started, and which of them this Mac may adopt
 * (legacy-app-gates.ts has the whole reason this still exists).
 *
 * A placed one is an ordinary child thread here: same collapse, same click, same
 * history, both Macs. An unplaced one still waits forever, because nothing will
 * ever place it now and adopting it could only show an anonymous top-level thread.
 */
export function withoutUnplacedAppThreadGates(sessions: SessionSummary[]): SessionSummary[] {
  return sessions.filter(
    (session) => !isLegacyAppGate(session) || isPlacedLegacyAppGate(session),
  );
}

/**
 * The old filter, for a Core that predates thread sync. That pass adopts into the personal project
 * with no metadata to place anything by, so a gate there could only ever be the anonymous row this
 * filter was written to prevent.
 */
export function withoutAppThreadGates(sessions: SessionSummary[]): SessionSummary[] {
  return sessions.filter((session) => !isLegacyAppGate(session));
}

export function readCoreSessionList(value: { sessions: SessionSummary[] } & Record<string, unknown>): CoreSessionList {
  const list: CoreSessionList = { sessions: withoutUnplacedAppThreadGates(value.sessions), ...(value.thread_modes === true ? { threadModes: true } : {}) };
  if (typeof value.generation === "string" && value.generation) list.generation = value.generation;
  if (Array.isArray(value.tombstones)) {
    list.tombstones = value.tombstones.flatMap((item) => {
      const row = item as Record<string, unknown> | null;
      return row && typeof row.session_id === "string" && row.session_id
        ? [{ session_id: row.session_id, deleted_at_ms: count(row.deleted_at_ms) ?? 0 }]
        : [];
    });
  }
  const storage = value.storage as Record<string, unknown> | null | undefined;
  if (storage && typeof storage === "object") {
    const live = count(storage.live);
    const archived = count(storage.archived);
    const tombstones = count(storage.tombstones);
    const journal = count(storage.journal_bytes);
    if (live !== null && archived !== null && tombstones !== null && journal !== null) {
      list.storage = { live, archived, tombstones, journal_bytes: journal };
    }
  }
  return list;
}

// What the last pass saw, kept in the app's own key-value table rather than a new one. The state is
// per Core address, because pointing the app at a different server must not read as a compaction.
const stateKey = (url: string) => `zendo.core-sync:${url}`;
const STORAGE_KEY = "zendo.core-storage";

interface SeenSession {
  last: number;
  activity: number | null;
}
interface SeenState {
  generation: string;
  sessions: Record<string, SeenSession>;
}

function readState(db: DbQueryConnection, url: string): SeenState | null {
  const row = db.select().from(appSettingsValues).where(eq(appSettingsValues.key, stateKey(url))).get();
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.value) as SeenState;
    return typeof parsed.generation === "string" && parsed.sessions && typeof parsed.sessions === "object"
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function writeValue(db: DbQueryConnection, key: string, value: unknown): void {
  const row = { key, value: JSON.stringify(value), updatedAt: Date.now() };
  db.insert(appSettingsValues).values(row)
    .onConflictDoUpdate({ target: appSettingsValues.key, set: row })
    .run();
}

/** The Core's storage counts as the last pass heard them, for Settings. Null until a purging Core
 *  has answered once, so Settings shows nothing rather than zeroes it can't back up. */
export function readCoreStorage(db: DbQueryConnection): (CoreStorage & { at: number }) | null {
  const row = db.select().from(appSettingsValues).where(eq(appSettingsValues.key, STORAGE_KEY)).get();
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.value) as CoreStorage & { at: number };
    return count(parsed.live) !== null && count(parsed.at) !== null ? parsed : null;
  } catch {
    return null;
  }
}

export class CorePurgeSync {
  constructor(private readonly rt: CloudRuntime) {}

  private get db() { return this.rt.host.db; }

  /**
   * One list's worth of purge news, applied before the pass does anything else with it. Returns how
   * many local threads went, so the pass can count the change and the app hears about it.
   */
  apply(notifier: DbNotifier, url: string, list: CoreSessionList): number {
    if (list.storage) writeValue(this.db, STORAGE_KEY, { ...list.storage, at: Date.now() });
    const removed = this.tombstones(notifier, list);
    this.generation(notifier, url, list);
    return removed;
  }

  /** Records what this pass settled on, once the reconcile has had its say. */
  remember(url: string, list: CoreSessionList): void {
    if (!list.generation) return;
    writeValue(this.db, stateKey(url), {
      generation: list.generation,
      sessions: Object.fromEntries(
        list.sessions.map((session) => [
          session.session_id,
          { last: session.last_sequence, activity: session.last_activity_ms ?? null },
        ]),
      ),
    } satisfies SeenState);
  }

  // ---- Tombstones ----------------------------------------------------------

  /**
   * A Mac offline through a purge converges here. The Core no longer lists the session at all, so
   * without the tombstone this Mac would keep a full copy forever and its waiting edits would age
   * out a week later; with it, the copy is purged through the same machinery a click uses, its
   * children with it, and every queued edit for the dead ID is dropped — including this Mac's own
   * `gone`, which the Core plainly already has. Nothing is offered back, because the backfill and
   * the push both run after this and find neither a row nor a binding.
   */
  private tombstones(notifier: DbNotifier, list: CoreSessionList): number {
    if (!list.tombstones?.length) return 0;
    const dead = new Set(list.tombstones.map((tombstone) => tombstone.session_id));
    // A session the Core both lists and tombstones isn't dead; the list wins, and `meta.gone` in the
    // reconcile covers the ordinary case where a delete hasn't compacted yet.
    for (const session of list.sessions) dead.delete(session.session_id);
    if (!dead.size) return 0;
    const ids = [...dead];
    const bound = this.db.select({ threadId: cloudroomThreads.threadId, sessionId: cloudroomThreads.sessionId })
      .from(cloudroomThreads).where(inArray(cloudroomThreads.sessionId, ids)).all();
    const synced = this.db.select({ threadId: coreThreadSync.threadId, sessionId: coreThreadSync.sessionId })
      .from(coreThreadSync).where(inArray(coreThreadSync.sessionId, ids)).all();
    let removed = 0;
    const done = new Set<string>();
    for (const { threadId } of [...bound, ...synced]) {
      if (done.has(threadId) || !getThread(this.db, threadId)) continue;
      for (const target of listThreadDeleteFamilyRows(this.db, threadId)) {
        done.add(target.id);
        this.removeLocal(notifier, target.id);
        removed += 1;
      }
    }
    // Edits waiting for a dead session, whether or not a row survived to hold them.
    this.db.delete(coreThreadPending).where(inArray(coreThreadPending.sessionId, ids)).run();
    if (removed) {
      this.rt.host.logger?.info({ removed }, "Zendo sync: purged local copies of threads deleted on the Core");
    }
    return removed;
  }

  /** The same local delete a click makes, when routes have wired it; the row mark alone in tests that
   *  don't install them. An open thread closes through the ordinary thread-deleted notification. */
  removeLocal(notifier: DbNotifier, threadId: string): void {
    const thread = getThread(this.db, threadId);
    if (!thread) return;
    coreCatchUp.delete(threadId);
    this.rt.detach(threadId);
    this.rt.threadStates.set(threadId, null);
    if (this.rt.sync.local) this.rt.sync.local.remove(thread as never);
    else if (!thread.deletedAt) markThreadDeleted(this.db, notifier, { threadId });
  }

  // ---- Generation ----------------------------------------------------------

  /**
   * A compaction renumbered the journal, so every saved cursor now points at a different record than
   * the one it meant. Leaving one alone is the bad outcome in both directions: a cursor past the new
   * end streams nothing until the journal grows back over it, and a cursor inside the new numbering
   * silently skips whatever moved below it. Dropping every cursor to zero isn't right either, because
   * projection only skips by cursor — replaying over history that's already here would show every
   * message twice.
   *
   * So each thread gets the treatment its own facts allow:
   *
   * - Caught up at the last pass, with the same last activity the Core reported then: nothing was
   *   added to it between that pass and the compaction, so the new end of its session is exactly
   *   where this Mac already was. The cursor moves there and no history is touched. This is nearly
   *   every thread nearly every time, since the pass runs every 15 seconds.
   * - Anything else — behind, active since, or never seen in the old generation: its projected
   *   history goes and the cursor drops to zero, so the ordinary stream rebuilds it from the Core,
   *   earlier sessions first, exactly as it does for a thread this Mac just adopted. Commands stay,
   *   because they hold the prompt inputs replay needs.
   * - A thread carrying history the Core can't replay (a teleport's local past, an import) is never
   *   wiped. It used to jump to the new end and lose whatever finished while this Mac wasn't
   *   streaming it, with no 409 left to notice the loss. Now its cursor parks one past the end on
   *   purpose, so its next stream hits the Core's refusal and cursor-resync.ts merges the missing
   *   turns in around the local half — one repair, whichever path found the desync first.
   *
   * The first generation this Mac ever sees gets the same care when there's proof a renumbering
   * already happened — a cursor past its session's end. Without that proof there's nothing to fix,
   * and rebuilding every thread on upgrade would be churn for its own sake.
   */
  private generation(notifier: DbNotifier, url: string, list: CoreSessionList): void {
    if (!list.generation) return;
    const seen = readState(this.db, url);
    const byId = new Map(list.sessions.map((session) => [session.session_id, session]));
    const bindings = this.db.select().from(cloudroomThreads).all()
      .filter((saved) => saved.sessionId && !sandboxThread(saved.coreUrl) && byId.has(saved.sessionId));
    if (seen?.generation === list.generation) {
      // A stream mid-flight through the renumbering can write an old
      // cursor back after this pass already reconciled the generation,
      // leaving it past the end with nothing left to notice. The list
      // in hand proves it, so those threads go back on catch-up: their
      // next stream hits the Core's refusal and cursor-resync.ts repairs
      // the queue and the history together, quietly.
      for (const saved of bindings) {
        const session = byId.get(saved.sessionId!)!;
        if (saved.cursor > session.last_sequence && !getThread(this.db, saved.threadId)?.archivedAt) {
          this.rt.detach(saved.threadId);
          coreCatchUp.add(saved.threadId);
        }
      }
      return;
    }
    if (!seen && !bindings.some((saved) => saved.cursor > byId.get(saved.sessionId!)!.last_sequence)) return;

    let moved = 0;
    let rebuilt = 0;
    let kept = 0;
    for (const saved of bindings) {
      const session = byId.get(saved.sessionId!)!;
      const thread = getThread(this.db, saved.threadId);
      if (!thread || thread.deletedAt || saved.cursor === 0) continue;
      this.rt.detach(saved.threadId);
      const before = seen?.sessions[saved.sessionId!];
      const caughtUp = before !== undefined
        && saved.cursor >= before.last
        && (session.last_activity_ms ?? null) === before.activity;
      if (caughtUp) {
        saveBinding(this.db, saved.threadId, { cursor: session.last_sequence });
        this.refloor(saved.threadId, session.last_sequence);
        moved += 1;
        continue;
      }
      if (this.holdsLocalHistory(saved.threadId, thread.originKind)) {
        // One past the end, deliberately: the refusal is what hands this
        // thread to the merge in cursor-resync.ts, receipts and all.
        saveBinding(this.db, saved.threadId, { cursor: session.last_sequence + 1 });
        this.refloor(saved.threadId, null);
        if (!thread.archivedAt) coreCatchUp.add(saved.threadId);
        kept += 1;
        continue;
      }
      purgeThreadHistoryRows(this.db, saved.threadId);
      saveBinding(this.db, saved.threadId, { cursor: 0, nativeId: null, turnId: null, error: null });
      this.refloor(saved.threadId, null);
      // The purge took the title's search segment with the rest, and replay won't rewrite it.
      updateThread(this.db, notifier, saved.threadId, { title: thread.title });
      notifier.notifyThread(saved.threadId, ["history-rewritten"], { projectId: thread.projectId });
      if (!thread.archivedAt) coreCatchUp.add(saved.threadId);
      rebuilt += 1;
    }
    if (moved || rebuilt || kept) {
      this.rt.host.logger?.info(
        { moved, rebuilt, kept },
        "Zendo sync: the Core compacted its journal, so stream cursors were reconciled with the new numbering",
      );
    }
  }

  /** The action floor is a sequence too, so it renumbers with the cursor. A rebuilt thread gets no
   *  floor until its stream connects and reads the session's end, which is what keeps a replay of
   *  old records from re-running their side effects — child tells, labels, wake-ups. */
  private refloor(threadId: string, actFrom: number | null): void {
    const state = this.rt.threadStates.get(threadId);
    if (state) this.rt.threadStates.set(threadId, { ...state, actFrom, history: undefined });
  }

  /** History the Core never held: events from a host environment (the local half of a teleport), a
   *  teleport command, or an imported conversation. */
  private holdsLocalHistory(threadId: string, originKind: string | null): boolean {
    if (originKind === "import") return true;
    if (this.db.select({ id: events.id }).from(events)
      .where(and(eq(events.threadId, threadId), isNotNull(events.environmentId))).limit(1).get()) return true;
    return Boolean(this.db.select({ id: cloudroomCommands.id }).from(cloudroomCommands)
      .where(and(eq(cloudroomCommands.threadId, threadId), eq(cloudroomCommands.command, "teleport")))
      .limit(1).get());
  }
}
