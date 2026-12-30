// Thin Cloudroom service facade wiring the modular Cloudroom engine:
//   host-bridge.ts -> protocol.ts -> runtime.ts ->
//   {account-auth, status-previews, transfers, children, lifecycle, queue, messaging, stream, delivery}.ts
import type { DbConnection, DbTransaction } from "@cloudroom/db";
import { archiveThread, cloudroomThreads, createThread, getPersonalProject, getThread, updateThread, type DbNotifier } from "@cloudroom/db";
import { eq } from "drizzle-orm";
import type { PromptInput, ReasoningLevel, Thread } from "@cloudroom/domain";
import type { CreateThreadRequest, EditMessageRequest, ForkThreadRequest, SendMessageRequest } from "@cloudroom/server-contract";
import type { AppDeps } from "../../types.js";
import { CloudAccountAuth } from "./account-auth.js";
import { ProjectDelete } from "./project-delete.js";
import { CloudChildren } from "./children.js";
import type { CloudroomClient, VmRun } from "./client.js";
import { readCoreSessionList, withoutAppThreadGates } from "./core-purge-sync.js";
import { CoreThreadSync } from "./core-sync.js";
import { CloudDelivery } from "./delivery.js";
import { CloudHostBridge, importedThreadIds, type CloudHostDeps } from "./host-bridge.js";
import { CloudLifecycle } from "./lifecycle.js";
import { CloudMessaging } from "./messaging.js";
import { openrouterCatalog } from "./openrouter-catalog.js";
import type { ProjectCopyJob } from "./project-copy.js";
import {
  cloudPromptLimit,
  configuredWebsite,
  HOSTED_WEBSITE,
  isCloudThread,
  promptPayload,
  requireNativeThread,
  trustedWebsite,
  type CloudroomAccount,
} from "./protocol.js";
import { CloudQueue } from "./queue.js";
import { CloudRuntime } from "./runtime.js";
import { sandboxThread, type SandboxTrigger, type SandboxWakeTrigger } from "./sandboxes.js";
import { CloudStatusPreviews } from "./status-previews.js";
import { ELSEWHERE } from "./cloud-threads.js";
import { normalizeCloudProvider } from "./events.js";
import { emitPluginThreadCreated } from "../plugins/plugin-thread-events.js";
import { binding, sessionThreads, statusOf, type Binding } from "./store.js";
import { CloudStream } from "./stream.js";
import { CloudTransfers } from "./transfers.js";

export {
  cloudPromptLimit,
  configuredWebsite,
  HOSTED_WEBSITE,
  importedThreadIds,
  isCloudThread,
  promptPayload,
  requireNativeThread,
  trustedWebsite,
  type CloudroomAccount,
};

const services = new WeakMap<DbConnection, CloudroomService>();

export function cloudroom(deps: CloudHostDeps): CloudroomService {
  let service = services.get(deps.db);
  if (!service) { service = new CloudroomService(deps); services.set(deps.db, service); }
  return service;
}

/** Where a cloud thread runs, for usage events: its own sandbox or the older shared VM. */
export function cloudExecution(deps: Pick<AppDeps, "db">, threadId: string): "cloud_sandbox" | "cloud_vm" {
  return sandboxThread(binding(deps.db, threadId)?.coreUrl ?? "") ? "cloud_sandbox" : "cloud_vm";
}

class CloudroomService {
  private readonly host: CloudHostBridge;
  private readonly rt: CloudRuntime;
  private readonly auth: CloudAccountAuth;
  private readonly statusPreviews: CloudStatusPreviews;
  private readonly transfers: CloudTransfers;
  private readonly children: CloudChildren;
  private readonly lifecycle: CloudLifecycle;
  private readonly queueEngine: CloudQueue;
  private readonly messaging: CloudMessaging;
  private readonly stream: CloudStream;
  private readonly delivery: CloudDelivery;

  readonly gpuApprovals: CloudRuntime["gpuApprovals"];
  readonly sandboxes: CloudRuntime["sandboxes"];
  readonly codexAccounts: CloudRuntime["codexAccounts"];
  readonly threadStates: CloudRuntime["threadStates"];
  readonly sync: CloudRuntime["sync"];

  constructor(deps: CloudHostDeps) {
    this.host = new CloudHostBridge(deps);
    this.rt = new CloudRuntime(this.host);
    this.gpuApprovals = this.rt.gpuApprovals;
    this.sandboxes = this.rt.sandboxes;
    this.codexAccounts = this.rt.codexAccounts;
    this.threadStates = this.rt.threadStates;
    this.sync = this.rt.sync;

    this.auth = new CloudAccountAuth(this.rt, {
      start: () => this.delivery.start(),
      stop: () => this.delivery.stop(),
      retryStart: (threadId) => this.messaging.retryStart(threadId),
    });
    this.statusPreviews = new CloudStatusPreviews(this.rt, {
      syncLogins: () => this.auth.syncLogins(),
      uploadMacConfig: () => this.auth.uploadMacConfig(),
      devProdSyncBlocked: () => this.auth.devProdSyncBlocked(),
    });
    this.transfers = new CloudTransfers(this.rt, {
      deliver: (threadId) => this.delivery.deliver(threadId),
      progress: (threadId, steps, block) => this.messaging.progress(threadId, steps, block),
    });
    this.children = new CloudChildren(this.rt, {
      deliver: (threadId) => this.delivery.deliver(threadId),
      follow: (saved, client) => this.stream.follow(saved, client),
      create: (request, awaitingCore) => this.messaging.create(request, awaitingCore),
      enqueue: (threadId, id, action, input, at) => this.queueEngine.enqueue(threadId, id, action, input, at),
      currentReasoning: (threadId, saved) => this.queueEngine.currentReasoning(threadId, saved),
    });
    this.lifecycle = new CloudLifecycle(this.rt, this.children, this.transfers, {
      start: () => this.delivery.start(),
      deliver: (threadId) => this.delivery.deliver(threadId),
      follow: (saved, client) => this.stream.follow(saved, client),
      readHistory: (threadId, again) => this.stream.readHistory(threadId, again),
      enqueue: (threadId, id, action, input, at) => this.queueEngine.enqueue(threadId, id, action, input, at),
      currentReasoning: (threadId, saved) => this.queueEngine.currentReasoning(threadId, saved),
      keyFields: (source) => this.messaging.keyFields(source),
      copyPiSetup: (client, sandbox) => this.auth.copyPiSetup(client, sandbox),
    });
    this.queueEngine = new CloudQueue(this.rt, {
      deliver: (threadId) => this.delivery.deliver(threadId),
      send: (thread, payload) => this.messaging.send(thread, payload),
      control: (threadId, action, offline) => this.messaging.control(threadId, action, offline),
    });
    this.messaging = new CloudMessaging(this.rt, this.auth, this.statusPreviews, this.children, this.lifecycle, this.queueEngine, {
      start: () => this.delivery.start(),
      deliver: (threadId) => this.delivery.deliver(threadId),
      deliverWhenAwake: (threadId) => this.delivery.deliverWhenAwake(threadId),
      asleep: (threadId) => this.stream.asleep(threadId),
    });
    this.stream = new CloudStream(this.rt, this.transfers, this.children, {
      currentUserArchive: (saved, client, sessionId, signal) => this.lifecycle.currentUserArchive(saved, client, sessionId, signal),
    });
    this.delivery = new CloudDelivery(this.rt, this.auth, this.statusPreviews, this.transfers, this.children, this.lifecycle, this.queueEngine, this.messaging, this.stream);

    this.rt.hooks.beforeWake = () => this.auth.beforeWake();
    this.rt.hooks.onWakeNoted = () => this.statusPreviews.onWakeNoted();
    this.rt.hooks.adoptRun = (run) => this.children.adoptRun(run);
    this.rt.hooks.disconnectRefused = (token) => this.auth.disconnect(token);
    this.rt.hooks.restartAwake = (providerId) => this.auth.restartAwake(providerId);
    this.rt.hooks.codexAuth = (action, requestId) => this.auth.codexAuth(action, requestId);
    this.rt.hooks.syncLabel = (threadId, change, tries, resend) => this.children.syncLabel(threadId, change, tries, resend);
    this.rt.hooks.renameShared = (threadId) => this.children.renameShared(threadId);
    this.rt.hooks.queueSnapshot = (threadId) => this.queueEngine.queue(threadId);
    this.rt.hooks.measureDisk = (threadId, client) => this.stream.measureDisk(threadId, client);
    this.rt.hooks.restore = (threadId, retry) => this.lifecycle.restore(threadId, retry);
  }

  get archiveRequest() { return this.host.hooks.archiveRequest; }
  set archiveRequest(fn) { this.host.hooks.archiveRequest = fn; }
  get childTurnEnded() { return this.host.hooks.childTurnEnded; }
  set childTurnEnded(fn) { this.host.hooks.childTurnEnded = fn; }
  get childNotStarted() { return this.host.hooks.childNotStarted; }
  set childNotStarted(fn) { this.host.hooks.childNotStarted = fn; }
  get moveRequest() { return this.host.hooks.moveRequest; }
  set moveRequest(fn) { this.host.hooks.moveRequest = fn; }
  get childTold() { return this.host.hooks.childTold; }
  set childTold(fn) { this.host.hooks.childTold = fn; }

  // Runtime & connections
  me() { return this.rt.me(); }
  quietly<T>(threadId: string | null, apply: () => T) { return this.rt.quietly(threadId, apply); }
  adopted(threadId: string, awake: boolean) { this.rt.adopted(threadId, awake); }
  resendLabel(threadId: string, change: string) { this.rt.resendLabel(threadId, change); }
  isHome(threadId: string, depth?: number) { return this.rt.isHome(threadId, depth); }
  detach(threadId: string) { this.rt.detach(threadId); }
  newThreadsInSandboxes() { return this.rt.newThreadsInSandboxes(); }
  threadClient(threadId: string, wake?: boolean, trigger?: SandboxWakeTrigger) { return this.rt.threadClient(threadId, wake, trigger); }
  /** The connected Core, for questions that belong to no thread — what its grants are, say. */
  client() { return this.rt.client(); }
  terminalConnection(threadId: string) { return this.rt.terminalConnection(threadId); }
  requireOwnThread(saved: Binding) { return this.rt.requireOwnThread(saved); }
  threadOwnerCheck() { return this.rt.threadOwnerCheck(); }
  clearDisk(threadId: string) { return this.rt.clearDisk(threadId); }
  runOnVm(input: VmRun, threadId?: string, signal?: AbortSignal) { return this.rt.runOnVm(input, threadId, signal); }
  threadWorkspace(threadId: string, signal?: AbortSignal) { return this.rt.threadWorkspace(threadId, signal); }
  threadBoundary(threadId: string, signal?: AbortSignal) { return this.rt.threadBoundary(threadId, signal); }
  boundaryFolders(threadId: string, path: string, signal?: AbortSignal) { return this.rt.boundaryFolders(threadId, path, signal); }
  setThreadBoundary(threadId: string, boundary: { mode: "project" | "custom" | "full"; folders: string[] }) { return this.rt.setThreadBoundary(threadId, boundary); }
  runInCheckout(threadId: string, script: string, stdin?: Buffer, signal?: AbortSignal) { return this.rt.runInCheckout(threadId, script, stdin, signal); }
  wakeAhead(threadId: string, trigger: SandboxWakeTrigger, warmAgent?: boolean) { return this.rt.wakeAhead(threadId, trigger, warmAgent); }
  retryReconnect(threadId: string) {
    const sandbox = sandboxThread(binding(this.rt.host.db, threadId)?.coreUrl ?? "");
    if (sandbox) this.sandboxes.retryNow(sandbox);
    return this.delivery.deliver(threadId);
  }
  preload(threadIds: string[]) { return this.rt.preload(threadIds); }

  // Account & logins
  devProdSyncBlocked() { return this.auth.devProdSyncBlocked(); }
  syncSkillNow(name: string) { return this.auth.syncSkillNow(name); }
  configure(raw: unknown, account?: CloudroomAccount, signal?: AbortSignal, websiteUrl?: string, sandboxToken?: string) { return this.auth.configure(raw, account, signal, websiteUrl, sandboxToken); }
  disconnect(refused?: string) { return this.auth.disconnect(refused); }
  copyLoginsNow() { return this.auth.copyLoginsNow(); }
  resetSignInCopy() { this.auth.resetSignInCopy(); }
  claudeAuth(action?: "login" | "cancel" | "complete" | "token" | "key", requestId?: string, code?: string, state?: string, follow?: boolean, owner?: string | null) { return this.auth.claudeAuth(action, requestId, code, state, follow, owner); }
  antigravityLogin(input: Record<string, unknown>) { return this.auth.antigravityLogin(input); }
  restartAwake(providerId: "claude-code" | "codex") { this.auth.restartAwake(providerId); }
  cloudLogins() { return this.auth.cloudLogins(); }
  loginOwner() { return this.auth.loginOwner(); }
  cursorAuth(action?: "login" | "cancel" | "key", requestId?: string, apiKey?: string, follow?: boolean) { return this.auth.cursorAuth(action, requestId, apiKey, follow); }
  cursorAccount(requestId: string, apiKey: string | null, follow?: boolean) { return this.auth.cursorAccount(requestId, apiKey, follow); }
  piApiKey(provider: string, apiKey: string) { return this.auth.piApiKey(provider, apiKey); }
  codexAuth(action?: "login" | "cancel", requestId?: string) { return this.auth.codexAuth(action, requestId); }
  codexAuthMethod(method: "subscription" | "api_key") { return this.auth.codexAuthMethod(method); }

  /** Build 66: deleting a project takes its server threads and its server folder with it. See project-delete.ts. */
  projectDelete(): ProjectDelete {
    return new ProjectDelete(this.rt);
  }

  async skills(signal?: AbortSignal): Promise<Record<string, unknown>> {
    return (await this.rt.client()).skills(signal);
  }

  // War Room fork (Tweak #23): which browser agents use, kept as a
  // preference on the connected core so every app agrees. Unset (or a
  // core without the key) reads as the default, "server".
  async browserTarget(): Promise<"server" | "mac"> {
    const value = await (await this.rt.client()).preference("warroom.browserTarget");
    return value === "mac" ? "mac" : "server";
  }
  async setBrowserTarget(target: "server" | "mac"): Promise<"server" | "mac"> {
    await (await this.rt.client()).setPreference("warroom.browserTarget", target);
    return target;
  }

  /** Build 77: the picker's "Refresh model lists" — the Core re-probes
   *  every harness (`POST /v1/catalog/refresh`) and answers per harness
   *  with a model count and time (plus Claude's version state and
   *  Antigravity's saved-list stamp). A plain forward: no caching at
   *  this layer, and the renderer's cloud-server bypasses its own two
   *  catalogue caches on this path, so the answer is never the old
   *  list. The Core client (core/integrations) has no method for the
   *  new route yet, so this goes through the same connection the
   *  client is built from, with the client's own headers. */
  async catalogRefresh(): Promise<unknown> {
    const { url, token, gateToken } = await this.rt.coreConnection(undefined, false);
    const response = await fetch(`${url}/v1/catalog/refresh`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Cloudroom-Token": token,
        ...(gateToken ? { Cookie: `_port_auth=${gateToken}` } : {}),
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: "{}",
      // Five harness probes, Antigravity's explicit one budgeted at
      // 30 s by the Core: two minutes is generous, not a hang.
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) {
      throw new Error(`The Core answered ${response.status} for the catalogue refresh`);
    }
    return response.json();
  }

  /** Build 84: the app uses its authenticated Core channel; no receipts token is stored here. */
  async usageQuotas(signal?: AbortSignal): Promise<Record<string, unknown>> {
    return (await this.rt.client()).usageQuotas(signal);
  }

  /** Build 56: the core's cached catalogue on a self-hosted core, a direct
   *  server fetch otherwise. See openrouter-catalog.ts. */
  async openrouterModels(refresh = false) {
    const saved = await this.rt.savedConnection().catch(() => null);
    const selfHosted = Boolean(saved?.token && !saved.account);
    return openrouterCatalog({
      core: selfHosted
        ? async (wanted) => (await this.rt.client()).openrouterModels(wanted)
        : null,
    }, refresh);
  }

  // War Room fork (Tweak #28): the sidebar renders only local thread
  // rows, and the one path that adopts threads from elsewhere —
  // CloudSync — follows the Cloudroom *website's* list, so it silently
  // never runs on a self-hosted Core (URL + token, no website account).
  // Sessions started on the Core by anything but this app (another
  // client, the API, an earlier install) therefore never appear. This
  // pass mirrors the Core's own session list instead: every live
  // top-level session with no local binding is adopted into the
  // personal project as a local thread bound to that session, through
  // the same local functions as cloud-sync's adoption. A bound session
  // is left alone except for filling in a Core title that arrived
  // later — and, since Tweak #29, mirroring archive state onto rows
  // this pass itself adopted (see below). Returns how many rows
  // changed (adopted + archive-propagated). A no-op (0) for
  // managed/sandbox installs, so upstream behaviour is untouched.
  async syncSelfHostedCoreSessions(notifier: DbNotifier): Promise<number> {
    const saved = await this.rt.savedConnection().catch(() => null);
    if (!saved?.token || saved.account) return 0;
    const { url } = await this.rt.coreConnection();
    const client = await this.rt.client();
    const listed = await client.listSessions();
    // A Core with thread_sync owns the shared view, so the reconciling pass runs instead of adoption alone.
    // An older Core says nothing here and keeps tweaks #28/#29/#38 exactly as they were.
    if (listed.thread_sync) return new CoreThreadSync(this.rt).run(notifier, client, url, readCoreSessionList(listed as never));
    // Sessions the removed App feature started aren't threads here either; see withoutAppThreadGates.
    const sessions = withoutAppThreadGates(listed.sessions);
    const db = this.host.db;
    const personal = getPersonalProject(db);
    if (!personal) return 0;
    await this.threadStates.ready;
    const bound = sessionThreads(db, sessions.map((session) => session.session_id));
    let adopted = 0;
    let archivedAway = 0;
    let titled = 0;
    for (const session of sessions) {
      if (session.parent_session) continue;
      const threadId = bound.get(session.session_id);
      if (session.archived) {
        // War Room tweak #29: adoption alone would leave the local row
        // in the sidebar forever once the Core archives the session.
        // Mirror the archive onto the local row — but only a row this
        // adoption created: the binding must map the session to the
        // thread AND the thread's persisted Cloud state must carry
        // the adoption's own `adopted` mark (set below, and by
        // cloud-sync — which cannot run in this no-account gate, so
        // here the mark means this pass). App-created threads are
        // never touched. The write is the app's own archive write
        // (@cloudroom/db archiveThread: archivedAt + the
        // archived-changed notification), so the row lands in the
        // local Archived section and the app's normal unarchive
        // reverses it; no Core-facing archive effects run — the Core
        // already archived the session. For these mirrored rows the
        // Core is the source of truth: a local unarchive is re-applied
        // on the next pass while the Core session stays archived.
        if (threadId && this.threadStates.get(threadId)?.adopted) {
          const thread = getThread(db, threadId);
          if (thread && !thread.archivedAt && !thread.deletedAt) {
            archiveThread(db, notifier, threadId);
            archivedAway += 1;
          }
        }
        continue;
      }
      if (threadId) {
        if (session.title) {
          const thread = getThread(db, threadId);
          if (thread && !thread.title) { updateThread(db, notifier, threadId, { title: session.title }); titled += 1; }
        }
        continue;
      }
      // War Room tweak #38: a session with no title, no app prompt, no
      // in-flight request and nothing queued has never carried a
      // conversation — it is a shell the Core minted on its own
      // (provisioning, inference, a view that never sent). Adopting it
      // puts a blank "Core session" row in the sidebar, and because
      // the row's deletion leaves the session live and unbound, the
      // next pass re-adopts it — the row resurrects forever. Skip
      // blank shells; the pass runs every two minutes, so a shell
      // that later gains a title or a prompt is adopted then. (Live
      // check 2026-12-14: real untitled threads on the Core — the
      // folder-access test, the basic chat thread — all carry
      // last_app_prompt; the blank minted ones carry none of the
      // four signals. last_sequence is the Core's global stream
      // cursor, not a per-session count, so it cannot discriminate.)
      if (!session.title && !session.last_app_prompt && !session.current_request && !session.queued) continue;
      const provider = normalizeCloudProvider(session.harness, session.model);
      if (!provider || !session.model) continue;
      const at = session.last_activity_ms ?? Date.now();
      const thread = db.transaction((tx) => {
        if (tx.select({ threadId: cloudroomThreads.threadId }).from(cloudroomThreads).where(eq(cloudroomThreads.sessionId, session.session_id)).get()) return null;
        const created = createThread(tx, notifier, {
          executionTarget: "cloud", projectId: personal.id, providerId: provider, shortMode: null, leanMode: null,
          title: session.title ?? null, titleFallback: "Core session",
          status: statusOf(session.state) ?? "idle",
          createdAt: at, latestAttentionAt: at,
        });
        tx.insert(cloudroomThreads).values({ threadId: created.id, coreUrl: url, sessionId: session.session_id, startRequestId: session.session_id.replace(/^cr_/, ""), model: session.model!, reasoning: "medium" }).run();
        return created;
      });
      if (!thread) continue;
      this.threadStates.set(thread.id, { session: session.session_id, actFrom: null, home: ELSEWHERE, from: null, adopted: true });
      emitPluginThreadCreated(thread);
      adopted += 1;
    }
    if (adopted) this.host.logger?.info({ adopted }, `Zendo tweak #28: adopted ${adopted} Core session(s) into the sidebar`);
    if (archivedAway) this.host.logger?.info({ archivedAway }, `Zendo tweak #29: archived ${archivedAway} adopted thread(s) whose Core session is archived`);
    return adopted + archivedAway + titled;
  }

  // Status, warming, onboarding & previews
  status(force = false) { return this.statusPreviews.status(force); }
  warmSandbox(projectId: string, trigger?: SandboxTrigger) { return this.statusPreviews.warmSandbox(projectId, trigger); }
  noteActivity() { return this.statusPreviews.noteActivity(); }
  noteActiveDay() { this.statusPreviews.noteActiveDay(); }
  selectOnboardingProject(projectId: string) { return this.statusPreviews.selectOnboardingProject(projectId); }
  retryPreviews() { this.statusPreviews.retryPreviews(); }
  applyMacAccess() { this.statusPreviews.applyMacAccess(); }

  // Transfers & Teleport
  teleportUrl(threadId: string) { return this.transfers.teleportUrl(threadId); }
  forgetTeleportSandbox(threadId: string, error: unknown) { return this.transfers.forgetTeleportSandbox(threadId, error); }
  teleportClient(threadId?: string, trigger?: SandboxWakeTrigger) { return this.transfers.teleportClient(threadId, trigger); }
  followTeleport(threadId: string) { this.transfers.followTeleport(threadId); }
  freezeForTeleport(threadId: string, client: CloudroomClient, session: string) { return this.transfers.freezeForTeleport(threadId, client, session); }
  continueFromCopy(threadId: string) { return this.transfers.continueFromCopy(threadId); }
  moveToCloud(threadId: string) { return this.transfers.moveToCloud(threadId); }
  retryCopy(threadId: string) { return this.transfers.retryCopy(threadId); }
  copyInto(client: CloudroomClient, job: ProjectCopyJob, done?: () => void) { this.transfers.copyInto(client, job, done); }
  resumeCopy(threadId: string, client: CloudroomClient) { this.transfers.resumeCopy(threadId, client); }

  // Children & parent links
  changeParent(threadId: string, parent: string | null, apply: () => Promise<void>) { return this.children.changeParent(threadId, parent, apply); }

  // Lifecycle (archive, restore, delete, side chat, harness switch, project move)
  archived(threadId: string) { this.lifecycle.archived(threadId); }
  archive(threadId: string) { this.lifecycle.archive(threadId); }
  runningInCloud(threadIds: string[], signal: AbortSignal) { return this.lifecycle.runningInCloud(threadIds, signal); }
  archiveInTurn(threadIds: string[]) { this.lifecycle.archiveInTurn(threadIds); }
  pauseProjectLoops(projectId: string) { return this.lifecycle.pauseProjectLoops(projectId); }
  remove(threadId: string) { this.lifecycle.remove(threadId); }
  restore(threadId: string, retry?: boolean) { return this.lifecycle.restore(threadId, retry); }
  restoredSince(threadId: string, at: number) { return this.rt.restoredSince(threadId, at); }
  sideChat(source: Thread, request: ForkThreadRequest) { return this.lifecycle.sideChat(source, request); }
  switchHarness(thread: Thread, target: { providerId: string; model: string; reasoningLevel: ReasoningLevel | null }, prepare: (seed: boolean) => Promise<(tx: DbTransaction) => void>, onStep?: (step: string) => void) { return this.lifecycle.switchHarness(thread, target, prepare, onStep); }
  moveProject(thread: Thread, projectId: string, prepare: (seed: boolean) => Promise<(tx: DbTransaction) => void>, landed?: Parameters<CloudLifecycle["moveProject"]>[3]) { return this.lifecycle.moveProject(thread, projectId, prepare, landed); }

  // Messaging, queue & controls
  create(request: CreateThreadRequest, awaitingCore?: boolean, fork?: { sourceThreadId: string; endSequence: number }) { return this.messaging.create(request, awaitingCore, fork); }
  macLimit(threadId: string) { return this.rt.macLimit(threadId); }
  threadStatus(threadId: string) { return this.messaging.threadStatus(threadId); }
  updateReasoningOverride(thread: Thread, reasoningLevel: ReasoningLevel | null) { return this.messaging.updateReasoningOverride(thread, reasoningLevel); }
  changeModel(thread: Thread, model: string, reasoningLevel: ReasoningLevel | null, checkIdleSession?: () => void) { return this.messaging.changeModel(thread, model, reasoningLevel, checkIdleSession); }
  messageDelivery(threadId: string, rawId: string) { return this.messaging.messageDelivery(threadId, rawId); }
  send(thread: Thread, payload: SendMessageRequest) { return this.messaging.send(thread, payload); }
  control(threadId: string, action: "stop" | "resume", offline?: boolean) { return this.messaging.control(threadId, action, offline); }
  queueMessage(thread: Thread, payload: SendMessageRequest) { return this.queueEngine.queueMessage(thread, payload); }
  queue(threadId: string) { return this.queueEngine.queue(threadId); }
  editQueued(thread: Thread, queuedMessageId: string, payload: { input: PromptInput[]; expectedUpdatedAt: number }) { return this.queueEngine.editQueued(thread, queuedMessageId, payload); }
  cancelQueued(thread: Thread, queuedMessageId: string) { return this.queueEngine.cancelQueued(thread, queuedMessageId); }
  reorderQueued(thread: Thread, request: { queuedMessageId: string; previousQueuedMessageId: string | null; nextQueuedMessageId: string | null }) { return this.queueEngine.reorderQueued(thread, request); }
  sendQueued(thread: Thread, queuedMessageId: string) { return this.queueEngine.sendQueued(thread, queuedMessageId); }
  compact(thread: Thread, then?: string) { return this.messaging.compact(thread, then); }
  clearContext(thread: Thread) { return this.messaging.clearContext(thread); }
  goal(thread: Thread, goal: { status?: "active" | "paused"; objective?: string; clear?: boolean }) { return this.messaging.goal(thread, goal); }
  editMessage(thread: Thread, payload: EditMessageRequest) { return this.messaging.editMessage(thread, payload); }
  retryStart(threadId: string) { return this.messaging.retryStart(threadId); }
  retryHermes(threadId: string) { return this.messaging.retryHermes(threadId); }

  // Delivery engine
  start() { this.delivery.start(); }
  stop() { this.delivery.stop(); }
}
