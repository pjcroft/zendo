import { z } from "zod";
import { reasoningLevelSchema, type Thread, type ThreadEventType } from "@cloudroom/domain";
import { CloudroomClient, CloudroomConnectionError, CloudroomError, type Session, type SessionRecord } from "./client.js";
import type { CloudChildren } from "./children.js";
import { tagOf, type CloudThreadState } from "./cloud-threads.js";
import { mentionsOpenAISide401 } from "./codex-errors.js";
import {
  endedTurn,
  projectRecord,
  projectRecords,
  projectShown,
  recordSaving,
  sessionHarness,
  STREAM_BATCH_MAX_RECORDS,
  STREAM_BATCH_MS,
  type EarlierSession,
} from "./events.js";
import { codexOutage } from "./openai-status.js";
import { connectionFailure, connectionOrReplayFailed, continuedFrom, sessionNotFound, young } from "./protocol.js";
import type { CloudRuntime } from "./runtime.js";
import { sandboxThread } from "./sandboxes.js";
import { binding, bindings, commands, coreCatchUp, saveBinding, saveStatus, statusOf, unstartedTurn, type Binding } from "./store.js";
import { cursorExceedsHistory, resyncCursorPastEnd } from "./cursor-resync.js";
import { noteStreamFailure, QuietReplay } from "./stream-retry.js";
import { saveCloudImages } from "./teleport-local.js";
import type { CloudTransfers } from "./transfers.js";

export interface StreamHooks {
  currentUserArchive: (saved: Binding, client: CloudroomClient, sessionId: string, signal: AbortSignal) => Promise<Thread | null>;
}

/** Manages live Core SSE streams, sleeping-sandbox history reads, sleep transitions, and disk notices. */
export class CloudStream {
  constructor(
    private readonly rt: CloudRuntime,
    private readonly transfers: CloudTransfers,
    private readonly children: CloudChildren,
    private readonly hooks: StreamHooks,
  ) {}

  /** Build 56: a quiet-replay gate wired to this thread's notifications. */
  private replayGate(threadId: string, onCaughtUp?: () => void): QuietReplay {
    return new QuietReplay(({ eventTypes, historyRewritten, stateChanged }) => {
      if (historyRewritten) this.rt.host.notifyThread(threadId, ["history-rewritten"]);
      this.rt.notify(threadId, eventTypes, stateChanged);
    }, onCaughtUp);
  }

  /** An opened thread whose sandbox sleeps reads its history from the website, never waking it (#237). It's shown only:
   *  the thread's state notes where its jobs stood, and the stream that follows starts there and acts on it. `again`
   *  reads even past a read that reached this cursor (an archive's catch-up). */
  readHistory(threadId: string, again = false): Promise<void> {
    const saved = binding(this.rt.host.db, threadId), session = saved?.sessionId, at = `${session}:${saved?.cursor}`;
    const entry = this.rt.state(threadId), last = entry.historyState;
    if (last === "reading") return entry.historyRead ?? Promise.resolve();
    if (!saved || !session || (!again && last === at) || (last?.startsWith("retry:") && Date.now() < Number(last.slice(6)))) return Promise.resolve();
    entry.historyState = "reading";
    const read = (async () => {
      let reached = at;
      // Pages of saved history are a catch-up too: one notification when
      // the read finishes, not one per page.
      const gate = this.replayGate(threadId);
      gate.setHead(Number.POSITIVE_INFINITY, 0);
      try {
        if (!await this.rt.sandboxes.followsThreads().catch(() => false)) return;
        let fetchAfter = saved.cursor;
        if (fetchAfter === 0 && !this.rt.host.hasShownEvents(threadId)) {
          const cached = this.rt.host.cloudHistoryCache?.get<SessionRecord>(threadId, session);
          if (cached && cached.fromStart && cached.records.length > 0 && !this.rt.peek(threadId)?.stream) {
            await this.earlierSessions(threadId, continuedFrom(cached.records));
            const currentAfterEarlier = binding(this.rt.host.db, threadId);
            if (!currentAfterEarlier || currentAfterEarlier.sessionId !== session || this.rt.peek(threadId)?.stream) return;
            const cachedTypes = projectShown(this.rt.host.db, threadId, cached.records).types;
            if (cachedTypes.length) gate.note(0, cachedTypes, false);
            fetchAfter = binding(this.rt.host.db, threadId)?.cursor ?? fetchAfter;
            reached = `${session}:${fetchAfter}`;
          }
        }
        let pageAfter = fetchAfter;
        for (let page = await this.rt.sandboxes.records(threadId, session, pageAfter), first = true; ; first = false) {
          if (page.records.length > 0) {
            try {
              this.rt.host.cloudHistoryCache?.put(threadId, session, page.records, { fetchedAfter: pageAfter });
            } catch {
              // Cache write failures (e.g. disk full) must never block network history replay.
            }
          }
          if (first && fetchAfter === 0 && !this.rt.host.hasShownEvents(threadId)) await this.earlierSessions(threadId, continuedFrom(page.records));
          const current = binding(this.rt.host.db, threadId);
          if (!current || current.sessionId !== session || this.rt.peek(threadId)?.stream) return;
          const state: CloudThreadState = this.rt.threadStates.get(threadId) ?? { ...this.rt.firstState(threadId), session, actFrom: 0 };
          // The last shown record a job may act on (deltas, usage and items have none): the stream owes up to it.
          const until = Math.max(-1, ...page.records.filter((record) => recordSaving(record) === "alone").map((record) => record.sequence));
          const history = state.history?.session === session ? state.history : until >= 0 ? { session, from: current.cursor } : undefined;
          if (history && until >= (history.until ?? -1)) this.rt.threadStates.set(threadId, { ...state, history: { ...history, until } });
          const eventTypes = page.records.length ? projectShown(this.rt.host.db, threadId, page.records).types : [];
          const rewritten = page.records.some((record) => record.kind === "rewind" || record.kind === "context_cleared");
          if (eventTypes.length || rewritten) gate.note(0, eventTypes, false, rewritten);
          // An archive's catch-up is the child's last read, and no stream follows to act on it: its tells to its parent
          // go now. The read starts past the saved cursor, so none was sent before.
          if (again) for (const record of page.records) if (record.kind === "parent_tell" && record.sequence > (state.actFrom ?? Infinity)) this.children.tellParent(threadId, record.data);
          const nextCursor = binding(this.rt.host.db, threadId)?.cursor;
          if (nextCursor !== undefined && nextCursor > current.cursor) this.rt.state(threadId).needsStatusSync = true;
          reached = `${session}:${nextCursor}`;
          if (!page.more || !page.records.length) break;
          pageAfter = binding(this.rt.host.db, threadId)!.cursor;
          page = await this.rt.sandboxes.records(threadId, session, pageAfter);
        }
      } catch (error) {
        this.rt.host.warn("A Cloud thread's history could not be read", error, { threadId });
        reached = `retry:${Date.now() + 10_000}`;
      } finally {
        gate.flush();
        const current = this.rt.peek(threadId);
        if (current) { current.historyState = reached; current.historyRead = undefined; }
      }
    })();
    entry.historyRead = read;
    return read;
  }

  /** A thread nothing is shown of here yet, whose session continues earlier ones (a switch or move made elsewhere),
   *  shows their history first: up to 5 sessions, oldest first, from the website's saved records (#237, App 4). */
  private earlierSessions(threadId: string, from: string | undefined, client?: CloudroomClient): Promise<void> {
    if (!from) return Promise.resolve();
    const entry = this.rt.state(threadId);
    if (!entry.earlierLoad) {
      entry.earlierLoad = this.loadEarlier(threadId, from, client).finally(() => { const s = this.rt.peek(threadId); if (s) s.earlierLoad = undefined; });
    }
    return entry.earlierLoad;
  }

  private async loadEarlier(threadId: string, from: string, client?: CloudroomClient): Promise<void> {
    if (this.rt.host.hasShownEvents(threadId)) return;
    // A self-hosted Core holds its own earlier sessions, so they're read from it directly; only a sandbox
    // needs the website's saved copy. The Core read keeps a whole session at once, so a very long earlier
    // history can hit the client's replay limit and stay unshown here rather than arriving in pages.
    const fetchPage = async (session: string, after: number) => client
      ? { records: after ? [] : await client.events(session, 0), more: false }
      : this.rt.sandboxes.records(threadId, session, after);
    const chain: { session: string; first: { records: SessionRecord[]; more: boolean } }[] = [];
    for (let session: string | undefined = from; session && chain.length < 5 && !chain.some((item) => item.session === session);) {
      const first = await fetchPage(session, 0);
      chain.unshift({ session, first });
      session = continuedFrom(first.records);
    }
    if (this.rt.host.hasShownEvents(threadId)) return;
    const gate = this.replayGate(threadId);
    gate.setHead(Number.POSITIVE_INFINITY, 0);
    try {
    for (const { session, first } of chain) {
      // Each session with its own agent, and where its last page left off.
      let earlier: EarlierSession = { session, after: 0, nativeId: null, turnId: null, harness: sessionHarness(first.records) };
      for (let page = first; page.records.length;) {
        const shown = projectShown(this.rt.host.db, threadId, page.records.filter((record) => record.session_id === session && record.sequence > earlier.after), earlier);
        if (shown.types.length) gate.note(0, shown.types, false);
        earlier = { ...shown.earlier ?? earlier, after: Math.max(shown.earlier?.after ?? 0, page.records.at(-1)!.sequence) };
        if (!page.more) break;
        page = await fetchPage(session, earlier.after);
      }
    }
    } finally { gate.flush(); }
  }

  asleep(threadId: string): void {
    const entry = this.rt.state(threadId);
    const hadIssue = Boolean(entry.connectionIssues?.delivery || entry.connectionIssues?.stream);
    entry.sleptAtCheck = this.rt.sandboxes.awakeChecks;
    this.rt.detach(threadId);
    this.rt.host.liveStreamBuffer?.clearThread(threadId);
    // An open thread shows its history now, not on the next tick (needsDelivery reads it there too, once).
    const saved = this.rt.host.watching(threadId) ? binding(this.rt.host.db, threadId) : null;
    if (saved && sandboxThread(saved.coreUrl) === threadId) void this.readHistory(threadId);
    const thread = this.rt.host.getThread(threadId), status = thread?.status;
    let notified = false;
    // A stop held for the next wake (#553, #1699) isn't work: an asleep sandbox runs nothing.
    if (thread && status && status !== "idle" && status !== "error" && !commands(this.rt.host.db, threadId).some((c) => c.state === "sending" && c.command !== "stop" && c.command !== "unarchive_session")) {
      // Last heard from over 6 days ago: the website may have archived the sandbox as an old run, not as a finished one.
      if (Date.now() - thread.updatedAt < 6 * 86_400_000) entry.cutOffTries = 0;
      entry.needsStatusSync = true;
      saveStatus(this.rt.host.db, threadId, "idle");
      this.rt.notify(threadId);
      notified = true;
    }
    if (hadIssue && !notified) this.rt.notify(threadId);
    if (entry.cutOffTries !== undefined) void this.endedElsewhere(threadId);
  }

  /** A turn was running here, then its sandbox was gone: this computer slept or was offline while the thread ended, so
   *  the rest of its stream never came, and with it the agent's own `room-cli thread archive --self`. The website
   *  archives the sandbox of a Loop run whose agent archived it, so an archived sandbox means the thread is done, here
   *  or on another device: archive it here too, instead of leaving it open and idle for good. One lookup per cut-off
   *  turn, and again after each awake-list check while the sandbox is still stopping, 5 at most. */
  private async endedElsewhere(threadId: string): Promise<void> {
    const entry = this.rt.state(threadId);
    const tries = (entry.cutOffTries ?? 0) + 1;
    entry.cutOffTries = tries;
    const asked = Date.now();
    const state = sandboxThread(binding(this.rt.host.db, threadId)?.coreUrl ?? "") === threadId ? await this.rt.sandboxes.state(threadId).catch(() => "awake" as const) : null;
    // Not while the user's own restore of it is on the way: the website still says archived until it takes that.
    if (state === "archived" && !this.rt.restoredSince(threadId, asked)) this.rt.host.hooks.archiveRequest?.(threadId);
    if (state !== "awake" || tries >= 5) { const s = this.rt.peek(threadId); if (s) s.cutOffTries = undefined; }
  }

  /** The disk pill from Core's own measurement: a full disk shows it, a disk with space clears it. A refusal alone never
   *  does, because older Cores also refuse uploads as "storage unsafe" while a sandbox stops. */
  measureDisk(threadId: string, client: CloudroomClient): void {
    this.rt.storage(client).then((storage) => {
      if (!storage?.enabled) return;
      const entry = this.rt.state(threadId);
      if (storage.level === "normal") entry.disk = undefined;
      else if (storage.level === "blocked" && storage.reason === "disk_capacity" && storage.workspace_total_bytes !== null && storage.workspace_available_bytes !== null) {
        entry.disk = { paused: true, reason: "disk_capacity", usedBytes: storage.workspace_total_bytes - storage.workspace_available_bytes, totalBytes: storage.workspace_total_bytes };
      } else return;
      this.rt.notify(threadId);
    }, () => {});
  }

  /** Records only say paused or not, so each one also reads the disk size for the card's meter. */
  private noteDisk(threadId: string, client: CloudroomClient, data: unknown): void {
    const record = z.object({ paused: z.boolean().optional(), reason: z.string().optional() }).catch({}).parse(data);
    const entry = this.rt.state(threadId), previous = entry.disk;
    entry.disk = { paused: record.paused ?? previous?.paused ?? false, reason: record.reason === "measurement_unavailable" ? "measurement_unavailable" : "disk_capacity", usedBytes: previous?.usedBytes ?? null, totalBytes: previous?.totalBytes ?? null };
    this.rt.storage(client).then((storage) => {
      const current = this.rt.peek(threadId)?.disk;
      if (!current || !storage?.enabled) return;
      // A restarted sandbox sends no "recovered" record, so a disk found fine clears the card.
      if (storage.level === "normal") this.rt.peek(threadId)!.disk = undefined;
      else if (storage.workspace_total_bytes !== null && storage.workspace_available_bytes !== null) {
        this.rt.peek(threadId)!.disk = { ...current, usedBytes: storage.workspace_total_bytes - storage.workspace_available_bytes, totalBytes: storage.workspace_total_bytes };
      }
      this.rt.notify(threadId);
    }, () => {});
  }

  follow(saved: Binding, client: CloudroomClient): void {
    const entry = this.rt.state(saved.threadId);
    if (!saved.sessionId || this.rt.stopped) return;
    if (entry.stream) {
      if (entry.streamClient === client || Boolean(entry.streamClient?.sameConnection?.(client))) return;
      entry.stream.abort();
      entry.stream = undefined;
      entry.streamClient = undefined;
    }
    const controller = new AbortController();
    entry.stream = controller;
    entry.streamClient = client;
    void (async () => {
      let projecting = false, connected = false;
      await Promise.all([this.rt.me(), this.rt.threadStates.ready]);
      const known = this.rt.threadStates.get(saved.threadId);
      // A session this computer never streamed (another computer's switch): what it holds is shown, never acted on.
      if (!known || known.session !== saved.sessionId) {
        this.rt.threadStates.set(saved.threadId, { ...this.rt.firstState(saved.threadId), ...known, session: saved.sessionId!, actFrom: known ? null : 0, history: undefined });
      }
      const state = () => this.rt.threadStates.get(saved.threadId)!;
      // Once per app run and thread: a new session's label, then only its session for a session started here.
      // A thread Teleported to Cloud may come back to a row on its old session (marked moved to a computer). Only an
      // older app's label replaces a session (web `labelSandbox`, when Core lists it running), clearing that mark.
      const teleported = !known && Boolean(saved.startRequestId?.startsWith("teleport_"));
      if (!known || (known.actFrom === 0 && !known.adopted)) this.children.syncLabel(saved.threadId, teleported ? "switch" : known ? "backfill" : "start");
      // A thread bound straight to a self-hosted Core isn't shared: that misreading disabled its child
      // catch-up and its earlier-session history, because a real URL is never its own sandbox name.
      const sandbox = sandboxThread(saved.coreUrl);
      const shared = sandbox !== null && sandbox !== saved.threadId;
      const listing = !shared && await this.rt.sandboxes.followsThreads().catch(() => false) === true;
      // History read from the website while the sandbox slept is shown up to `saved.cursor`; jobs start where they were.
      const marker = state().history?.session === saved.sessionId ? state().history!.from : null;
      const shownTo = marker !== null ? state().history!.until ?? saved.cursor : saved.cursor;
      let handled = marker ?? saved.cursor;
      const startedAt = Date.now();
      // Build 56: catch-up stays quiet until the replay reaches the head
      // the Core reports at connect time (set in onConnected, before the
      // stream releases any record). Reaching it also clears the reconnect
      // backoff — connecting alone doesn't, because the stuck shape is a
      // stream that connects and then throws partway through replay.
      const gate = this.replayGate(saved.threadId, () => {
        const current = this.rt.peek(saved.threadId);
        if (current) current.streamRetry = undefined;
      });
      // One commit per record wrote ~55 KB each. Records that can wait are saved together, in the order they came,
      // and the cursor only moves with them, so a broken stream replays them. recordSaving says which can wait.
      // Blind review: if the record at the head never reaches gate.note
      // (deduped by the client, a kind the stream skips), a closed gate
      // would hold a live reply until the stream breaks. Flushing held
      // news every two seconds bounds that to a pause, and a long replay
      // still sends a handful of notifications instead of thousands.
      const gateFlush = setInterval(() => gate.flush(), 2_000);
      gateFlush.unref?.();
      const waiting: SessionRecord[] = [];
      let saveTimer: ReturnType<typeof setTimeout> | undefined;
      const saveWaiting = (last?: SessionRecord) => {
        clearTimeout(saveTimer); saveTimer = undefined;
        if (controller.signal.aborted) return;
        const records = [...waiting.splice(0), ...(last ? [last] : [])];
        if (!records.length) return;
        let eventTypes: ThreadEventType[];
        try { eventTypes = projectRecords(this.rt.host.db, saved.threadId, records, false, this.rt.host.liveStreamBuffer); }
        catch (error) {
          if (records.length === 1) throw error;
          // One record cannot be saved. Save the ones before it, as if each had come alone, then fail on it.
          eventTypes = [];
          let failure: unknown;
          for (const record of records) {
            try { eventTypes.push(...projectRecord(this.rt.host.db, saved.threadId, record, false, this.rt.host.liveStreamBuffer)); }
            catch (inner) { failure = inner; break; }
          }
          if (eventTypes.length) gate.note(records[0]!.sequence, eventTypes, false);
          throw failure ?? error;
        }
        this.rt.state(saved.threadId).catchUpTries = 0;
        this.rt.setConnectionIssue(saved.threadId, "replay");
        gate.note(records.at(-1)!.sequence, eventTypes, false);
      };
      try {
        for await (const record of client.stream(saved.sessionId!, {
          after: handled, signal: controller.signal,
          onConnected: async () => {
            connected = true;
            gate.setHead(await this.onStreamConnected(saved, client, controller.signal, shared, state), handled);
          },
        })) {
          if (controller.signal.aborted) return;
          const saving = recordSaving(record);
          if (saving === "wait") {
            waiting.push(record);
            saveTimer ??= setTimeout(() => {
              try { saveWaiting(); }
              catch (error) { this.streamBroke(saved.threadId, error, startedAt); this.rt.setConnectionIssue(saved.threadId, "replay", error); controller.abort(); }
            }, STREAM_BATCH_MS);
            // A replay after time offline sends thousands of records at once. One save for all would block too long.
            if (waiting.length >= STREAM_BATCH_MAX_RECORDS) { projecting = true; saveWaiting(); projecting = false; }
            continue;
          }
          projecting = true; saveWaiting(saving === "now" ? record : undefined); projecting = false;
          if (saving === "now") continue;
          const nextHandled = await this.handleStreamRecord(saved, client, record, controller.signal, shared, listing, marker, shownTo, handled, state, (p) => { projecting = p; }, gate);
          if (nextHandled === null) return;
          handled = nextHandled;
        }
        projecting = true; saveWaiting();
        if (!controller.signal.aborted) {
          const ended = new CloudroomConnectionError("Cloudroom event stream ended");
          this.streamBroke(saved.threadId, ended, startedAt);
          this.rt.setConnectionIssue(saved.threadId, "stream", ended);
        }
      } catch (error) {
        // The saved cursor sits past the Core's history (a compaction
        // renumbered under a live stream). That isn't an error Paul
        // should ever read, and the queue above his composer is frozen
        // by the same desync, so the thread repairs itself quietly:
        // receipts settle the outbox, history rebuilds, and the catch-up
        // stream replays the finished turns. Nothing is resent.
        if (!controller.signal.aborted && cursorExceedsHistory(error)) {
          try {
            const outcome = await resyncCursorPastEnd(this.rt.host.db, this.rt.host.deps.hub, saved.threadId, client);
            if (outcome) {
              if (outcome.rebuilt) {
                const at = this.rt.threadStates.get(saved.threadId);
                if (at) this.rt.threadStates.set(saved.threadId, { ...at, actFrom: null, history: undefined });
                coreCatchUp.add(saved.threadId);
              }
              const entry = this.rt.peek(saved.threadId);
              if (entry) { entry.streamRetry = undefined; entry.streamError = undefined; }
              this.rt.setConnectionIssue(saved.threadId, "stream");
              this.rt.setConnectionIssue(saved.threadId, "replay");
              this.rt.host.logger?.info({ threadId: saved.threadId, ...outcome }, "Zendo: a thread's cursor sat past the Core's history, so its queue was settled from receipts and its history resynced");
              this.rt.notify(saved.threadId);
            }
          } catch (inner) {
            // The Core went away mid-repair. Back off like any broken
            // stream; the next 409 tries again, and no internals show.
            this.streamBroke(saved.threadId, inner, startedAt);
          }
        } else if (!controller.signal.aborted) {
          const sandbox = sandboxThread(saved.coreUrl);
          // Only a stream that could not connect may mean the sandbox slept. A drop after connecting keeps its address,
          // so a sandbox's many agents keep using it instead of checking it again. Core's own "session not found" means
          // the sandbox is awake and its old session was pruned; delivery recovers it on the next send.
          if (sandbox && !connected && !sessionNotFound(error)) this.rt.sandboxes.forget(sandbox);
          this.streamBroke(saved.threadId, error, startedAt);
          const phase = !projecting && (connectionFailure(error) || (error instanceof CloudroomError && error.status !== null)) ? "stream" : "replay";
          this.rt.setConnectionIssue(saved.threadId, phase, error);
        }
      } finally {
        clearInterval(gateFlush);
        // Records a broken replay did save should still reach the renderer.
        gate.flush();
        clearTimeout(saveTimer);
        const current = this.rt.peek(saved.threadId);
        if (current?.stream === controller) { current.stream = undefined; current.streamClient = undefined; }
      }
    })();
  }

  /** Returns the Core's last sequence at connect time, so the caller can
   *  keep catch-up quiet until the replay reaches it. Null when the Core
   *  couldn't be asked in time; the stream then stays live as before. */
  private async onStreamConnected(saved: Binding, client: CloudroomClient, signal: AbortSignal, shared: boolean, state: () => CloudThreadState): Promise<number | null> {
    if (signal.aborted) return null;
    // Earlier sessions come from a website that lists threads (its saved records); a Core without `continued` has none.
    const direct = !sandboxThread(saved.coreUrl);
    const empty = !shared && saved.cursor === 0 && !this.rt.host.hasShownEvents(saved.threadId) && (direct || await this.rt.sandboxes.followsThreads().catch(() => false));
    let snapshot: Session | null = null;
    if (state().actFrom === null || empty) {
      snapshot = await client.session(saved.sessionId!, signal);
      if (state().actFrom === null) {
        this.rt.threadStates.set(saved.threadId, { ...state(), actFrom: snapshot.last_sequence, home: tagOf(snapshot.last_app_prompt?.request_id) ?? state().home });
        if (!shared) void this.children.listChildren(saved, client, snapshot.continued?.from).catch((error: unknown) => this.rt.host.warn("Cloud child threads could not be listed", error, { threadId: saved.threadId }));
      }
      // Before this session's records, which the stream holds until this returns.
      if (empty) await this.earlierSessions(saved.threadId, snapshot.continued?.from ?? undefined, direct ? client : undefined).catch((error: unknown) => this.rt.host.warn("A Cloud thread's earlier history could not be read", error, { threadId: saved.threadId }));
    }
    this.transfers.resumeCopy(saved.threadId, client);
    this.rt.setConnectionIssue(saved.threadId, "stream");
    const entry = this.rt.peek(saved.threadId);
    const needsErrorCheck = Boolean(saved.error?.startsWith(connectionOrReplayFailed) && !commands(this.rt.host.db, saved.threadId).some((item) => item.state === "sending"));
    // Only check Core's live session when local status was forced `idle` past records (asleep/readHistory), not on normal idle wakes.
    const needsStatusCheck = Boolean(sandboxThread(saved.coreUrl)) && saved.cursor > 0 && this.rt.host.getThread(saved.threadId)?.status === "idle" && Boolean(entry?.needsStatusSync);
    if (!needsStatusCheck && entry?.needsStatusSync) entry.needsStatusSync = false;
    if (!signal.aborted && !snapshot && (needsErrorCheck || needsStatusCheck)) {
      snapshot = await client.session(saved.sessionId!, signal).catch((error: unknown) => {
        if (needsErrorCheck) throw error;
        return null;
      });
    }
    // No extra session read just for the head: the stream holds its records
    // until this returns, so a slow read would delay every reconnect by
    // seconds (the cloud integration tests caught exactly that). The cases
    // that replay the most — a fresh or adopted thread, an error or status
    // check — already took a snapshot above, and the hub's coalescing
    // bounds the rest.
    if (signal.aborted || !snapshot) return snapshot?.last_sequence ?? null;
    if (needsStatusCheck) {
      if (entry) entry.needsStatusSync = false;
      this.reconcileStatus(saved.threadId, snapshot);
    }
    if (needsErrorCheck && snapshot.last_sequence === saved.cursor && binding(this.rt.host.db, saved.threadId)?.error === saved.error && !commands(this.rt.host.db, saved.threadId).some((item) => item.state === "sending")) {
      saveBinding(this.rt.host.db, saved.threadId, { error: null });
      this.rt.notify(saved.threadId);
    }
    return snapshot.last_sequence;
  }

  private reconcileStatus(threadId: string, snapshot: Session): void {
    const thread = this.rt.host.getThread(threadId);
    const current = binding(this.rt.host.db, threadId);
    if (!thread || !current || current.sessionId !== snapshot.session_id || thread.status !== "idle") return;
    const liveStatus = statusOf(snapshot.state);
    if (liveStatus !== "active" && liveStatus !== "starting" && liveStatus !== "stopping") return;
    const waiting = !current.queuePaused && Boolean(unstartedTurn(this.rt.host.db, threadId));
    // A wake or harness switch starts an idle thread's agent with nothing to run: keep it idle, as events.ts does.
    if ((snapshot.state === "resuming" || snapshot.state === "starting") && !waiting) return;
    const next = waiting && liveStatus !== "stopping" ? "active" : liveStatus;
    saveStatus(this.rt.host.db, threadId, next);
    this.rt.notify(threadId);
  }

  private async handleStreamRecord(
    saved: Binding,
    client: CloudroomClient,
    record: SessionRecord,
    signal: AbortSignal,
    shared: boolean,
    listing: boolean,
    marker: number | null,
    shownTo: number,
    handled: number,
    state: () => CloudThreadState,
    setProjecting: (v: boolean) => void,
    gate?: QuietReplay,
  ): Promise<number | null> {
    // Direct callers (tests, one-off records) get an immediate gate: no
    // unknown head means QuietReplay notifies as records arrive.
    if (!gate) { gate = this.replayGate(saved.threadId); gate.setHead(null, 0); }
    const acts = (r: SessionRecord) => r.sequence > (state().actFrom ?? Infinity);
    // Core reports a record of its own thread that names its wake (Core 1): that Core and website take it from here.
    const owed = (r: SessionRecord) => listing && typeof (r.data as { wake?: unknown } | null)?.wake === "string" && (r.data as { user?: unknown }).user !== true;
    if ((record.kind === "child" || record.kind === "child_thread") && record.data && typeof record.data === "object" && "id" in record.data && typeof record.data.id === "string") {
      await this.children.followChild(saved, client, record.data.id, acts(record)).catch((error: unknown) => this.rt.host.warn("A Cloud child thread could not be shown", error, { threadId: saved.threadId }));
      if (signal.aborted) return null;
    }
    // Records past what this computer's jobs handled; ones the website's history only showed count too.
    const fresh = record.sequence > handled;
    if ((record.kind === "child_request" || record.kind === "child_command") && fresh && acts(record) && young(record) && this.rt.isHome(saved.threadId)) {
      await this.children.ownSandboxChild(saved, client, record).catch((error: unknown) => this.rt.host.warn("A Cloud child request failed", error, { threadId: saved.threadId }));
      if (signal.aborted) return null;
    }
    // Core wrote its thread's change to the website: list it now, signal or not.
    if (record.kind === "thread_report" && listing && acts(record)) this.rt.sync.changed();
    const lists = record.kind === "own_child" ? await this.rt.sandboxes.followsThreads().catch(() => null) : null;
    if (lists) this.rt.sync.changed();
    else if (lists === false) await this.children.adoptChild(saved, record.data).catch((error: unknown) => this.rt.host.warn("A Cloud child thread could not be shown", error, { threadId: saved.threadId }));
    // Not awaited: the computer that holds the thread answers, and one that doesn't may wait a moment first.
    if (record.kind === "thread_request" && fresh && acts(record)) void this.children.threadRequest(saved, client, record).catch((error: unknown) => this.rt.host.warn("A thread request failed", error, { threadId: saved.threadId }));
    if (record.kind === "fork_request" && fresh && acts(record) && this.rt.isHome(saved.threadId)) {
      await this.children.agentFork(saved, client, record).catch((error: unknown) => this.rt.host.warn("A Cloud fork request failed", error, { threadId: saved.threadId }));
      if (signal.aborted) return null;
    }
    const outage = mentionsOpenAISide401(record) && await codexOutage();
    if (signal.aborted) return null;
    setProjecting(true);
    // The stream replays from the saved cursor, so renames made while the app was offline apply on reconnect. With
    // a Core and website that follow threads, Core reports its thread's own rename, effort and archive, and the
    // website's list brings them (#237). Otherwise home applies and labels them; other computers only show them.
    const labels = !shared && !owed(record) && acts(record) && this.rt.isHome(saved.threadId);
    const show = (apply: () => void) => labels ? apply() : this.rt.quietly(saved.threadId, apply);
    if (record.kind === "title" && !owed(record)) show(() => this.rt.host.updateThread(this.rt.host.db, saved.threadId, { title: z.object({ title: z.string().min(1) }).parse(record.data).title }));
    if (record.kind === "pin" && fresh && acts(record) && !owed(record)) show(() => this.rt.host.pinThread(saved.threadId));
    const effort = (record.kind === "launch_reasoning" || (record.kind === "reasoning" && !owed(record))) && z.object({ reasoning: reasoningLevelSchema }).safeParse(record.data);
    if (effort && effort.success) {
      show(() => {
        saveBinding(this.rt.host.db, saved.threadId, { reasoning: effort.data.reasoning });
        if (record.kind === "reasoning") this.rt.host.setExecutionOverride({ threadId: saved.threadId, reasoningLevelOverride: effort.data.reasoning });
      });
    }
    // Home runs an agent's move it missed while asleep, as on main: the agent was told it would happen.
    const move = fresh && acts(record) && record.kind === "move" && this.rt.isHome(saved.threadId) && z.object({ project: z.string().min(1) }).safeParse(record.data);
    const ended = fresh ? endedTurn(record) : null;
    const turn = ended ? z.object({ request_id: z.string() }).catch({ request_id: String(record.sequence) }).parse(record.data).request_id : "";
    // The computer that owns a turn reports it to a Cloud parent; one that only shows it doesn't.
    const owned = ended && acts(record) && this.rt.ownsTurn(saved.threadId, turn) ? ended : null;
    // Core's words for why the turn failed, as its own child notices say (#2513).
    const cause = owned === "failed" ? z.object({ error: z.string() }).safeParse(record.data).data?.error : undefined;
    if (owned) await this.children.noticeCloudParent(saved.threadId, owned, turn);
    const receipt = fresh && record.kind === "receipt" ? record.data as { command?: string; state?: string; input?: { keep_paused?: boolean } } : null;
    if (receipt?.state === "accepted" && receipt.command === "stop") this.rt.state(saved.threadId).stopReceipt = { session: record.session_id, at: Date.now() };
    if (receipt?.state === "accepted" && receipt.command === "resume" && !receipt.input?.keep_paused) this.rt.state(saved.threadId).stopReceipt = undefined;
    const turnReceipt = record.kind === "receipt" ? z.object({ request_id: z.string(), command: z.string(), state: z.string() }).safeParse(record.data) : null;
    if (turnReceipt?.success) {
      // Home is the computer whose tag is on the latest app prompt; the turn's own tag says who notifies for it.
      const { request_id: request, command: kind, state: step } = turnReceipt.data, tag = tagOf(request);
      if (tag && step === "accepted" && ["prompt", "steer", "edit", "rewind"].includes(kind) && tag !== state().home) this.rt.threadStates.set(saved.threadId, { ...state(), home: tag });
      if (["prompt", "auto", "rewind", "compact"].includes(kind) && !["accepted", "cancelled"].includes(step)) {
        this.rt.host.markTurnElsewhere(saved.threadId, !this.rt.ownsTurn(saved.threadId, request));
      }
    }
    const archive = record.kind === "archive" && fresh && acts(record) && this.rt.isHome(saved.threadId);
    const userArchive = archive && (record.data as { user?: unknown } | null)?.user === true;
    // Read before saving the cursor so a failed status check can retry.
    const mirroredArchive = userArchive ? await this.hooks.currentUserArchive(saved, client, record.session_id, signal) : null;
    if (userArchive && signal.aborted) return null;
    const eventTypes = projectRecord(this.rt.host.db, saved.threadId, record, outage, this.rt.host.liveStreamBuffer);
    // Past history the website only showed, progress is saved as each record is handled (projectRecord saves the
    // cursor otherwise), so a detach right after an action (an archive) never repeats it on the next connect.
    const nextHandled = Math.max(handled, record.sequence);
    if (marker !== null && state().history) this.rt.threadStates.set(saved.threadId, { ...state(), history: nextHandled >= shownTo ? undefined : { ...state().history!, from: nextHandled } });
    setProjecting(false);
    this.rt.state(saved.threadId).catchUpTries = 0;
    // Like a Local turn's end (turn-completed-events.ts): the finished messages hold their full text, so their
    // streamed pieces go. Cloud never did this, and its threads kept every piece.
    if (ended) {
      try { this.rt.host.pruneEvents("idle", saved.threadId); } catch (error) { this.rt.host.warn("A finished Cloud turn's streamed pieces could not be cleared", error, { threadId: saved.threadId }); }
    }
    if (owned) this.children.tellLocalParent(saved.threadId, owned, turn, cause);
    if (record.kind === "parent_tell" && fresh && acts(record)) this.children.tellParent(saved.threadId, record.data);
    const reply = ended ? this.rt.host.getLastOutput(saved.threadId) : null;
    if (reply) void saveCloudImages(this.rt.host.deps, saved.threadId, reply).catch((error: unknown) => this.rt.host.warn("Chat images could not be saved", error, { threadId: saved.threadId }));
    if (mirroredArchive) this.rt.sync.local?.archive(mirroredArchive);
    // Agents archive their own thread with `room-cli thread archive --self`; like renames, this applies on reconnect,
    // on home. With Core reporting it, the website archives the thread, and home archives its children once the
    // website's list shows that (cascade). One that kept live sessions never reaches the website: home shows it.
    // Core holds the report while any other session in the sandbox is open (a side chat, a kept child), so then
    // home shows it here at once, as on main.
    if (archive && !userArchive) {
      const kept = z.object({ kept_live: z.array(z.string()) }).catch({ kept_live: [] }).parse(record.data).kept_live;
      const live = bindings(this.rt.host.db).filter((b) => b.coreUrl === saved.coreUrl && b.sessionId !== null && kept.includes(b.sessionId)).map((b) => b.threadId);
      const others = bindings(this.rt.host.db).some((b) => b.coreUrl === saved.coreUrl && b.threadId !== saved.threadId && !this.rt.host.getThread(b.threadId)?.archivedAt && !this.rt.host.getThread(b.threadId)?.deletedAt);
      if (owed(record) && !kept.length && !others) this.rt.threadStates.set(saved.threadId, { ...state(), cascade: live });
      else this.rt.host.hooks.archiveRequest?.(saved.threadId, live);
    }
    if (move && move.success) this.rt.host.hooks.moveRequest?.(saved.threadId, move.data.project);
    if (record.kind === "secret_request") this.rt.secrets.follow(client, saved.threadId, record);
    if (record.kind === "computer_pick") this.rt.computerPicks.follow(client, saved.threadId, record);
    if (record.kind === "gpu_request" && fresh && acts(record)) this.rt.gpuApprovals.follow(saved.threadId, record);
    this.rt.setConnectionIssue(saved.threadId, "replay");
    const rewritten = record.kind === "rewind" || record.kind === "context_cleared";
    if (record.kind === "storage_recovered") this.rt.state(saved.threadId).disk = undefined;
    // The agent died for lack of memory (Core sets this); its next turn clears it.
    if (record.kind === "state") {
      const data = record.data as { state?: unknown; out_of_memory?: unknown };
      if (data.out_of_memory === true) this.rt.state(saved.threadId).outOfMemory = true;
      else if (data.state === "running") this.rt.state(saved.threadId).outOfMemory = false;
      this.rt.state(saved.threadId).agentWaking = data.state === "resuming";
    }
    if (record.kind === "storage_warning" || record.kind === "storage_pause") this.noteDisk(saved.threadId, client, record.data);
    gate.note(record.sequence, eventTypes, ["state", "receipt", "native_identity", "background_task", "context_cleared", "storage_warning", "storage_pause", "storage_recovered"].includes(record.kind), rewritten);
    return nextHandled;
  }

  /** Logs why a Cloud thread's stream broke, once per distinct reason, and
   *  backs its reconnect off. It used to reopen on the next 1.5 s delivery
   *  tick however often it had just failed, replaying the same records. */
  private streamBroke(threadId: string, error: unknown, startedAt: number): void {
    const reason = error instanceof Error ? error.message : String(error);
    const entry = this.rt.state(threadId);
    entry.streamRetry = noteStreamFailure(entry.streamRetry, Date.now(), Date.now() - startedAt);
    if (entry.streamError === reason) return;
    entry.streamError = reason;
    this.rt.host.warn("Cloud thread stream broke", error, { threadId });
  }
}
