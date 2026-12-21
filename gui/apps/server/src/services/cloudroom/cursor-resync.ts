// One desync, two symptoms (Paul, 2026-12-18: "there's an error there:
// core cursor exceeds session history, and for some reason there's the
// file of all my inputs just sitting there in a separate window").
//
// A journal compaction renumbers the Core's records. The generation pass
// in core-purge-sync.ts reconciles cursors it can prove things about, but
// a stream that was mid-flight through the renumbering can still write an
// old-numbering cursor back afterwards, and then the saved cursor sits
// past the end of the session's history. Every reconnect asks the Core to
// stream from there, the Core refuses ("cursor exceeds session history"),
// and because receipts only ever arrive over that stream, prompts the
// Core accepted and finished stay "accepted" here forever. That frozen
// outbox IS the stale queue list above the composer: queuedPrompts() shows
// accepted prompts, and nothing but a receipt moves them. Clamping the
// cursor alone would hide the error and keep the queue wrong, since
// projection skips records at or below the cursor and the receipts would
// never land.
//
// So the repair reads the Core's own history once and lets its receipts
// settle every command they name, by request_id. A receipt is the Core
// saying it has the message and what became of it, which is the only
// certainty that justifies clearing a queue entry. Commands the history
// never mentions keep their state untouched: a "sending" prompt with no
// receipt may genuinely never have arrived, and delivery still owns it
// (with the same request_id, which the Core dedupes). Nothing here sends
// anything. Then the thread rebuilds the way a renumbered thread always
// has — projected history goes, cursor drops to zero, the ordinary stream
// replays it — unless this Mac holds history the Core can't replay. That
// branch used to just move the cursor to the Core's end, which kept the
// local half and quietly threw away every turn that finished during the
// desync: exactly the "I want it through Zendo" symptom, on exactly the
// threads (teleported, imported) most likely to be someone's real work.
// It now merges instead: the Core's turns that aren't fully shown here
// replay from the history already read, and nothing else is touched.
// Either way the queue is already right before the stream restarts.
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import {
  cloudroomCommands,
  deleteThreadSearchSegment,
  events,
  getThread,
  purgeThreadHistoryRows,
  refreshThreadEventCacheInTransaction,
  threadConversationOutlines,
  updateThread,
  type DbConnection,
  type DbNotifier,
} from "@cloudroom/db";
import { CloudroomError, type SessionRecord } from "./client.js";
import { projectRecords, roomRequestId } from "./events.js";
import { binding, commands, cursorResyncs, saveBinding, saveCommandState } from "./store.js";

/** The Core's refusal to stream from past the end, however the build in
 *  front of us spells it: a coded 409 from a current Core, the bare
 *  message from an older one. */
export function cursorExceedsHistory(error: unknown): boolean {
  return error instanceof CloudroomError && error.status === 409
    && (error.code === "cursor_exceeds_history" || error.message.includes("cursor exceeds session history"));
}

/** What the resync needs from the Core: reads, never writes. */
export interface ResyncClient {
  session(sessionId: string, signal?: AbortSignal): Promise<{ session_id: string; last_sequence: number }>;
  events(sessionId: string, after?: number, signal?: AbortSignal): Promise<SessionRecord[]>;
}

export interface ResyncOutcome {
  /** Commands a Core receipt settled to a different state. */
  settled: number;
  /** Commands the Core's history never mentions, left exactly as they were. */
  unmentioned: number;
  /** True when projected history was dropped for the stream to replay. */
  rebuilt: boolean;
  /** Core turns merged in because the local half ruled out a rebuild. */
  replayedTurns: number;
  cursor: number;
}

/** History the Core never held — the local half of a teleport, an import.
 *  Same test the generation pass uses, kept in step with it. */
function holdsLocalHistory(db: DbConnection, threadId: string, originKind: string | null): boolean {
  if (originKind === "import") return true;
  if (db.select({ id: events.id }).from(events)
    .where(and(eq(events.threadId, threadId), isNotNull(events.environmentId))).limit(1).get()) return true;
  return Boolean(db.select({ id: cloudroomCommands.id }).from(cloudroomCommands)
    .where(and(eq(cloudroomCommands.threadId, threadId), eq(cloudroomCommands.command, "teleport")))
    .limit(1).get());
}


/** The merge for a thread this Mac partly owns. The local half — a
 *  teleport's Mac side, an import's rows, which may carry no environment
 *  either — can't be told from Core projection row by row, so nothing is
 *  deleted by shape. Turns are the unit instead, because a turn is what
 *  the Core owns outright: a Core turn with no local `turn/completed`
 *  either never arrived or arrived in pieces, and either way its local
 *  fragments go and its records replay whole. Turns already shown
 *  complete aren't touched, so nothing doubles; records that belong to
 *  no turn (provisioning, teleport notices, background work between
 *  turns already shown) aren't replayed, so no system card doubles
 *  either. The cost, honestly: a thread-scope card the Core emitted
 *  during the desync and outside any repaired turn stays missing. The
 *  conversation itself — prompts, replies, tool work, completions —
 *  comes back entire, and the local half never moves. */
function mergeMissingTurns(
  db: DbConnection,
  threadId: string,
  records: SessionRecord[],
): number {
  const dataOf = (record: SessionRecord) =>
    (record.data ?? {}) as { state?: unknown; request_id?: unknown; command?: unknown };
  // Assign every record to the turn it belongs to. A record that names
  // its request speaks for itself (a prompt's accepted receipt lands
  // before the turn starts); one that doesn't — Codex native frames,
  // deltas — belongs to whichever turn was running when the Core wrote it.
  const coreTurns: string[] = [];
  for (const record of records) {
    const data = dataOf(record);
    if (record.kind === "state" && data.state === "starting_turn" && typeof data.request_id === "string"
      && !coreTurns.includes(data.request_id)) coreTurns.push(data.request_id);
  }
  if (!coreTurns.length) return 0;
  const owner = new Map<SessionRecord, string>();
  let running: string | null = null;
  for (const record of records) {
    const data = dataOf(record);
    if (record.kind === "state" && data.state === "starting_turn" && typeof data.request_id === "string") {
      running = data.request_id;
    }
    const named = typeof data.request_id === "string" && coreTurns.includes(data.request_id) ? data.request_id : null;
    const turn = named ?? running;
    if (turn) owner.set(record, turn);
    // The turn's own closing records still belong to it; what follows an
    // idle with no turn running belongs to nobody.
    if (record.kind === "state" && data.state === "idle") running = null;
  }
  const shown = new Set(db.select({ turnId: events.turnId }).from(events)
    .where(and(eq(events.threadId, threadId), eq(events.type, "turn/completed"))).all()
    .map((row) => row.turnId));
  const missing = coreTurns.filter((turn) => !shown.has(turn));
  if (!missing.length) return 0;

  db.transaction((tx) => {
    // Fragments of the turns about to replay: their turn-scoped rows and
    // the prompt cards that opened them (projection re-emits those, and
    // only when they're absent).
    const requested = new Set(missing.map(roomRequestId));
    const rows = tx.select({ id: events.id, sequence: events.sequence, type: events.type, data: events.data })
      .from(events).where(eq(events.threadId, threadId)).all()
      .filter((row) => row.type === "client/turn/requested"
        && (() => { try { return requested.has(JSON.parse(row.data).requestId); } catch { return false; } })());
    const turnRows = tx.select({ id: events.id, sequence: events.sequence }).from(events)
      .where(and(eq(events.threadId, threadId), inArray(events.turnId, missing))).all();
    for (const row of [...rows, ...turnRows]) {
      tx.delete(events).where(eq(events.id, row.id)).run();
      deleteThreadSearchSegment(tx, threadId, `event:${row.sequence}`);
    }
    tx.delete(threadConversationOutlines).where(eq(threadConversationOutlines.threadId, threadId)).run();
    refreshThreadEventCacheInTransaction(tx, threadId);
    // Projection skips records at or below the cursor, so the replay
    // starts from zero; the caller puts the cursor at the Core's end
    // when it lands. Delivery is paused for the whole repair, so no
    // stream sees the zero.
    saveBinding(tx as unknown as DbConnection, threadId, { cursor: 0 });
  });
  // native_identity rides along wherever it sits: projection needs the
  // native id before it can draw a turn, and re-applying it is a no-op.
  const replay = records.filter((record) =>
    record.kind === "native_identity" || missing.includes(owner.get(record) ?? ""));
  projectRecords(db, threadId, replay);
  return missing.length;
}

/** One repair per thread at a time. Two streams can hit the same 409 together — a reconnect
 *  racing a background catch-up — and each used to read the Core's whole history and purge
 *  and rebuild the thread on its own. Worse, whichever finished first cleared the delivery
 *  pause while the other was still mid-repair, which is exactly the window the pause exists
 *  to close. Callers who arrive during a repair share its outcome; the first caller's signal
 *  is the one that governs it. */
const inFlight = new Map<string, Promise<ResyncOutcome | null>>();

export function resyncCursorPastEnd(
  db: DbConnection,
  notifier: DbNotifier,
  threadId: string,
  client: ResyncClient,
  signal?: AbortSignal,
): Promise<ResyncOutcome | null> {
  const running = inFlight.get(threadId);
  if (running) return running;
  // The pause belongs to the repair itself, not to each caller, so it lifts once — when the
  // one repair finishes, however many streams were waiting on it.
  cursorResyncs.add(threadId);
  const repair = (async () => {
    try {
      return await repairCursorPastEnd(db, notifier, threadId, client, signal);
    } finally {
      inFlight.delete(threadId);
      cursorResyncs.delete(threadId);
    }
  })();
  inFlight.set(threadId, repair);
  return repair;
}

/**
 * Repair one thread whose cursor sits past the Core's history, in place.
 * This runs on existing bad state — the thread Paul is already staring at
 * — not just on fresh desyncs, because the first stream after launch hits
 * the same 409 and lands here.
 */
async function repairCursorPastEnd(
  db: DbConnection,
  notifier: DbNotifier,
  threadId: string,
  client: ResyncClient,
  signal?: AbortSignal,
): Promise<ResyncOutcome | null> {
  const saved = binding(db, threadId);
  const thread = getThread(db, threadId);
  if (!saved?.sessionId || !thread || thread.deletedAt) return null;
  const sessionId = saved.sessionId;
  const snapshot = await client.session(sessionId, signal);
  if (snapshot.session_id !== sessionId) return null;
  // The cursor may have been fixed while we asked (a generation pass, a
  // second stream). Only repair a cursor that is still past the end.
  const current = binding(db, threadId);
  if (!current || current.sessionId !== sessionId || current.cursor <= snapshot.last_sequence) return null;

  const records = await client.events(sessionId, 0, signal);
  if (records.some((record) => record.session_id !== sessionId)) return null;
  // The latest receipt per request_id is the Core's last word on it. A
  // cancel's receipt also settles its target, the way projection does.
  const receipts = new Map<string, string>();
  for (const record of records) {
    if (record.kind !== "receipt") continue;
    const data = record.data as { request_id?: unknown; command?: unknown; state?: unknown; input?: { target_request_id?: unknown } } | null;
    if (!data || typeof data.request_id !== "string" || typeof data.state !== "string") continue;
    receipts.set(data.request_id, data.state);
    if (data.command === "cancel" && ["accepted", "completed"].includes(data.state)
      && typeof data.input?.target_request_id === "string") {
      receipts.set(data.input.target_request_id, "cancelled");
    }
  }

  let settled = 0;
  let unmentioned = 0;
  const rebuilt = !holdsLocalHistory(db, threadId, thread.originKind);
  db.transaction((tx) => {
    const at = binding(tx as unknown as DbConnection, threadId);
    if (!at || at.sessionId !== sessionId) return;
    for (const item of commands(tx as unknown as DbConnection, threadId)) {
      const state = receipts.get(item.id);
      if (state === undefined) { unmentioned += 1; continue; }
      if (state === item.state) continue;
      saveCommandState(tx as unknown as DbConnection, threadId, item.id, state, { step: "core" });
      settled += 1;
    }
    if (rebuilt) {
      purgeThreadHistoryRows(tx as unknown as DbConnection, threadId);
      saveBinding(tx as unknown as DbConnection, threadId, { cursor: 0, nativeId: null, turnId: null, error: null });
      // The purge took the title's search segment with the rest, and replay won't rewrite it.
      updateThread(tx as unknown as DbConnection, notifier, threadId, { title: thread.title });
    } else {
      saveBinding(tx as unknown as DbConnection, threadId, { error: null });
    }
  });
  // The merge runs after the receipts settle, on the history already in
  // hand. Projection re-applies the replayed turns' own receipts, which
  // lands them in the same states; commands the history never mentions
  // still aren't touched, and still nothing is sent.
  let replayedTurns = 0;
  if (!rebuilt) {
    try {
      replayedTurns = mergeMissingTurns(db, threadId, records);
    } finally {
      // Even a merge that failed partway must not leave the cursor at
      // zero: the next stream would replay the whole Core history over
      // the local half and show everything twice.
      saveBinding(db, threadId, { cursor: snapshot.last_sequence, error: null });
    }
  }
  notifier.notifyThread(threadId, rebuilt || replayedTurns ? ["history-rewritten"] : [], { projectId: thread.projectId });
  return { settled, unmentioned, rebuilt, replayedTurns, cursor: rebuilt ? 0 : snapshot.last_sequence };
}
