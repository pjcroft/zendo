import { emitPluginThreadEvents } from "../services/plugins/plugin-thread-events.js";
import { Buffer } from "node:buffer";
import {
  realtimeSubscriptionTargetKey as subscriptionKey,
  type RealtimeSubscriptionTarget,
  type ChangedMessage,
  type EnvironmentChangeKind,
  type HostChangeKind,
  type ProjectChangeKind,
  type SystemChangeKind,
  type ThreadChangeKind,
  type ThreadChangeMetadata,
  type ThreadEventType,
} from "@cloudroom/domain";
import type { DbNotifier } from "@cloudroom/db";
import type {
  HostPlatform,
  HostDaemonOnlineRpcRequestMessage,
  HostDaemonOnlineRpcResponseMessage,
  HostDaemonServerWsMessage,
  HostDaemonSessionCloseReason,
} from "@cloudroom/host-daemon-contract";
import {
  pluginSignalSchema,
  serverMessageSchema,
  terminalServerMessageSchema,
  threadPaneActionSignalSchema,
  type ThreadPaneAction,
  type TerminalServerMessage,
} from "@cloudroom/server-contract";

const TERMINAL_SOCKET_HIGH_WATER_BYTES = 1024 * 1024;
const TERMINAL_SOCKET_MAX_QUEUE_BYTES = 32 * 1024 * 1024;
const TERMINAL_SOCKET_DRAIN_POLL_MS = 10;
const THREAD_LIST_EVENTS_APPENDED_COALESCE_MS = 1_000;
// Build 56: system, host, environment, plugin-signal and per-thread status
// broadcasts go through a leading-edge coalescer. The first message in a
// quiet period still goes out at once, so an ordinary change feels exactly
// as prompt as it did before; anything else for the same target inside the
// next 400 ms merges into one trailing message. The window is fixed from
// the last send rather than sliding with each new message, which is also
// the max wait: no change can be held longer than this, however hard its
// emitter is spinning. Before this, one stuck plugin reconcile or stream
// could hand the renderer thousands of invalidation broadcasts a minute,
// and every one of them fanned out into refetches.
export const CLIENT_BROADCAST_COALESCE_MS = 400;
// The 56 audit caught the first version of this treating every plugin
// signal as current state. A push notification isn't state: three threads
// finishing inside one window meant the middle notification was overwritten
// before it was ever sent, and a loop's "needs you" wouldn't re-alert
// because the plugin had already recorded it as alerted. Only the channels
// below may keep just their latest payload, because each one carries a
// whole snapshot (or a bare "refetch this one thing" with nothing for a
// consumer to filter on). Everything else — notifications, automations
// {projectId, kind}, director moved, connect session-connected, tasks,
// workflows, and any channel this build doesn't know — is discrete by
// default. Getting an unknown channel wrong that way costs some socket
// messages; the other way loses events silently.
const STATE_PLUGIN_SIGNAL_CHANNELS: ReadonlySet<string> = new Set([
  "accounts:accounts-changed",
  "auto-compact:config.changed",
  "computer-use:active-changed",
  "connect:connect",
  "director:changed",
  "github:data-changed",
  "organization:state",
  "provider-usage:usage-updated",
  "shared-projects:state",
  "skill-cleanup:state.changed",
  "theme-preview:theme-preview:changed",
  "wallpaper:changed",
]);
/** Discrete signals go out in order at this rate per plugin+channel. An
 *  ordinary burst fits inside one window and isn't delayed at all; a
 *  spinning emitter gets 80 messages a second, not thousands. */
export const DISCRETE_PLUGIN_SIGNALS_PER_WINDOW = 32;
/** The queue behind that rate. Past this, something is emitting far faster
 *  than any consumer could use, so the oldest queued signal drops and the
 *  drop is counted — bounding a flood and never losing an event can't both
 *  hold for a sustained flood, and a counted drop beats a silent overwrite. */
export const DISCRETE_PLUGIN_SIGNAL_QUEUE_MAX = 512;
const LIST_RELEVANT_THREAD_EVENT_TYPES: ReadonlySet<ThreadEventType> =
  new Set<ThreadEventType>(["client/turn/requested", "turn/completed"]);

interface HubSocket {
  close(code?: number, reason?: string): void;
  raw?: { bufferedAmount: number };
  send(data: string): void;
}

interface TerminalSocketSendQueue {
  bytes: number;
  payloads: string[];
  timeout: ReturnType<typeof setTimeout> | null;
}

export type ServerChangedMessage =
  | (Extract<
      ChangedMessage,
      { entity: "thread" | "project" | "environment" | "host" }
    > & { id: string })
  | Extract<ChangedMessage, { entity: "system" }>;

type ChangedMessageListener = (message: ServerChangedMessage) => void;

interface CoalesceSlot<T> {
  pending: T | null;
  timer: ReturnType<typeof setTimeout>;
}

export interface HubBroadcastCount {
  /** Messages handed to the hub, before coalescing. */
  received: number;
  /** Messages actually written to client sockets. */
  sent: number;
  /** Discrete signals dropped because a channel's queue was full. */
  dropped?: number;
}

interface DiscretePluginSignalSlot {
  queue: string[];
  queued: Set<string>;
  sentThisWindow: Set<string>;
  sentCount: number;
  timer: ReturnType<typeof setTimeout> | null;
}

interface PendingThreadListEventsAppended {
  eventTypes: Set<ThreadEventType>;
  merged: boolean;
  timeout: ReturnType<typeof setTimeout>;
}

type ThreadChangedMessage = Extract<ServerChangedMessage, { entity: "thread" }>;

function isThreadListRelevantChange(
  message: Pick<ThreadChangedMessage, "changes" | "metadata">,
): boolean {
  if (message.changes.some((change) => change !== "events-appended")) {
    return true;
  }
  const metadata = message.metadata;
  if (metadata === undefined) {
    return false;
  }
  return (
    metadata.backgroundActivityChanged === true ||
    metadata.hasPendingInteraction !== undefined ||
    metadata.projectId !== undefined ||
    (metadata.eventTypes?.some((eventType) =>
      LIST_RELEVANT_THREAD_EVENT_TYPES.has(eventType),
    ) ??
      false)
  );
}

function subscriptionKeysForMessage(message: ServerChangedMessage): string[] {
  switch (message.entity) {
    case "thread":
      return [
        subscriptionKey({ kind: "thread-list" }),
        subscriptionKey({ kind: "thread-detail", threadId: message.id }),
      ];
    case "project":
      return [
        subscriptionKey({ kind: "project-list" }),
        subscriptionKey({ kind: "project-detail", projectId: message.id }),
      ];
    case "environment":
      return [
        subscriptionKey({ kind: "environment-list" }),
        subscriptionKey({
          kind: "environment-detail",
          environmentId: message.id,
        }),
      ];
    case "host":
      return [
        subscriptionKey({ kind: "host-list" }),
        subscriptionKey({ kind: "host-detail", hostId: message.id }),
      ];
    case "system":
      return [subscriptionKey({ kind: "system" })];
  }
}

/** The telemetry key for one changed message: one key per message, with its
 *  changes joined, so the per-type counts always sum to the message total. */
export function changedBroadcastKey(message: ServerChangedMessage): string {
  return `changed:${message.entity}:${[...message.changes].sort().join(",")}`;
}

function mergeChangedMessages(
  pending: ServerChangedMessage,
  next: ServerChangedMessage,
): ServerChangedMessage {
  // Same entity and id by construction (the coalesce key carries both).
  // Changes union; the newest metadata wins field by field, because a
  // status patch describes the thread as it stands now, not as it stood
  // when the window opened.
  const changes = [...new Set([...pending.changes, ...next.changes])];
  const pendingMetadata =
    "metadata" in pending ? pending.metadata : undefined;
  const nextMetadata = "metadata" in next ? next.metadata : undefined;
  const metadata =
    pendingMetadata || nextMetadata
      ? { ...pendingMetadata, ...nextMetadata }
      : undefined;
  return {
    ...next,
    changes,
    ...(metadata ? { metadata } : {}),
  } as ServerChangedMessage;
}

function serializeServerMessage(message: ServerChangedMessage): string | null {
  const parseResult = serverMessageSchema.safeParse(message);
  if (!parseResult.success) {
    console.error("Skipping invalid realtime broadcast", parseResult.error);
    return null;
  }
  return JSON.stringify(parseResult.data);
}

type SessionTimers = Map<string, ReturnType<typeof setTimeout>>;
const HOST_DISCONNECT_DEADLINE_KINDS = ["setup", "work"] as const;
type HostDisconnectDeadlineKind =
  (typeof HOST_DISCONNECT_DEADLINE_KINDS)[number];

function cancelTimer(timers: SessionTimers, sessionId: string): void {
  const timeout = timers.get(sessionId);
  if (!timeout) {
    return;
  }
  clearTimeout(timeout);
  timers.delete(sessionId);
}

function scheduleTimer(
  timers: SessionTimers,
  sessionId: string,
  delayMs: number,
  callback: () => void,
): void {
  cancelTimer(timers, sessionId);
  const timeout = setTimeout(() => {
    timers.delete(sessionId);
    callback();
  }, delayMs);
  timers.set(sessionId, timeout);
}

interface ThreadEventWaiter {
  resolve: (notified: boolean) => void;
  timeout: ReturnType<typeof setTimeout>;
}

interface DaemonRegistrationWaiter {
  removeAbortListener?: () => void;
  resolve: (registered: boolean) => void;
  timeout: ReturnType<typeof setTimeout>;
}

interface DaemonSessionCloseWaiter {
  resolve: (closed: boolean) => void;
  timeout: ReturnType<typeof setTimeout>;
}

interface HostOnlineRpcWaiter {
  reject: (reason?: Error) => void;
  resolve: (message: HostDaemonOnlineRpcResponseMessage) => void;
  sessionId: string;
  timeout: ReturnType<typeof setTimeout>;
}

interface RecordHostOnlineRpcResponseArgs {
  message: HostDaemonOnlineRpcResponseMessage;
  sessionId: string;
}

type HostOnlineRpcResponseDisposition =
  | { handled: true }
  | { handled: false; reason: "stale" }
  | {
      expectedSessionId: string;
      handled: false;
      reason: "session_mismatch";
    };

export class HostOnlineRpcCancelledError extends Error {
  constructor() {
    super("Host RPC cancelled");
    this.name = "HostOnlineRpcCancelledError";
  }
}

export class HostOnlineRpcTimeoutError extends Error {
  constructor() {
    super("Timed out waiting for host RPC response");
    this.name = "HostOnlineRpcTimeoutError";
  }
}

export class HostOnlineRpcUnavailableError extends Error {
  constructor() {
    super("Host daemon is not connected");
    this.name = "HostOnlineRpcUnavailableError";
  }
}

interface DaemonHeartbeatState {
  leaseExpiresAt: number;
  leaseTimeoutMs: number;
  persistedAt: number;
}

export class NotificationHub implements DbNotifier {
  private readonly clientKeysBySocket = new Map<HubSocket, Set<string>>();
  private readonly clientSocketsByKey = new Map<string, Set<HubSocket>>();
  private readonly daemonSessions = new Map<
    string,
    {
      heartbeat: DaemonHeartbeatState | null;
      hostId: string;
      localApiPort: number | null;
      platform: HostPlatform;
      socket: HubSocket;
    }
  >();
  private readonly daemonSessionLocalApiPortsBySessionId = new Map<
    string,
    number | null
  >();
  private readonly daemonSessionPlatformsBySessionId = new Map<
    string,
    HostPlatform
  >();
  private readonly daemonRegistrationWaiters = new Map<
    string,
    Set<DaemonRegistrationWaiter>
  >();
  private readonly daemonSessionCloseWaiters = new Map<
    string,
    Set<DaemonSessionCloseWaiter>
  >();
  private readonly daemonSessionIdsByHost = new Map<string, string>();
  // When each host's daemon last dropped. Memory only: after a restart no
  // host counts as just dropped (#879).
  private readonly daemonDisconnectedAtByHost = new Map<string, number>();
  private readonly hostOnlineRpcWaiters = new Map<
    string,
    HostOnlineRpcWaiter
  >();
  private readonly hostProtocolUpdateRetryRequests = new Set<string>();
  private readonly changedMessageListeners = new Set<ChangedMessageListener>();
  private readonly threadWatchedListeners = new Set<(threadId: string) => void>();
  private readonly pendingDaemonDisconnects = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  // Keyed by host, not session: a session open whose socket never arrives
  // must not cancel the deadline. Only a registered socket does (#1956).
  private readonly pendingHostDisconnectDeadlines = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  // Setup deadlines that already fired in this outage; not started again in
  // it. A running-turn deadline re-arms, since a reopen can revive a turn.
  private readonly firedHostDisconnectDeadlines = new Set<string>();
  private readonly terminalClientSocketsById = new Map<
    string,
    Set<HubSocket>
  >();
  private readonly terminalSocketSendQueues = new Map<
    HubSocket,
    TerminalSocketSendQueue
  >();
  private readonly terminalIdsByClientSocket = new Map<
    HubSocket,
    Set<string>
  >();
  private readonly terminalResizeOwnerById = new Map<string, HubSocket>();
  private readonly threadEventWaiters = new Map<
    string,
    Set<ThreadEventWaiter>
  >();
  private readonly pendingThreadListEventsAppendedByThread = new Map<
    string,
    PendingThreadListEventsAppended
  >();
  private readonly coalescedChangedByKey = new Map<
    string,
    CoalesceSlot<ServerChangedMessage>
  >();
  private readonly coalescedPluginSignalByKey = new Map<
    string,
    CoalesceSlot<string>
  >();
  private readonly discretePluginSignalByKey = new Map<
    string,
    DiscretePluginSignalSlot
  >();
  private readonly broadcastCounts = new Map<string, HubBroadcastCount>();

  /** Build 56: per-type broadcast counts since the last take, so the perf
   *  log can name which emitter was loud instead of reporting one total. */
  takeBroadcastCounts(): Record<string, HubBroadcastCount> {
    const counts = Object.fromEntries(this.broadcastCounts);
    this.broadcastCounts.clear();
    return counts;
  }

  private countBroadcast(key: string, field: keyof HubBroadcastCount): void {
    // Plugin ids and channels come from plugins, so the key space gets a
    // ceiling; anything past it folds into one overflow bucket.
    const bounded =
      this.broadcastCounts.has(key) || this.broadcastCounts.size < 128
        ? key.slice(0, 160)
        : "other";
    const entry = this.broadcastCounts.get(bounded) ?? { received: 0, sent: 0 };
    entry[field] = (entry[field] ?? 0) + 1;
    this.broadcastCounts.set(bounded, entry);
  }

  registerClient(socket: HubSocket): void {
    if (!this.clientKeysBySocket.has(socket)) {
      this.clientKeysBySocket.set(socket, new Set());
    }
  }

  unregisterClient(socket: HubSocket): void {
    this.unregisterTerminalClientSocket(socket);
    const keys = this.clientKeysBySocket.get(socket);
    if (!keys) {
      return;
    }

    for (const key of keys) {
      const sockets = this.clientSocketsByKey.get(key);
      if (!sockets) {
        continue;
      }
      sockets.delete(socket);
      if (sockets.size === 0) {
        this.clientSocketsByKey.delete(key);
      }
    }

    this.clientKeysBySocket.delete(socket);
  }

  onChangedMessage(listener: ChangedMessageListener): () => void {
    this.changedMessageListeners.add(listener);
    return () => {
      this.changedMessageListeners.delete(listener);
    };
  }

  registerTerminalClient(terminalId: string, socket: HubSocket): void {
    const sockets =
      this.terminalClientSocketsById.get(terminalId) ?? new Set<HubSocket>();
    sockets.add(socket);
    this.terminalClientSocketsById.set(terminalId, sockets);

    const terminalIds =
      this.terminalIdsByClientSocket.get(socket) ?? new Set<string>();
    terminalIds.add(terminalId);
    this.terminalIdsByClientSocket.set(socket, terminalIds);
  }

  claimTerminalResizeOwnership(terminalId: string, socket: HubSocket): void {
    this.terminalResizeOwnerById.set(terminalId, socket);
  }

  isTerminalResizeOwner(terminalId: string, socket: HubSocket): boolean {
    return this.terminalResizeOwnerById.get(terminalId) === socket;
  }

  unregisterTerminalClient(terminalId: string, socket: HubSocket): void {
    const sockets = this.terminalClientSocketsById.get(terminalId);
    if (sockets) {
      sockets.delete(socket);
      if (sockets.size === 0) {
        this.terminalClientSocketsById.delete(terminalId);
      }
    }
    this.releaseTerminalResizeOwnership(terminalId, socket, sockets);

    const terminalIds = this.terminalIdsByClientSocket.get(socket);
    if (!terminalIds) {
      return;
    }
    terminalIds.delete(terminalId);
    if (terminalIds.size === 0) {
      this.terminalIdsByClientSocket.delete(socket);
      this.clearTerminalSocketSendQueue(socket);
    }
  }

  unregisterTerminalClientSocket(socket: HubSocket): void {
    const terminalIds = this.terminalIdsByClientSocket.get(socket);
    if (!terminalIds) {
      return;
    }

    for (const terminalId of terminalIds) {
      const sockets = this.terminalClientSocketsById.get(terminalId);
      if (!sockets) {
        continue;
      }
      sockets.delete(socket);
      if (sockets.size === 0) {
        this.terminalClientSocketsById.delete(terminalId);
      }
      this.releaseTerminalResizeOwnership(terminalId, socket, sockets);
    }

    this.terminalIdsByClientSocket.delete(socket);
    this.clearTerminalSocketSendQueue(socket);
  }

  private releaseTerminalResizeOwnership(
    terminalId: string,
    socket: HubSocket,
    sockets: Set<HubSocket> | undefined,
  ): void {
    if (this.terminalResizeOwnerById.get(terminalId) !== socket) {
      return;
    }
    let replacement: HubSocket | undefined;
    for (const candidate of sockets ?? []) {
      replacement = candidate;
    }
    if (replacement === undefined) {
      this.terminalResizeOwnerById.delete(terminalId);
    } else {
      this.terminalResizeOwnerById.set(terminalId, replacement);
    }
  }

  sendTerminalSocketMessage(
    socket: HubSocket,
    message: TerminalServerMessage,
  ): void {
    this.sendOrQueueTerminalPayload(
      socket,
      JSON.stringify(terminalServerMessageSchema.parse(message)),
    );
  }

  sendTerminalClientMessage(
    terminalId: string,
    message: TerminalServerMessage,
  ): void {
    const sockets = this.terminalClientSocketsById.get(terminalId);
    if (!sockets) {
      return;
    }

    const payload = JSON.stringify(terminalServerMessageSchema.parse(message));
    for (const socket of [...sockets]) {
      this.sendOrQueueTerminalPayload(socket, payload);
    }
  }

  private sendOrQueueTerminalPayload(socket: HubSocket, payload: string): void {
    const existingQueue = this.terminalSocketSendQueues.get(socket);
    if (
      !existingQueue &&
      (socket.raw?.bufferedAmount ?? 0) <= TERMINAL_SOCKET_HIGH_WATER_BYTES
    ) {
      try {
        socket.send(payload);
        return;
      } catch {
        this.dropTerminalSocket(socket, "terminal-send-failed");
        return;
      }
    }

    const queue = existingQueue ?? {
      bytes: 0,
      payloads: [],
      timeout: null,
    };
    const payloadBytes = Buffer.byteLength(payload, "utf8");
    if (queue.bytes + payloadBytes > TERMINAL_SOCKET_MAX_QUEUE_BYTES) {
      this.dropTerminalSocket(socket, "terminal-backpressure");
      return;
    }
    queue.payloads.push(payload);
    queue.bytes += payloadBytes;
    this.terminalSocketSendQueues.set(socket, queue);
    this.scheduleTerminalSocketDrain(socket, queue);
  }

  private scheduleTerminalSocketDrain(
    socket: HubSocket,
    queue: TerminalSocketSendQueue,
  ): void {
    if (queue.timeout !== null) {
      return;
    }
    queue.timeout = setTimeout(() => {
      queue.timeout = null;
      this.flushTerminalSocketQueue(socket, queue);
    }, TERMINAL_SOCKET_DRAIN_POLL_MS);
  }

  private flushTerminalSocketQueue(
    socket: HubSocket,
    queue: TerminalSocketSendQueue,
  ): void {
    if (this.terminalSocketSendQueues.get(socket) !== queue) {
      return;
    }
    while (
      queue.payloads.length > 0 &&
      (socket.raw?.bufferedAmount ?? 0) <= TERMINAL_SOCKET_HIGH_WATER_BYTES
    ) {
      const payload = queue.payloads[0];
      if (payload === undefined) {
        break;
      }
      try {
        socket.send(payload);
      } catch {
        this.dropTerminalSocket(socket, "terminal-send-failed");
        return;
      }
      queue.payloads.shift();
      queue.bytes -= Buffer.byteLength(payload, "utf8");
    }
    if (queue.payloads.length === 0) {
      this.clearTerminalSocketSendQueue(socket);
      return;
    }
    this.scheduleTerminalSocketDrain(socket, queue);
  }

  private dropTerminalSocket(socket: HubSocket, reason: string): void {
    this.unregisterTerminalClientSocket(socket);
    try {
      socket.close(1013, reason);
    } catch {}
  }

  private clearTerminalSocketSendQueue(socket: HubSocket): void {
    const queue = this.terminalSocketSendQueues.get(socket);
    if (!queue) {
      return;
    }
    if (queue.timeout !== null) {
      clearTimeout(queue.timeout);
    }
    this.terminalSocketSendQueues.delete(socket);
  }

  onThreadWatched(listener: (threadId: string) => void): () => void {
    this.threadWatchedListeners.add(listener);
    return () => {
      this.threadWatchedListeners.delete(listener);
    };
  }

  subscribe(socket: HubSocket, target: RealtimeSubscriptionTarget): void {
    this.registerClient(socket);
    const key = subscriptionKey(target);
    this.clientKeysBySocket.get(socket)?.add(key);

    const existing = this.clientSocketsByKey.get(key);
    const firstWatcher = existing === undefined;
    const sockets = existing ?? new Set<HubSocket>();
    sockets.add(socket);
    this.clientSocketsByKey.set(key, sockets);
    if (firstWatcher && target.kind === "thread-detail") {
      for (const listener of this.threadWatchedListeners) {
        listener(target.threadId);
      }
    }
  }

  /** Whether a thread is open on a screen here, so its Cloud stream runs (#237). */
  watching(threadId: string): boolean {
    return this.clientSocketsByKey.has(subscriptionKey({ kind: "thread-detail", threadId }));
  }

  unsubscribe(socket: HubSocket, target: RealtimeSubscriptionTarget): void {
    const key = subscriptionKey(target);
    this.clientKeysBySocket.get(socket)?.delete(key);

    const sockets = this.clientSocketsByKey.get(key);
    if (!sockets) {
      return;
    }
    sockets.delete(socket);
    if (sockets.size === 0) {
      this.clientSocketsByKey.delete(key);
    }
  }

  recordDaemonSessionPlatform(sessionId: string, platform: HostPlatform): void {
    this.daemonSessionPlatformsBySessionId.set(sessionId, platform);
  }

  recordDaemonSessionLocalApiPort(
    sessionId: string,
    localApiPort: number | null,
  ): void {
    this.daemonSessionLocalApiPortsBySessionId.set(sessionId, localApiPort);
  }

  registerDaemon(sessionId: string, hostId: string, socket: HubSocket): void {
    this.cancelPendingDaemonDisconnect(sessionId);
    const existingSessionId = this.daemonSessionIdsByHost.get(hostId);
    if (existingSessionId && existingSessionId !== sessionId) {
      this.cancelPendingDaemonDisconnect(existingSessionId);
      this.unregisterDaemon(existingSessionId);
    }
    for (const kind of HOST_DISCONNECT_DEADLINE_KINDS) {
      cancelTimer(this.pendingHostDisconnectDeadlines, `${kind}:${hostId}`);
      this.firedHostDisconnectDeadlines.delete(`${kind}:${hostId}`);
    }
    this.daemonSessions.set(sessionId, {
      heartbeat: null,
      hostId,
      localApiPort:
        this.daemonSessionLocalApiPortsBySessionId.get(sessionId) ?? null,
      platform:
        this.daemonSessionPlatformsBySessionId.get(sessionId) ?? "unknown",
      socket,
    });
    this.daemonDisconnectedAtByHost.delete(hostId);
    this.daemonSessionIdsByHost.set(hostId, sessionId);
    this.resolveDaemonRegistrationWaiters(hostId);
    this.notifyHost(hostId, ["host-connected"]);
  }

  unregisterDaemon(sessionId: string): void {
    const entry = this.daemonSessions.get(sessionId);
    if (!entry) {
      return;
    }
    this.daemonSessions.delete(sessionId);
    this.daemonSessionLocalApiPortsBySessionId.delete(sessionId);
    this.daemonSessionPlatformsBySessionId.delete(sessionId);
    this.rejectHostOnlineRpcWaitersForSession(sessionId);
    if (this.daemonSessionIdsByHost.get(entry.hostId) === sessionId) {
      this.daemonSessionIdsByHost.delete(entry.hostId);
      this.daemonDisconnectedAtByHost.set(entry.hostId, Date.now());
    }
    const waiters = this.daemonSessionCloseWaiters.get(sessionId);
    if (waiters !== undefined) {
      this.daemonSessionCloseWaiters.delete(sessionId);
      for (const waiter of waiters) {
        clearTimeout(waiter.timeout);
        waiter.resolve(true);
      }
    }
  }

  hasDaemonForHost(hostId: string): boolean {
    const sessionId = this.daemonSessionIdsByHost.get(hostId);
    return sessionId !== undefined && this.daemonSessions.has(sessionId);
  }

  getDaemonDisconnectedAt(hostId: string): number | null {
    return this.daemonDisconnectedAtByHost.get(hostId) ?? null;
  }

  getDaemonSessionIdForHost(hostId: string): string | null {
    const sessionId = this.daemonSessionIdsByHost.get(hostId);
    if (!sessionId || !this.daemonSessions.has(sessionId)) {
      return null;
    }
    return sessionId;
  }

  getDaemonPlatformForHost(hostId: string): HostPlatform | null {
    const sessionId = this.daemonSessionIdsByHost.get(hostId);
    if (!sessionId) {
      return null;
    }
    return this.daemonSessions.get(sessionId)?.platform ?? null;
  }

  getDaemonHeartbeat(
    sessionId: string,
    hostId: string,
  ): DaemonHeartbeatState | null {
    const entry = this.daemonSessions.get(sessionId);
    return entry?.hostId === hostId ? entry.heartbeat : null;
  }

  recordDaemonHeartbeat(
    sessionId: string,
    heartbeat: DaemonHeartbeatState,
  ): void {
    const entry = this.daemonSessions.get(sessionId);
    if (entry) {
      entry.heartbeat = heartbeat;
    }
  }

  getEffectiveDaemonLeaseExpiresAt(
    sessionId: string,
    dbLeaseExpiresAt: number,
  ): number {
    const cached =
      this.daemonSessions.get(sessionId)?.heartbeat?.leaseExpiresAt;
    return cached !== undefined && cached > dbLeaseExpiresAt
      ? cached
      : dbLeaseExpiresAt;
  }

  listDaemonLocalApiPorts(): number[] {
    const ports = new Set<number>();
    for (const session of this.daemonSessions.values()) {
      if (session.localApiPort !== null) {
        ports.add(session.localApiPort);
      }
    }
    return [...ports].sort((left, right) => left - right);
  }

  listConnectedHostIds(): string[] {
    return [...this.daemonSessionIdsByHost.keys()];
  }

  async waitForDaemonForHost(
    hostId: string,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<boolean> {
    if (signal?.aborted) {
      return false;
    }
    if (this.hasDaemonForHost(hostId)) {
      return true;
    }

    return new Promise<boolean>((resolve) => {
      const waiter: DaemonRegistrationWaiter = {
        resolve,
        timeout: setTimeout(() => {
          this.deleteDaemonRegistrationWaiter(hostId, waiter);
          resolve(false);
        }, timeoutMs),
      };
      if (signal) {
        const onAbort = () => {
          this.deleteDaemonRegistrationWaiter(hostId, waiter);
          resolve(false);
        };
        signal.addEventListener("abort", onAbort, { once: true });
        waiter.removeAbortListener = () => {
          signal.removeEventListener("abort", onAbort);
        };
      }
      const waiters =
        this.daemonRegistrationWaiters.get(hostId) ??
        new Set<DaemonRegistrationWaiter>();
      waiters.add(waiter);
      this.daemonRegistrationWaiters.set(hostId, waiters);
    });
  }

  async waitForDaemonSessionClose(
    sessionId: string,
    timeoutMs: number,
  ): Promise<boolean> {
    if (!this.daemonSessions.has(sessionId)) {
      return true;
    }
    return new Promise<boolean>((resolve) => {
      const waiter: DaemonSessionCloseWaiter = {
        resolve,
        timeout: setTimeout(() => {
          const waiters = this.daemonSessionCloseWaiters.get(sessionId);
          waiters?.delete(waiter);
          if (waiters?.size === 0) {
            this.daemonSessionCloseWaiters.delete(sessionId);
          }
          resolve(false);
        }, timeoutMs),
      };
      const waiters =
        this.daemonSessionCloseWaiters.get(sessionId) ??
        new Set<DaemonSessionCloseWaiter>();
      waiters.add(waiter);
      this.daemonSessionCloseWaiters.set(sessionId, waiters);
    });
  }

  requestDaemonShutdown(sessionId: string): boolean {
    const entry = this.daemonSessions.get(sessionId);
    if (entry === undefined) {
      return false;
    }
    entry.socket.send(JSON.stringify({ type: "machine.shutdown" }));
    return true;
  }

  closeDaemonSession(
    sessionId: string,
    reason: HostDaemonSessionCloseReason,
  ): void {
    const entry = this.daemonSessions.get(sessionId);
    if (entry) {
      entry.socket.send(JSON.stringify({ type: "session-close", reason }));
    }
    this.closeDaemonSessionSocket(sessionId, reason);
  }

  closeDaemonSessionSocket(
    sessionId: string,
    reason: HostDaemonSessionCloseReason,
  ): void {
    this.cancelPendingDaemonDisconnect(sessionId);
    const entry = this.daemonSessions.get(sessionId);
    if (!entry) {
      return;
    }
    entry.socket.close(1000, reason);
    this.unregisterDaemon(sessionId);
  }

  scheduleDaemonDisconnect(
    sessionId: string,
    delayMs: number,
    callback: () => void,
  ): void {
    scheduleTimer(this.pendingDaemonDisconnects, sessionId, delayMs, callback);
  }

  /** Keeps a running deadline; only a registered socket cancels it. */
  scheduleHostDisconnectDeadline(
    hostId: string,
    kind: HostDisconnectDeadlineKind,
    delayMs: number,
    callback: () => void,
  ): void {
    const key = `${kind}:${hostId}`;
    if (
      this.pendingHostDisconnectDeadlines.has(key) ||
      this.firedHostDisconnectDeadlines.has(key)
    )
      return;
    scheduleTimer(this.pendingHostDisconnectDeadlines, key, delayMs, () => {
      if (kind === "setup") this.firedHostDisconnectDeadlines.add(key);
      callback();
    });
  }

  cancelPendingDaemonDisconnect(sessionId: string): void {
    cancelTimer(this.pendingDaemonDisconnects, sessionId);
  }

  requestHostOnlineRpc(args: {
    hostId: string;
    message: HostDaemonOnlineRpcRequestMessage;
    onSent?: (sessionId: string) => void;
    signal?: AbortSignal;
    timeoutMs: number;
  }): Promise<HostDaemonOnlineRpcResponseMessage> {
    if (args.signal?.aborted) {
      return Promise.reject(new HostOnlineRpcCancelledError());
    }
    const sessionId = this.daemonSessionIdsByHost.get(args.hostId);
    if (!sessionId) {
      return Promise.reject(new HostOnlineRpcUnavailableError());
    }
    const session = this.daemonSessions.get(sessionId);
    if (!session) {
      return Promise.reject(new HostOnlineRpcUnavailableError());
    }

    return new Promise<HostDaemonOnlineRpcResponseMessage>(
      (resolve, reject) => {
        const waiter: HostOnlineRpcWaiter = {
          reject,
          resolve,
          sessionId,
          timeout: setTimeout(() => {
            this.deleteHostOnlineRpcWaiter(args.message.requestId, waiter);
            reject(new HostOnlineRpcTimeoutError());
          }, args.timeoutMs),
        };
        this.hostOnlineRpcWaiters.set(args.message.requestId, waiter);
        try {
          session.socket.send(JSON.stringify(args.message));
        } catch (error) {
          this.deleteHostOnlineRpcWaiter(args.message.requestId, waiter);
          reject(error instanceof Error ? error : new Error(String(error)));
          return;
        }
        args.onSent?.(sessionId);
      },
    );
  }

  /** Waits for a reply to a request already sent, without sending it again. */
  waitForHostOnlineRpcReply(args: {
    sessionId: string;
    requestId: string;
    signal: AbortSignal;
    timeoutMs: number;
  }): Promise<HostDaemonOnlineRpcResponseMessage> {
    if (!this.daemonSessions.has(args.sessionId))
      return Promise.reject(new HostOnlineRpcUnavailableError());
    return new Promise((resolve, reject) => {
      const waiter: HostOnlineRpcWaiter = {
        reject,
        resolve,
        sessionId: args.sessionId,
        timeout: setTimeout(() => {
          this.deleteHostOnlineRpcWaiter(args.requestId, waiter);
          reject(new HostOnlineRpcTimeoutError());
        }, args.timeoutMs),
      };
      this.hostOnlineRpcWaiters.set(args.requestId, waiter);
      args.signal.addEventListener(
        "abort",
        () => {
          this.deleteHostOnlineRpcWaiter(args.requestId, waiter);
          reject(new HostOnlineRpcCancelledError());
        },
        { once: true },
      );
    });
  }

  recordHostOnlineRpcResponse(
    args: RecordHostOnlineRpcResponseArgs,
  ): HostOnlineRpcResponseDisposition {
    const waiter = this.hostOnlineRpcWaiters.get(args.message.requestId);
    if (!waiter) {
      return { handled: false, reason: "stale" };
    }
    if (waiter.sessionId !== args.sessionId) {
      return {
        expectedSessionId: waiter.sessionId,
        handled: false,
        reason: "session_mismatch",
      };
    }
    this.deleteHostOnlineRpcWaiter(args.message.requestId, waiter);
    waiter.resolve(args.message);
    return { handled: true };
  }

  registerThreadEventWaiter(
    threadId: string,
    timeoutMs: number,
  ): { promise: Promise<boolean>; cancel: () => void } {
    let waiter: ThreadEventWaiter;
    const promise = new Promise<boolean>((resolve) => {
      waiter = {
        resolve: (notified) => resolve(notified),
        timeout: setTimeout(() => {
          this.deleteThreadEventWaiter(threadId, waiter);
          resolve(false);
        }, timeoutMs),
      };
      const waiters =
        this.threadEventWaiters.get(threadId) ?? new Set<ThreadEventWaiter>();
      waiters.add(waiter);
      this.threadEventWaiters.set(threadId, waiters);
    });
    const cancel = () => {
      this.deleteThreadEventWaiter(threadId, waiter!);
    };
    return { promise, cancel };
  }

  private readonly threadListeners = new Set<
    (threadId: string, changes: ThreadChangeKind[]) => void
  >();
  /** Server-side services hear thread changes too. Returns the unsubscribe function. */
  onThreadChanged(
    listener: (threadId: string, changes: ThreadChangeKind[]) => void,
  ): () => void {
    this.threadListeners.add(listener);
    return () => this.threadListeners.delete(listener);
  }

  notifyThread(
    threadId: string,
    changes: ThreadChangeKind[],
    metadata?: ThreadChangeMetadata,
  ): void {
    if (
      changes.includes("events-appended") ||
      changes.includes("execution-options-changed")
    ) {
      emitPluginThreadEvents(threadId);
    }
    for (const listener of this.threadListeners) listener(threadId, changes);
    const message: ThreadChangedMessage = {
      type: "changed",
      entity: "thread",
      id: threadId,
      ...(metadata ? { metadata } : {}),
      changes,
    };
    if (isThreadListRelevantChange(message)) {
      // A pure status/queue patch describes the thread as it stands, so
      // the newest one inside a window is the only one worth sending.
      // Anything carrying events or metadata changes goes at once, after
      // flushing an older held status so the renderer never applies a
      // stale patch on top of fresher news.
      const statusOnly = changes.every(
        (change) => change === "status-changed" || change === "queue-changed",
      );
      if (!statusOnly) this.flushCoalescedChanged(`thread-status:${threadId}`);
      this.notifyClients(
        message,
        statusOnly ? `thread-status:${threadId}` : undefined,
      );
    } else {
      this.notifyThreadEventsAppendedCoalesced(threadId, message);
    }

    const threadEventWaiters = this.threadEventWaiters.get(threadId);
    if (threadEventWaiters) {
      for (const waiter of threadEventWaiters) {
        clearTimeout(waiter.timeout);
        waiter.resolve(true);
      }
      this.threadEventWaiters.delete(threadId);
    }
  }

  notifyThreadPaneAction(
    thread: { projectId: string; threadId: string },
    action: ThreadPaneAction,
  ): number {
    this.countBroadcast("thread-pane-action", "received");
    this.countBroadcast("thread-pane-action", "sent");
    return this.broadcastToAllClients(
      JSON.stringify(
        threadPaneActionSignalSchema.parse({
          type: "thread-pane-action",
          projectId: thread.projectId,
          threadId: thread.threadId,
          action,
        }),
      ),
    );
  }

  notifyPluginSignal(
    pluginId: string,
    channel: string,
    payload: unknown,
  ): number {
    const key = `plugin-signal:${pluginId}:${channel}`;
    this.countBroadcast(key, "received");
    const payloadText = JSON.stringify(
      pluginSignalSchema.parse({
        type: "plugin-signal",
        pluginId,
        channel,
        payload,
      }),
    );
    if (!STATE_PLUGIN_SIGNAL_CHANNELS.has(`${pluginId}:${channel}`)) {
      return this.notifyDiscretePluginSignal(key, payloadText);
    }
    // A state channel carries the plugin's current state (the computer-use
    // active list is the busy one), so inside a window only the latest
    // survives. The first signal in a quiet period still goes at once and
    // reports its real delivery count; a held one reports 0, because
    // nothing was written for it yet.
    const slot = this.coalescedPluginSignalByKey.get(key);
    if (slot) {
      slot.pending = payloadText;
      return 0;
    }
    this.openCoalesceWindow(this.coalescedPluginSignalByKey, key, (held) => {
      this.countBroadcast(key, "sent");
      this.broadcastToAllClients(held);
    });
    this.countBroadcast(key, "sent");
    return this.broadcastToAllClients(payloadText);
  }

  /** Discrete plugin events: every distinct payload is delivered, in
   *  order, at a bounded rate. An exact repeat inside the same window is
   *  the one thing that collapses — {projectId, kind} said twice asks for
   *  the same refetch, while a notification carries its own UUID and a
   *  different project, thread or device is a different payload. */
  private notifyDiscretePluginSignal(key: string, payloadText: string): number {
    let slot = this.discretePluginSignalByKey.get(key);
    if (!slot) {
      slot = { queue: [], queued: new Set(), sentThisWindow: new Set(), sentCount: 0, timer: null };
      this.discretePluginSignalByKey.set(key, slot);
      this.scheduleDiscretePluginSignalWindow(key, slot);
    }
    if (slot.sentThisWindow.has(payloadText) || slot.queued.has(payloadText)) return 0;
    if (slot.queue.length === 0 && slot.sentCount < DISCRETE_PLUGIN_SIGNALS_PER_WINDOW) {
      slot.sentThisWindow.add(payloadText);
      slot.sentCount += 1;
      this.countBroadcast(key, "sent");
      return this.broadcastToAllClients(payloadText);
    }
    if (slot.queue.length >= DISCRETE_PLUGIN_SIGNAL_QUEUE_MAX) {
      const dropped = slot.queue.shift();
      if (dropped !== undefined) slot.queued.delete(dropped);
      this.countBroadcast(key, "dropped");
    }
    slot.queue.push(payloadText);
    slot.queued.add(payloadText);
    return 0;
  }

  private scheduleDiscretePluginSignalWindow(
    key: string,
    slot: DiscretePluginSignalSlot,
  ): void {
    slot.timer = setTimeout(() => {
      slot.timer = null;
      slot.sentThisWindow.clear();
      slot.sentCount = 0;
      while (slot.queue.length > 0 && slot.sentCount < DISCRETE_PLUGIN_SIGNALS_PER_WINDOW) {
        const payloadText = slot.queue.shift()!;
        slot.queued.delete(payloadText);
        slot.sentThisWindow.add(payloadText);
        slot.sentCount += 1;
        this.countBroadcast(key, "sent");
        this.broadcastToAllClients(payloadText);
      }
      // A window that sent nothing ends the episode. One that sent keeps
      // its budget, so a drain can't be followed by a fresh burst at the seam.
      if (slot.sentCount === 0 && slot.queue.length === 0) {
        this.discretePluginSignalByKey.delete(key);
        return;
      }
      this.scheduleDiscretePluginSignalWindow(key, slot);
    }, CLIENT_BROADCAST_COALESCE_MS);
    slot.timer.unref?.();
  }

  /** Opens the fixed trailing window after a send. When it closes, a held
   *  message goes out and opens the next window, so a continuous emitter
   *  produces one message per window and never a burst at the seam. */
  private openCoalesceWindow<T>(
    slots: Map<string, CoalesceSlot<T>>,
    key: string,
    send: (held: T) => void,
  ): void {
    const slot: CoalesceSlot<T> = {
      pending: null,
      timer: setTimeout(() => {
        slots.delete(key);
        if (slot.pending === null) return;
        const held = slot.pending;
        this.openCoalesceWindow(slots, key, send);
        send(held);
      }, CLIENT_BROADCAST_COALESCE_MS),
    };
    slot.timer.unref?.();
    slots.set(key, slot);
  }

  private flushCoalescedChanged(key: string): void {
    const slot = this.coalescedChangedByKey.get(key);
    if (!slot || slot.pending === null) return;
    const held = slot.pending;
    slot.pending = null;
    this.sendChangedToClients(held);
  }

  private broadcastToAllClients(payload: string): number {
    let delivered = 0;
    for (const socket of this.clientKeysBySocket.keys()) {
      socket.send(payload);
      delivered += 1;
    }
    return delivered;
  }

  notifyProject(projectId: string, changes: ProjectChangeKind[]): void {
    this.notifyClients({
      type: "changed",
      entity: "project",
      id: projectId,
      changes,
    });
  }

  notifyEnvironment(
    environmentId: string,
    changes: EnvironmentChangeKind[],
  ): void {
    this.notifyClients(
      {
        type: "changed",
        entity: "environment",
        id: environmentId,
        changes,
      },
      `environment:${environmentId}`,
    );
  }

  notifyHost(hostId: string, changes: HostChangeKind[]): void {
    this.notifyClients(
      { type: "changed", entity: "host", id: hostId, changes },
      `host:${hostId}`,
    );
  }

  requestHostProtocolUpdateRetry(hostId: string): void {
    this.hostProtocolUpdateRetryRequests.add(hostId);
  }

  takeHostProtocolUpdateRetry(hostId: string): boolean {
    if (!this.hostProtocolUpdateRetryRequests.has(hostId)) {
      return false;
    }
    this.hostProtocolUpdateRetryRequests.delete(hostId);
    return true;
  }

  notifySystem(changes: SystemChangeKind[]): void {
    this.notifyClients({ type: "changed", entity: "system", changes }, "system");
  }

  private deleteThreadEventWaiter(
    threadId: string,
    waiter: ThreadEventWaiter,
  ): void {
    const waiters = this.threadEventWaiters.get(threadId);
    if (!waiters) {
      return;
    }
    clearTimeout(waiter.timeout);
    waiters.delete(waiter);
    if (waiters.size === 0) {
      this.threadEventWaiters.delete(threadId);
    }
  }

  private deleteHostOnlineRpcWaiter(
    requestId: string,
    waiter: HostOnlineRpcWaiter,
  ): void {
    clearTimeout(waiter.timeout);
    if (this.hostOnlineRpcWaiters.get(requestId) === waiter) {
      this.hostOnlineRpcWaiters.delete(requestId);
    }
  }

  private rejectHostOnlineRpcWaitersForSession(sessionId: string): void {
    for (const [requestId, waiter] of this.hostOnlineRpcWaiters) {
      if (waiter.sessionId !== sessionId) {
        continue;
      }
      this.deleteHostOnlineRpcWaiter(requestId, waiter);
      waiter.reject(new HostOnlineRpcUnavailableError());
    }
  }

  private deleteDaemonRegistrationWaiter(
    hostId: string,
    waiter: DaemonRegistrationWaiter,
  ): void {
    clearTimeout(waiter.timeout);
    waiter.removeAbortListener?.();
    const waiters = this.daemonRegistrationWaiters.get(hostId);
    if (!waiters) {
      return;
    }
    waiters.delete(waiter);
    if (waiters.size === 0) {
      this.daemonRegistrationWaiters.delete(hostId);
    }
  }

  private resolveDaemonRegistrationWaiters(hostId: string): void {
    const waiters = this.daemonRegistrationWaiters.get(hostId);
    if (!waiters) {
      return;
    }
    for (const waiter of waiters) {
      clearTimeout(waiter.timeout);
      waiter.removeAbortListener?.();
      waiter.resolve(true);
    }
    this.daemonRegistrationWaiters.delete(hostId);
  }

  private notifyThreadEventsAppendedCoalesced(
    threadId: string,
    message: ThreadChangedMessage,
  ): void {
    this.countBroadcast(changedBroadcastKey(message), "received");
    const payload = serializeServerMessage(message);
    if (payload === null) {
      return;
    }
    this.countBroadcast(changedBroadcastKey(message), "sent");
    const detailSockets = this.clientSocketsByKey.get(
      subscriptionKey({ kind: "thread-detail", threadId }),
    );
    if (detailSockets) {
      this.notifyClientsByKeySet(detailSockets, payload);
    }
    this.notifyChangedMessageListeners(message);

    const eventTypes = message.metadata?.eventTypes ?? [];
    const pending = this.pendingThreadListEventsAppendedByThread.get(threadId);
    if (pending) {
      for (const eventType of eventTypes) {
        pending.eventTypes.add(eventType);
      }
      pending.merged = true;
      return;
    }

    this.notifyThreadListOnlySockets(threadId, payload);
    const timeout = setTimeout(() => {
      this.flushPendingThreadListEventsAppended(threadId);
    }, THREAD_LIST_EVENTS_APPENDED_COALESCE_MS);
    timeout.unref?.();
    this.pendingThreadListEventsAppendedByThread.set(threadId, {
      eventTypes: new Set(eventTypes),
      merged: false,
      timeout,
    });
  }

  private flushPendingThreadListEventsAppended(threadId: string): void {
    const pending = this.pendingThreadListEventsAppendedByThread.get(threadId);
    if (!pending) {
      return;
    }
    this.pendingThreadListEventsAppendedByThread.delete(threadId);
    if (!pending.merged) {
      return;
    }
    const message: ThreadChangedMessage = {
      type: "changed",
      entity: "thread",
      id: threadId,
      ...(pending.eventTypes.size > 0
        ? { metadata: { eventTypes: [...pending.eventTypes] } }
        : {}),
      changes: ["events-appended"],
    };
    const payload = serializeServerMessage(message);
    if (payload === null) {
      return;
    }
    this.notifyThreadListOnlySockets(threadId, payload);
  }

  private notifyThreadListOnlySockets(threadId: string, payload: string): void {
    const listSockets = this.clientSocketsByKey.get(
      subscriptionKey({ kind: "thread-list" }),
    );
    if (!listSockets) {
      return;
    }
    const detailKey = subscriptionKey({ kind: "thread-detail", threadId });
    for (const socket of listSockets) {
      if (this.clientKeysBySocket.get(socket)?.has(detailKey)) {
        continue;
      }
      socket.send(payload);
    }
  }

  private notifyClients(
    message: ServerChangedMessage,
    coalesceKey?: string,
  ): void {
    this.countBroadcast(changedBroadcastKey(message), "received");
    // Server-side listeners hear every message at once, coalesced or not:
    // they invalidate read caches and drive sync, and a cache that stays
    // stale for a window could answer the renderer's refetch with the very
    // data the broadcast was about. Only the socket write is coalesced.
    this.notifyChangedMessageListeners(message);
    if (coalesceKey !== undefined) {
      const slot = this.coalescedChangedByKey.get(coalesceKey);
      if (slot) {
        slot.pending = slot.pending
          ? mergeChangedMessages(slot.pending, message)
          : message;
        return;
      }
      this.openCoalesceWindow(this.coalescedChangedByKey, coalesceKey, (held) =>
        this.sendChangedToClients(held),
      );
    }
    this.sendChangedToClients(message);
  }

  private sendChangedToClients(message: ServerChangedMessage): void {
    const sockets = new Set<HubSocket>();
    for (const key of subscriptionKeysForMessage(message)) {
      const specificSockets = this.clientSocketsByKey.get(key);
      if (!specificSockets) {
        continue;
      }
      for (const socket of specificSockets) {
        sockets.add(socket);
      }
    }

    const payload = serializeServerMessage(message);
    if (payload === null) {
      return;
    }
    this.countBroadcast(changedBroadcastKey(message), "sent");
    this.notifyClientsByKeySet(sockets, payload);
  }

  private notifyClientsByKeySet(
    sockets: Iterable<HubSocket>,
    payload: string,
  ): void {
    for (const socket of sockets) {
      socket.send(payload);
    }
  }

  private notifyChangedMessageListeners(message: ServerChangedMessage): void {
    for (const listener of this.changedMessageListeners) {
      listener(message);
    }
  }

  sendDaemonMessage(
    hostId: string,
    message: HostDaemonServerWsMessage,
  ): boolean {
    const sessionId = this.daemonSessionIdsByHost.get(hostId);
    if (!sessionId) {
      return false;
    }
    return this.sendDaemonSessionMessage(sessionId, message);
  }

  sendDaemonSessionMessage(
    sessionId: string,
    message: HostDaemonServerWsMessage,
  ): boolean {
    const session = this.daemonSessions.get(sessionId);
    if (!session) {
      return false;
    }
    session.socket.send(JSON.stringify(message));
    return true;
  }
}
