import { COMPUTER } from "@cloudroom/domain";
import type { Hono, MiddlewareHandler } from "hono";
import type { AppDeps } from "../../types.js";
import type { PluginService } from "../plugins/plugin-service.js";
import type { PluginCatalogService } from "../plugin-catalog/plugin-catalog-service.js";
import { ApiError } from "../../errors.js";
import { assertHumanClick, isHumanClick } from "../../human-click.js";
import { HUMAN_CLICK_REQUIRED_CODE } from "@cloudroom/config/human-click";
import { getThread, getThreadSectionById } from "@cloudroom/db";
import { z } from "zod";
import { threadGoalSetRequestSchema, updateThreadRequestSchema } from "@cloudroom/server-contract";
import { cloudroom, isCloudThread } from "./commands.js";
import { cloudroomAccount } from "./account.js";
import { packPlugin } from "./plugin-publish.js";
import { checkPreviewsNow, macAccess, macAccessLevels, setMacAccess } from "./previews.js";
import { cloudSkills, copyLogins, markLogin, setCloudSkills, setCopyLogins, skillInCloud, withCloudSkillChange } from "./sync.js";
import { secondsSinceFirstLaunch } from "./setup-telemetry.js";
import {
  binding,
  command,
  sessionThreads,
} from "./store.js";
import { browserRequestProblem } from "../../browser-request-guard.js";
import { cancelClaudeToken, claudePlan, connectClaude, isClaudeApiKey, withClaudeTokenRun } from "./claude-token.js";
import { startClaudeVersionSync } from "./harness-versions.js";
import { macAgentWarnings, macHermesSignIn, macInstalledAgents, macSignedInAgents } from "./mac-agents.js";
import { disconnectAgent, restoreAgent, signOutMac } from "./agent-logins.js";
import { autoDeleteDaysSchema, readAutoDelete, saveAutoDelete, startAutoDeleteSync } from "./auto-delete.js";
import { readCoreStorage } from "./core-purge-sync.js";
import { startCoreSessionSync } from "./core-session-sync.js";
import { threadAccessSchema, threadAccessSettingSchema } from "./thread-access.js";
import { importRoomThreads } from "./bb-import.js";
import { importConductorExport, importNativeSessions, listConductorExport, listNativeSessions, type LeftOut } from "./session-import.js";
import { conductorAppFound } from "./session-import-more.js";
import { exportableChats, exportChats } from "./chat-export.js";
import { openOnMac } from "./teleport-local.js";
import { cancelMacCodexLogin, cloudEnvironmentRequestSchema, macCodexLogin, macMcpServers, macSkills, macVariables, sandboxThread, startMacCodexLogin, type CloudEnvironmentRequest } from "./sandboxes.js";
import { CloudroomError } from "./client.js";
import { projectLoopSettings } from "./project-loops.js";
import { recentCloudRuns, tokenUsageSince, weightedRun, type CloudRun } from "./loop-usage.js";
import { macClis } from "./clis.js";
import { deepSearch } from "./deep-search.js";
import { finishMcpSignIn, isRemoteMcp, startMcpSignIn } from "./mcp-login.js";
import { archiveFromWebsite, archiveThreadAndChildren, listThreadWithDescendants } from "../threads/thread-archive.js";
import { unarchiveThreadKeepingOpenParent } from "../threads/thread-ownership.js";
import { deleteThreadOnMac } from "../threads/thread-lifecycle.js";
import { emitPluginThreadUnarchived } from "../plugins/plugin-thread-events.js";
import { assertValidParentThread } from "../threads/thread-parent.js";
import { queueChildThreadStuckNotice, queueChildThreadTurnNotificationBestEffort } from "../threads/child-thread-notifications.js";
import { acceptThreadSendRequest } from "../threads/thread-send-request.js";
import { reportBug } from "./bug-reports.js";
import { threadCredits } from "./thread-credits.js";
import { continueShare, setShareAutoUpdate, shareClicked, shareThread, stopSharing, threadShare } from "./shares.js";
import { downloadsFor as localModelDownloads, getLocalModelsSnapshot, removeLocalModelDownloads, startLocalModelDownload, useDetectedLocalModel } from "./local-models.js";
import { applySetupBundle, exportSetupBundle, setupApplyBodySchema, shareSetupBundle, summarizeSetupBundle } from "./setup-bundle.js";
import { connectAccount, registerConnect } from "./connect-relay.js";
import { getGateAuthKind } from "../../request-context.js";
import { noteActiveMinute, timeInApp } from "./time-in-app.js";
import { cardsLeft, confirmLocalHandoff, confirmStrike, popupState, recordCorner, recordPopup } from "./popups.js";
import { copyMacGithub, disconnectGithub, githubAccount, githubAuth } from "./github-login.js";
import { projectSuggestion } from "./project-nudge.js";
import { promptSuggestion, promptSuggestionEvent } from "../threads/prompt-suggestion.js";
import { skillSuggestion, skillSuggestionEvent } from "../threads/skill-suggestion.js";
import { readUiPreferences } from "../system/ui-preferences.js";
import { readWrapped } from "../system/wrapped.js";
import { forgetCloudAccountSwitch, noteCloudAccountSwitch } from "./account-switches.js";
import { CLOUD_CHOICE_ACTIONS, CLOUD_CHOICE_REASONS, CORNER_ANSWERS, CORNER_CARDS, FEATURE_USAGE_EXECUTIONS, FEATURE_USAGE_KEYS, POPUP_DETAILS, POPUPS, SETUP_ACTIONS, SETUP_AGENTS, SETUP_DETAILS, SETUP_STEPS, SHARE_CLICKS, UPGRADE_PROMPT_DETAILS, UPGRADE_PROMPTS, WRAPPED_ACTIONS } from "../system/telemetry.js";

const SAFE_SETTINGS_SEARCH = /^(?=.{2,40}$)\p{L}+(?: \p{L}+){0,3}$/u;
// A Cloud loop run's request (auto_<loop>_<due>), the website's name for the run that starts its thread.
const CLOUD_RUN = /^auto_[a-f0-9]{32}_[0-9]{1,16}$/;

/**
 * Every mutating thread route, and what a cloud thread may do with it.
 *
 * This table exists because the guard below ate two features in a row.
 * Build 64's linked-folder sync tested clean and synced nothing on
 * Paul's MacBook; build 70's Add a folder did exactly the same, dialog
 * opening fine (GETs pass) while the plan, the Mac-folder check and the
 * move itself all died on "Native execution is blocked". The App detour
 * would then have died again at convert, which nobody had let through
 * either. An allowlist scattered through ifs can't say what it hasn't
 * considered, so now it has to: a test walks the real app's route table
 * and fails until every mutating thread route appears here, classified
 * on purpose.
 *
 * "cloud" routes run their handler — the handler talks to the Core, or
 * carries files with Zendo's own engine, and none of the agent's code
 * runs on this Mac. "guard" routes are answered by the guard itself
 * below (a goal, a queued send, a named retry recovery, a careful
 * PATCH). "native" routes stay refused, because they really would run
 * something local for a thread that doesn't live here.
 *
 * Keys are "METHOD /suffix", the suffix after /api/v1/threads/<id>, with
 * route params kept as :name.
 */
export const CLOUD_THREAD_MUTATIONS: Record<string, "cloud" | "guard" | "native"> = {
  "DELETE ": "cloud",
  "PATCH ": "guard",
  "PUT /tabs": "cloud",
  "POST /read": "cloud",
  "POST /unread": "cloud",
  "POST /pin": "cloud",
  "POST /unpin": "cloud",
  "PATCH /pin-order": "cloud",
  "POST /archive-all": "cloud",
  "POST /unarchive": "cloud",
  "POST /send": "cloud",
  "POST /queued-messages": "cloud",
  "PATCH /queued-messages/:queuedMessageId": "cloud",
  "PATCH /queued-messages/:queuedMessageId/order": "cloud",
  "DELETE /queued-messages/:queuedMessageId": "cloud",
  "POST /queued-messages/:queuedMessageId/send": "guard",
  "POST /stop": "cloud",
  "POST /compact": "cloud",
  "POST /context/clear": "cloud",
  "POST /edit-message": "cloud",
  "POST /move": "cloud",
  "POST /host-files/exist": "cloud",
  "POST /interactions/:interactionId/respond": "cloud",
  "POST /interactions/:interactionId/cancel": "cloud",
  "POST /goal": "guard",
  "POST /goal/clear": "guard",
  "POST /retry": "guard",
  // Linked folders (build 64, let through in 65): the Mac server
  // carrying files between the thread's server folder and the folder
  // Paul picked here. A cloud thread is the only kind that has one.
  "POST /linked-folder/sync": "cloud",
  "POST /linked-folder/link": "cloud",
  "POST /linked-folder/server-only": "cloud",
  // Add or change a folder (build 70, let through in 71; changing an
  // existing folder reuses these in 74): the path plan as Paul types,
  // the check on a folder he picked here, and the move itself, which
  // is the Core continuation plus Zendo's own copy and sync. The dialog
  // exists only for cloud threads, so refusing these left a button
  // that looked fine and could never finish.
  "POST /add-folder/plan": "cloud",
  "POST /add-folder/mac-folder": "cloud",
  "POST /add-folder": "cloud",
  // Local execution, local worktrees, local panes and plugin state on
  // this Mac. A cloud thread has none of these here.
  "PATCH /plugin-metadata": "native",
  "POST /interactions/:interactionId/resolve": "native",
  "POST /pane-action": "native",
  "POST /plan/cancel": "native",
  "POST /worktree": "native",
};

/** What the table above says about one concrete request, params filled in. */
export function cloudThreadMutation(method: string, path: string): "cloud" | "guard" | "native" | null {
  const parts = path.split("/");
  for (const [key, decision] of Object.entries(CLOUD_THREAD_MUTATIONS)) {
    const at = key.indexOf(" ");
    if (key.slice(0, at) !== method) continue;
    const want = key.slice(at + 1).split("/");
    if (want.length === parts.length && want.every((part, i) => part.startsWith(":") ? parts[i] !== "" : part === parts[i]))
      return decision;
  }
  return null;
}

function gitlabRouteError(error: unknown): never {
  if (!(error instanceof CloudroomError)) throw error;
  const status = error.status ?? 503;
  throw new ApiError(status as ConstructorParameters<typeof ApiError>[0], error.code ?? "gitlab_request", error.message);
}

export function installCloudroomRoutes(app: Hono, deps: AppDeps, plugins: PluginService, catalog?: PluginCatalogService): void {
  cloudroom(deps).archiveRequest = (threadId, liveThreadIds, websiteHasIt) => {
    const thread = getThread(deps.db, threadId);
    if (!thread || thread.archivedAt || thread.deletedAt) return;
    // Core's `kept_live` covers only its own sandbox. A child in another sandbox may already work while this computer
    // still shows it idle (#3158), so an agent's own archive leaves it open; a person or the parent archives it later.
    const core = binding(deps.db, threadId)?.coreUrl;
    const family = listThreadWithDescendants(deps, thread);
    const own = family.filter((item) => item.id !== threadId && isCloudThread(item) && binding(deps.db, item.id)?.coreUrl !== core).map((item) => item.id);
    try { archiveThreadAndChildren(deps, { parentThread: thread, liveThreadIds, keepThreadIds: own, websiteHasRoot: websiteHasIt }, family); }
    catch (error) { deps.logger.warn({ error, threadId }, "Cloud self-archive failed"); }
  };
  // The website's list applies through the same local parts as a click, without their website calls (#237).
  cloudroom(deps).sync.local = {
    archive: (thread) => archiveFromWebsite(deps, thread),
    unarchive: (thread) => { const restored = unarchiveThreadKeepingOpenParent(deps, thread.id, true); if (restored) emitPluginThreadUnarchived(restored); },
    remove: (thread) => deleteThreadOnMac(deps, thread),
  };
  cloudroom(deps).childTurnEnded = (child, turnStatus, failureReason, turnId) => void queueChildThreadTurnNotificationBestEffort(deps, { childThread: child, parentThreadId: child.parentThreadId, turnStatus, failureReason, cloud: true, ...(turnId ? { turnId } : {}) });
  cloudroom(deps).childNotStarted = (childThreadId, reason) => queueChildThreadStuckNotice(deps, { childThreadId, kind: "not-started", reason });
  cloudroom(deps).childTold = (parent, childId, text, queue) => acceptThreadSendRequest(deps, { thread: parent, payload: { input: [{ type: "text", text, mentions: [] }], mode: queue ? "queue-if-active" : "steer-if-active", senderThreadId: childId } });
  startClaudeVersionSync(deps, () => cloudroom(deps).teleportClient());
  startAutoDeleteSync(deps);
  startCoreSessionSync(deps);
  const localOnly: MiddlewareHandler = async (context, next) => {
    const problem = browserRequestProblem(context, deps, { requireJsonForMutation: true });
    if (problem) return context.json({ message: "Use the local Cloudroom app or CLI." }, problem.status);
    return next();
  };
  app.use("/api/v1/cloudroom", localOnly);
  app.use("/api/v1/cloudroom/*", localOnly);
  // `fresh`: the share menu opened, so a Cloud thread's share is read from the website; otherwise the local copy.
  app.get("/api/v1/cloudroom/threads/:id/share", async context => context.json(await threadShare(deps, context.req.param("id"), context.req.query("fresh") === "1")));
  app.post("/api/v1/cloudroom/threads/:id/share", async context => {
    const body = z.union([
      z.object({ action: z.enum(["save", "stop", ...SHARE_CLICKS]) }).strict(),
      z.object({ action: z.literal("auto-update"), enabled: z.boolean() }).strict(),
    ]).parse(await context.req.json());
    const id = context.req.param("id");
    if (body.action === "save") return context.json(await shareThread(deps, id));
    if (body.action === "auto-update") return context.json(await setShareAutoUpdate(deps, id, body.enabled));
    if (body.action === "stop") await stopSharing(deps, id);
    else await shareClicked(deps, id, body.action);
    return context.json(null);
  });
  // The relay's signal that the account's Cloud threads changed, or the connect plugin after its tunnel came up or went
  // down (#237). The relay strips this header from visitors' requests; a forged one only makes the app list, every 5 s.
  app.post("/api/v1/cloudroom/threads-changed", async context => {
    if (context.req.header("x-cloudroom-relay") !== "threads") return context.json({ message: "Not found" }, 404);
    const { tunnel } = z.object({ tunnel: z.boolean().optional() }).catch({}).parse(await context.req.json().catch(() => ({})));
    cloudroom(deps).sync.changed(tunnel);
    return context.json(null, 202);
  });
  // The relay's signal that a new phone or other Mac just signed in over Connect. The relay strips this header from visitors.
  app.post("/api/v1/cloudroom/connect/session-connected", async context => {
    if (context.req.header("x-cloudroom-relay") !== "session-connected") return context.json({ message: "Not found" }, 404);
    const input = z.object({
      label: z.string().trim().min(1).max(64),
      kind: z.enum(["phone", "mac"]),
      at: z.number().int().positive(),
    }).strict().safeParse(await context.req.json().catch(() => null));
    if (!input.success) return context.json({ message: "Invalid event" }, 400);
    deps.hub.notifyPluginSignal("connect", "session-connected", input.data);
    return context.json(null, 202);
  });
  // The Archive dialog asks before it stops working children (#237, App 8): their real state, read once.
  app.get("/api/v1/cloudroom/threads/:id/running", async context => {
    const thread = getThread(deps.db, context.req.param("id"));
    if (!thread) return context.json({ message: "Thread not found" }, 404);
    const cloud = listThreadWithDescendants(deps, thread).filter((item) => item.executionTarget === "cloud" && !item.archivedAt && !item.deletedAt);
    const signal = AbortSignal.any([context.req.raw.signal, AbortSignal.timeout(5_000)]);
    return context.json({ running: await cloudroom(deps).runningInCloud(cloud.map(item => item.id), signal) });
  });
  app.get("/api/v1/cloudroom/connect", async context => context.json(await connectAccount(deps)));
  app.post("/api/v1/cloudroom/connect", async context => {
    if (getGateAuthKind(context) !== null) return context.json({ message: `Register from the ${COMPUTER}, not remotely.` }, 403);
    return context.json(await registerConnect(deps));
  });
  app.post("/api/v1/cloudroom/shares/continue", async context => {
    const { link } = z.object({ link: z.string().trim().min(1).max(500) }).strict().parse(await context.req.json());
    return context.json(await continueShare(deps, link));
  });
  app.post("/api/v1/cloudroom/threads/:id/open-file", async context => {
    const input = z.object({ path: z.string().regex(/^\/[^\0]*$/).max(4096) }).strict().parse(await context.req.json());
    return context.json(await openOnMac(deps, context.req.param("id"), input.path));
  });
  app.post("/api/v1/cloudroom/import/bb", async context => {
    const problem = browserRequestProblem(context, deps, { requireJsonForMutation: true });
    if (problem) return context.json({ message: "Use the local Cloudroom app or CLI." }, problem.status);
    const input = z.object({ hostId: z.string().min(1) }).strict().parse(await context.req.json());
    return context.json(await importRoomThreads(deps, input.hostId));
  });
  app.get("/api/v1/cloudroom/import/sessions", async context => {
    const left: LeftOut = { skipped: [], leftOut: [] };
    const sessions = await listNativeSessions(deps, context.req.query("claudeConfigDir") || undefined, left);
    return context.json({ sessions, ...left, conductorApp: conductorAppFound() });
  });
  app.post("/api/v1/cloudroom/import/sessions", async context => {
    const input = z.object({
      hostId: z.string().min(1),
      sessions: z.array(z.object({ harness: z.enum(["claude-code", "codex", "pi", "acp-hermes-agent", "t3code", "conductor"]), id: z.string().min(1) }).strict()).min(1).max(2000),
      claudeConfigDir: z.string().min(1).max(4096).optional(),
      allOrNothing: z.boolean().optional(),
    }).strict().parse(await context.req.json());
    return context.json(await importNativeSessions(deps, input.hostId, input.sessions, input.claudeConfigDir, input.allOrNothing));
  });
  app.post("/api/v1/cloudroom/import/conductor-export", async context => {
    const problem = browserRequestProblem(context, deps, { requireJsonForMutation: true });
    if (problem) return context.json({ message: "Use the local Cloudroom app or CLI." }, problem.status);
    const input = z.object({ path: z.string().min(1).max(4096), hostId: z.string().min(1).optional() }).strict().parse(await context.req.json());
    try {
      return context.json(input.hostId ? await importConductorExport(deps, input.hostId, input.path) : { sessions: await listConductorExport(deps, input.path) });
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(400, "conductor_export", error instanceof Error ? error.message : String(error));
    }
  });
  app.get("/api/v1/cloudroom/export", context => context.json({ threads: exportableChats(deps) }));
  app.post("/api/v1/cloudroom/export", async context => {
    const input = z.object({
      scope: z.enum(["all", "local", "cloud"]),
      days: z.number().int().positive().nullable(),
      format: z.enum(["markdown", "json"]),
    }).strict().parse(await context.req.json());
    return context.json(await exportChats(deps, input));
  });
  app.get("/api/v1/cloudroom/setup/export", async (context) => {
    return context.json(await exportSetupBundle(deps, plugins, catalog));
  });
  app.post("/api/v1/cloudroom/setup/share", async (context) => {
    const input = z.object({ action: z.enum(["save", "get", "stop"]), rotate: z.boolean().optional() }).strict().parse(await context.req.json());
    return context.json({ share: await shareSetupBundle(deps, plugins, catalog, input.action, { rotate: input.rotate }) });
  });
  app.post("/api/v1/cloudroom/setup/preview", async (context) => {
    const parsed = setupApplyBodySchema.parse(await context.req.json());
    return context.json(summarizeSetupBundle(parsed.bundle, { author: parsed.author, source: parsed.source }));
  });
  app.post("/api/v1/cloudroom/setup/apply", async (context) => {
    assertHumanClick(context);
    return context.json(await applySetupBundle(deps, plugins, catalog, await context.req.json()));
  });
  app.post("/api/v1/cloudroom/account/project", async (context) => {
    const input = z.object({ projectId: z.string().min(1) }).strict().parse(await context.req.json());
    await cloudroom(deps).selectOnboardingProject(input.projectId);
    void cloudroom(deps).warmSandbox(input.projectId).catch(() => {});
    return context.json({ ok: true });
  });
  app.get("/api/v1/cloudroom/account", async (context) => context.json(await cloudroomAccount(deps).status()));
  app.post("/api/v1/cloudroom/account/activity", async (context) => {
    z.object({}).strict().parse(await context.req.json());
    await cloudroom(deps).noteActivity();
    return context.json({ ok: true });
  });
  app.post("/api/v1/cloudroom/account/refresh-usage", async (context) => {
    z.object({}).strict().parse(await context.req.json());
    await cloudroom(deps).sandboxes.refreshUsageNow();
    return context.json({ ok: true });
  });
  // Zendo build 65: no activation checklist, plan-loops offer, call ticket,
  // loop discovery card, star prompt, referrals, leaderboard or Wrapped
  // share upload. Those routes existed only for upstream's sales surface,
  // and several of them asked its website on a timer.
  app.get("/api/v1/cloudroom/time-in-app", async (context) => {
    return context.json(await timeInApp(deps));
  });
  app.post("/api/v1/cloudroom/time-in-app", async (context) => {
    z.object({}).strict().parse(await context.req.json());
    await noteActiveMinute(deps);
    return context.json({ ok: true });
  });
  // Monthly & Yearly Wrapped (docs/scopes/wrapped.md): GET works out one month (`YYYY-MM`) or year (`YYYY`), POST counts a click.
  const wrappedMonth = z.string().regex(/^\d{4}(?:-(0[1-9]|1[0-2]))?$/);
  app.get("/api/v1/cloudroom/wrapped", async (context) => {
    const query = z.object({ month: wrappedMonth, utcOffsetMinutes: z.coerce.number().int().min(-840).max(840), monthEnd: z.coerce.number().int().optional() }).parse(context.req.query());
    return context.json(await readWrapped(deps, query));
  });
  app.post("/api/v1/cloudroom/wrapped", async (context) => {
    const input = z.object({ month: wrappedMonth, action: z.enum(WRAPPED_ACTIONS) }).strict().parse(await context.req.json());
    deps.telemetry.capture({ name: "wrapped", properties: input });
    return context.json({ ok: true });
  });
  // `?fresh=1` reads the website again (at most every 30 s): a strike is saved seconds after the turn that caused it.
  app.get("/api/v1/cloudroom/popups", async (context) => {
    const state = await popupState(deps, context.req.query("fresh") === "1");
    return context.json(state && { ...state, cardsLeft: cardsLeft(state) });
  });
  // "I understand" on the first-strike banner and dismissal of the Cloud-to-Local handoff band.
  app.post("/api/v1/cloudroom/strike", async (context) => context.json({ ok: await confirmStrike(deps).catch(() => false) }));
  app.post("/api/v1/cloudroom/local-handoff", async (context) => context.json({ ok: await confirmLocalHandoff(deps).catch(() => false) }));
  app.post("/api/v1/cloudroom/popups", async (context) => {
    const input = z.object({ popup: z.enum(POPUPS), event: z.enum(["shown", "closed"]), detail: z.enum(POPUP_DETAILS).optional() }).strict().parse(await context.req.json());
    return context.json({ ok: await recordPopup(deps, input.popup, input.event, input.detail) });
  });
  // The cards at the top right (docs/scopes/corner-cards.md): claims a showing, or saves the user's answer.
  app.post("/api/v1/cloudroom/corner", async (context) => {
    const input = z.object({ card: z.enum(CORNER_CARDS), key: z.string().max(80), event: z.enum(["shown", ...CORNER_ANSWERS]), variant: z.string().regex(/^[a-z0-9_-]{1,24}$/).optional() })
      .strict().parse(await context.req.json());
    return context.json({ ok: await recordCorner(deps, input.card, input.key, input.event, input.variant) });
  });
  let desktopUpdate: { version: string; installAt: number | null; seenAt: number; install: boolean } | null = null;
  app.post("/api/v1/cloudroom/desktop-update", async (context) => {
    const input = z.object({ version: z.string().min(1).max(40), installAt: z.number().nullable() }).strict().parse(await context.req.json());
    const install = desktopUpdate?.version === input.version && desktopUpdate.install;
    desktopUpdate = { ...input, seenAt: Date.now(), install };
    return context.json({ install });
  });
  app.get("/api/v1/cloudroom/desktop-update", (context) =>
    context.json(desktopUpdate && Date.now() - desktopUpdate.seenAt < 60_000
      ? { version: desktopUpdate.version, installAt: desktopUpdate.installAt, installing: desktopUpdate.install }
      : null));
  app.post("/api/v1/cloudroom/desktop-update/install", async (context) => {
    z.object({}).strict().parse(await context.req.json());
    if (!desktopUpdate) throw new ApiError(409, "no_desktop_update", "No downloaded update to install.");
    desktopUpdate.install = true;
    return context.json({ ok: true }, 202);
  });
  app.post("/api/v1/cloudroom/setup-step", async (context) => {
    const parsed = z.object({ step: z.enum(SETUP_STEPS), action: z.enum(SETUP_ACTIONS), detail: z.enum(SETUP_DETAILS).nullable().default(null), agents: z.array(z.enum(SETUP_AGENTS)).max(SETUP_AGENTS.length).optional() }).strict().safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_setup_step", "Invalid setup step.");
    const { agents, ...step } = parsed.data;
    const choices = step.step === "agent" && step.action === "done" ? { copy_logins: await copyLogins(deps), mac_access: await macAccess(deps) } : {};
    deps.telemetry.capture({ name: "setup_step", properties: { ...step, ...(agents ? { agents: agents.join(",") } : {}), ...choices, seconds_since_first_launch: secondsSinceFirstLaunch() } });
    return context.json({ ok: true });
  });
  app.post("/api/v1/cloudroom/settings-search-miss", async (context) => {
    const parsed = z.object({ query: z.string().max(200) }).strict().safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_settings_search", "Invalid settings search.");
    const query = parsed.data.query.trim().toLowerCase().replace(/\s+/g, " ");
    if (SAFE_SETTINGS_SEARCH.test(query)) deps.telemetry.capture({ name: "settings_search_no_results", properties: { query } });
    return context.json({ ok: true });
  });
  app.post("/api/v1/cloudroom/bug-report-clicked", (context) => {
    deps.telemetry.capture({ name: "bug_report_clicked" });
    return context.json({ ok: true });
  });
  const viewedUpgradePrompts = new Set<string>();
  app.post("/api/v1/cloudroom/upgrade-prompt", async (context) => {
    const parsed = z.object({ where: z.enum(UPGRADE_PROMPTS), action: z.enum(["viewed", "clicked"]), detail: z.enum(UPGRADE_PROMPT_DETAILS).optional() }).strict().safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_upgrade_prompt", "Invalid upgrade prompt.");
    const key = parsed.data.detail ? `${parsed.data.where}:${parsed.data.detail}` : parsed.data.where;
    if (parsed.data.action === "clicked" || !viewedUpgradePrompts.has(key)) {
      if (parsed.data.action === "viewed") viewedUpgradePrompts.add(key);
      deps.telemetry.capture({ name: "upgrade_prompt", properties: parsed.data });
    }
    return context.json({ ok: true });
  });
  const viewedLimitCards = new Set<string>();
  app.post("/api/v1/cloudroom/limit-card", async (context) => {
    const parsed = z.object({
      key: z.string().min(1).max(200),
      provider: z.string().min(1).max(100),
      execution: z.enum(["local", "cloud_sandbox"]),
      can_switch_account: z.boolean(),
      other_agents: z.number().int().min(0).max(100),
    }).strict().safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_limit_card", "Invalid limit card.");
    const { key, ...properties } = parsed.data;
    if (!viewedLimitCards.has(key)) {
      if (viewedLimitCards.size >= 1_000) viewedLimitCards.clear();
      viewedLimitCards.add(key);
      deps.telemetry.capture({ name: "limit_card", properties });
    }
    return context.json({ ok: true });
  });
  const sentCloudChoices = new Set<string>();
  app.post("/api/v1/cloudroom/cloud-choice", async (context) => {
    const parsed = z.object({ action: z.enum(CLOUD_CHOICE_ACTIONS), reason: z.enum(CLOUD_CHOICE_REASONS).nullable() }).strict().safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_cloud_choice", "Invalid cloud choice.");
    const key = `${parsed.data.action}:${parsed.data.reason}`;
    if (parsed.data.action === "picked_local" || parsed.data.action === "switched_agent" || !sentCloudChoices.has(key)) {
      sentCloudChoices.add(key);
      deps.telemetry.capture({ name: "cloud_choice", properties: parsed.data });
    }
    return context.json({ ok: true });
  });
  const featureUsageSchema = z.object({
    execution: z.enum(FEATURE_USAGE_EXECUTIONS),
    counts: z.partialRecord(z.enum(FEATURE_USAGE_KEYS), z.number().int().min(1).max(10_000)),
  }).strict();
  app.post("/api/v1/cloudroom/feature-usage", async (context) => {
    const parsed = featureUsageSchema.safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_feature_usage", "Invalid feature usage.");
    deps.telemetry.recordFeatureUsage(parsed.data.execution, parsed.data.counts);
    return context.json({ ok: true });
  });
  app.post("/api/v1/cloudroom/bug-reports", async (context) => {
    const parsed = z.object({ message: z.string().trim().min(1).max(4000), threadId: z.string().min(1).max(200).optional() }).strict().safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_request", "Feedback must be 1 to 4,000 characters. Send a longer report as several messages.");
    return context.json(await reportBug(deps, parsed.data));
  });
  app.get("/api/v1/cloudroom/account/usage-wave", async (context) => context.json({ wave: await cloudroom(deps).sandboxes.usageWave() }));
  app.get("/api/v1/cloudroom/account/usage", async (context) => context.json(await cloudroom(deps).sandboxes.usageView(context.req.query("view"))));
  app.get("/api/v1/cloudroom/threads/:id/credits", async (context) => context.json(await threadCredits(deps, context.req.param("id"))));
  app.post("/api/v1/cloudroom/account/more-usage", async (context) => {
    z.object({}).strict().parse(await context.req.json());
    return context.json(await cloudroom(deps).sandboxes.requestMoreUsage().catch((error: unknown) => {
      throw new ApiError(503, "cloud_usage_request", error instanceof Error ? error.message : String(error));
    }));
  });
  app.post("/api/v1/cloudroom/account/mac-access", async (context) => {
    const input = z.union([z.object({ level: z.enum(macAccessLevels) }).strict(), z.object({ enabled: z.boolean() }).strict()]).parse(await context.req.json());
    const level = "level" in input ? input.level : input.enabled ? "full" : "off";
    // Lowering Mac access is always fine. Raising it needs a click in the app or on a signed-in phone (ADR 0260).
    if (macAccessLevels.indexOf(level) > macAccessLevels.indexOf(await macAccess(deps) ?? "off")) assertHumanClick(context);
    await setMacAccess(deps, level);
    cloudroom(deps).applyMacAccess();
    return context.json({ ok: true });
  });
  // The website's own message (say, an invalid key) reaches the user instead of "Internal server error".
  const environment = (request: CloudEnvironmentRequest) => cloudroom(deps).sandboxes.environment(request).catch((error: unknown) => {
    throw new ApiError(error instanceof CloudroomError && error.status ? 400 : 503, "cloud_environment", error instanceof Error ? error.message : String(error));
  });
  // Cloud environment settings live on the website, so the app and the dashboard always show the same values.
  app.get("/api/v1/cloudroom/account/environment", async (context) => {
    const envId = context.req.query("envId") || undefined;
    return context.json(await environment({ action: "get", ...(envId ? { envId } : {}) }));
  });
  app.post("/api/v1/cloudroom/account/environment", async (context) => context.json(await environment(cloudEnvironmentRequestSchema.parse(await context.req.json()))));
  const autoDelete = <T>(work: Promise<T>) => work.catch((error: unknown) => {
    throw new ApiError(error instanceof CloudroomError && error.status ? 400 : 503, "cloud_auto_delete", error instanceof Error ? error.message : String(error));
  });
  // Zendo real delete: what the Core last said it's holding, for Settings. Null until a purging
  // Core has answered a sync pass, so the app shows nothing rather than zeroes it can't back up.
  app.get("/api/v1/cloudroom/account/core-storage", (context) => context.json({ storage: readCoreStorage(deps.db) }));
  app.get("/api/v1/cloudroom/account/auto-delete", async (context) => context.json(await autoDelete(readAutoDelete(deps))));
  app.post("/api/v1/cloudroom/account/auto-delete", async (context) => {
    const { days } = z.object({ days: autoDeleteDaysSchema }).strict().parse(await context.req.json());
    return context.json(await autoDelete(saveAutoDelete(deps, days)));
  });
  const threadAccess = (body: { action: "get" } | { action: "set" | "lower"; level: string }) => cloudroom(deps).sandboxes.threadAccess(body).then((value) => threadAccessSettingSchema.parse(value)).catch((error: unknown) => {
    if (error instanceof CloudroomError && error.code === HUMAN_CLICK_REQUIRED_CODE) throw new ApiError(403, HUMAN_CLICK_REQUIRED_CODE, error.message);
    throw new ApiError(error instanceof CloudroomError && error.status ? 400 : 503, "cloud_thread_access", error instanceof Error ? error.message : String(error));
  });
  app.get("/api/v1/cloudroom/account/thread-access", async (context) => context.json(await threadAccess({ action: "get" })));
  app.post("/api/v1/cloudroom/account/thread-access", async (context) => {
    const { level } = z.object({ level: threadAccessSchema }).strict().parse(await context.req.json());
    // Lowering is always fine. Raising lets Cloud agents read and message more threads, Local ones on this Mac too, so
    // it needs a click in the app or on a signed-in phone, as for Mac access (ADR 0260). Without one, the website saves
    // it only if that doesn't raise the level it holds, in the same write (`lower`), so it can't undo the user's change.
    // A separate action, so an older website refuses it instead of raising the level.
    return context.json(await threadAccess({ action: isHumanClick(context) ? "set" : "lower", level }));
  });
  // The user's own VPS (ADR 0319) lives on the website, which routes Cloud threads to it.
  const vps = (body: Parameters<ReturnType<typeof cloudroom>["sandboxes"]["vps"]>[0]) => cloudroom(deps).sandboxes.vps(body).catch((error: unknown) => {
    throw new ApiError(error instanceof CloudroomError && error.status ? 400 : 503, "cloud_vps", error instanceof Error ? error.message : String(error));
  });
  app.get("/api/v1/cloudroom/account/vps", async (context) => context.json(await vps({ action: "status" })));
  app.post("/api/v1/cloudroom/account/vps", async (context) => context.json(await vps(z.discriminatedUnion("action", [
    z.object({ action: z.enum(["code", "disconnect"]) }).strict(),
    z.object({ action: z.literal("settings"), useForCloud: z.boolean().optional(), fallback: z.boolean().optional() }).strict(),
  ]).parse(await context.req.json()))));
  // Cloud automations (ADR 0212): the website stores and runs them, so they keep running while this Mac is off.
  // A child Cloud thread shares its parent's sandbox, so the website gets the parent and the child's own session.
  app.post("/api/v1/cloudroom/account/automations", async (context) => {
    const input = z.object({ action: z.enum(["list", "create", "update", "run", "runs", "history", "delete", "hook", "unhook", "events", "ack", "settings", "report", "reports", "averages"]), thread: z.string().min(1).max(64).optional(), project: z.string().min(1).max(64).optional() }).passthrough().parse(await context.req.json());
    let body: Record<string, unknown> = input;
    // A fresh-thread loop made from a project needs no thread: this Mac sends the project's settings (ADR 20261101-004659).
    // From a Local thread, with no Cloud thread to re-prompt, it is made from that thread's project.
    const local = input.action === "create" && input.thread && !input.project ? getThread(deps.db, input.thread) : null;
    const project = input.project ?? (local && !isCloudThread(local) && !local.archivedAt && !local.deletedAt && input.new_thread !== false ? local.projectId : undefined);
    if (input.action === "create" && project && (!input.thread || !input.project && local && !isCloudThread(local))) {
      const { thread: _thread, ...rest } = input;
      const model = typeof rest.model === "string" ? rest.model : undefined;
      body = { ...rest, project, settings: await projectLoopSettings(deps, project, cloudroom(deps).sandboxes.vpsConnected, model) };
    } else if (input.action === "reports") {
      // Loops → Review (ADR 0298): a Cloud loop run's report is found by the run's request, which started its thread's session.
      const ids = z.object({ runs: z.array(z.string()).max(300), threads: z.array(z.string()).max(300) }).parse(input);
      const requests = ids.threads.flatMap((id) => binding(deps.db, id)?.startRequestId ?? []).filter((request) => CLOUD_RUN.test(request));
      body = { action: "reports", runs: [...ids.runs, ...requests] };
    } else if (input.action === "create") {
      const thread = input.thread ? getThread(deps.db, input.thread) : null;
      if (!thread || !isCloudThread(thread) || thread.archivedAt || thread.deletedAt) throw new ApiError(400, "cloud_automation", "Cloud automations need an open Cloud thread.");
      let root = thread;
      for (let parent = root.parentThreadId ? getThread(deps.db, root.parentThreadId) : null; parent && isCloudThread(parent); parent = parent.parentThreadId ? getThread(deps.db, parent.parentThreadId) : null) root = parent;
      const session = binding(deps.db, thread.id)?.sessionId;
      body = { ...input, thread: root.id, ...(session ? { session } : {}) };
    }
    const answer = await cloudroom(deps).sandboxes.automations(body).catch((error: unknown) => {
      const status = error instanceof CloudroomError ? error.status : null;
      throw new ApiError(status === 404 || status === 429 ? status : status ? 400 : 503, "cloud_automation", error instanceof Error ? error.message : String(error));
    });
    // Usage estimates: what loops with these names usually use, weighted here like every other token count.
    if (input.action === "averages") {
      const averages = (answer as { averages?: (CloudRun & { name: string; runs: number; accounts: number })[] } | null)?.averages ?? [];
      return context.json({ averages: averages.map((average) => ({ name: average.name, harness: average.harness, runs: average.runs, accounts: average.accounts, tokens: weightedRun(average) })) });
    }
    // A child's loop names the sandbox's root thread and the child's session; `session_thread_id` is that session's
    // thread here, so the sidebar marks the child (#1136). One read for the whole list.
    const loops = input.action === "list" ? (answer as { automations?: { session_id?: string | null }[] }).automations : undefined;
    if (!loops?.length) return context.json(answer);
    const threads = sessionThreads(deps.db, [...new Set(loops.flatMap((loop) => loop.session_id ?? []))]);
    return context.json({
      ...(answer as object),
      automations: loops.map((loop) => {
        const thread = loop.session_id ? threads.get(loop.session_id) : undefined;
        return thread ? { ...loop, session_thread_id: thread } : loop;
      }),
    });
  });
  // Loop usage estimates (docs/scopes/loops.md): tokens the Loops plugin's runs used, and all of the provider's.
  app.post("/api/v1/cloudroom/account/token-usage", async (context) => {
    const input = z.object({ providerId: z.string().min(1).max(100), threadIds: z.array(z.string().min(1).max(64)).max(500), threadsSince: z.number().int().nonnegative(), totalSince: z.number().int().nonnegative() }).parse(await context.req.json());
    const sandboxes = cloudroom(deps).sandboxes, account = await sandboxes.account().catch(() => null);
    const cloud = await recentCloudRuns(account && `${account.website} ${account.userId}`, () => sandboxes.automations({ action: "tokens", since: 0 }));
    return context.json(tokenUsageSince(deps.db, input, cloud));
  });
  app.post("/api/v1/cloudroom/account/snippets", async (context) => {
    if (getGateAuthKind(context) !== null) return context.json({ message: "Use the Snippets plugin on this device." }, 403);
    const body = z.record(z.string(), z.unknown()).parse(await context.req.json());
    return context.json(await cloudroom(deps).sandboxes.snippets(body) as Record<string, unknown>);
  });

  // Organizations (docs/scopes/organizations.md): the Organization plugin's requests, passed to the website as this account.
  app.post("/api/v1/cloudroom/account/org", async (context) => {
    const body = z.object({ action: z.string().min(1).max(40) }).passthrough().parse(await context.req.json());
    return context.json(await cloudroom(deps).sandboxes.org(body).catch((error: unknown) => {
      const status = error instanceof CloudroomError ? error.status : null;
      throw new ApiError(status === 403 || status === 404 || status === 409 ? status : status ? 400 : 503, "cloud_org", error instanceof Error ? error.message : String(error));
    }) as Record<string, unknown>);
  });
  // Publishing a plugin for everyone (docs/scopes/plugins.md): the folder is packed here, and the website stores it as this account.
  app.post("/api/v1/cloudroom/account/plugins", async (context) => {
    if (getGateAuthKind(context) !== null) return context.json({ message: `Publish plugins from the ${COMPUTER}, not remotely.` }, 403);
    const body = z.union([z.object({ action: z.literal("publish"), path: z.string().min(1) }), z.object({ action: z.literal("hide"), id: z.string().min(1).max(100) })]).parse(await context.req.json());
    const sandboxes = cloudroom(deps).sandboxes;
    if (!(await sandboxes.account())) throw new ApiError(401, "cloud_plugins", "Sign in to Cloudroom to publish plugins.");
    let request: Record<string, unknown> = body;
    if (body.action === "publish") {
      const tarball = await packPlugin(body.path);
      if (tarball.length > 3 * 1024 * 1024) throw new ApiError(400, "cloud_plugins", "A published plugin must be under 3 MB packed. Keep node_modules and other large files out of it with .gitignore.");
      request = { action: "publish", tarball: tarball.toString("base64") };
    }
    return context.json(await sandboxes.plugins(request).catch((error: unknown) => {
      const status = error instanceof CloudroomError ? error.status : null;
      throw new ApiError(status === 403 || status === 404 || status === 409 ? status : status ? 400 : 503, "cloud_plugins", error instanceof Error ? error.message : String(error));
    }) as Record<string, unknown>);
  });
  // Shared projects (docs/scopes/shared-projects.md): the Shared projects plugin's requests, passed to the website as this account.
  app.post("/api/v1/cloudroom/account/project-shares", async (context) => {
    const body = z.object({ action: z.string().min(1).max(40) }).passthrough().parse(await context.req.json());
    return context.json(await cloudroom(deps).sandboxes.projectShares(body).catch((error: unknown) => {
      const status = error instanceof CloudroomError ? error.status : null;
      throw new ApiError(status === 403 || status === 404 || status === 409 ? status : status ? 400 : 503, "cloud_project_shares", error instanceof Error ? error.message : String(error));
    }) as Record<string, unknown>);
  });
  // The Director's lessons, settings, and Cloud state (docs/scopes/director.md): passed to the website as this account.
  app.post("/api/v1/cloudroom/account/director", async (context) => {
    if (getGateAuthKind(context) !== null) return context.json({ message: "Use the Director plugin on this device." }, 403);
    const body = z.object({ action: z.enum(["read", "teach", "sync", "claim_ping", "save_scan", "match"]) }).passthrough().parse(await context.req.json());
    return context.json(await cloudroom(deps).sandboxes.director(body).catch((error: unknown) => {
      const status = error instanceof CloudroomError ? error.status : null;
      throw new ApiError(status === 401 || status === 403 ? status : status ? 400 : 503, "cloud_director", error instanceof Error ? error.message : String(error));
    }) as Record<string, unknown>);
  });
  // GPUs (docs/scopes/gpus.md): the GPU plugin's `room-cli gpu` steps, passed to the website as this account. Never
  // an approval: this server sends those itself, after a click on the card it shows (services/cloudroom/gpu.ts).
  app.post("/api/v1/cloudroom/account/gpu", async (context) => {
    const body = z.object({ argv: z.array(z.string().max(32_768)).max(200), thread: z.string().max(100).optional() }).strict().parse(await context.req.json());
    const service = cloudroom(deps);
    const reply = await service.sandboxes.gpu(body).catch((error: unknown) => {
      const status = error instanceof CloudroomError ? error.status : null;
      throw new ApiError(status === 403 || status === 404 || status === 409 ? status : status ? 400 : 503, "cloud_gpu", error instanceof Error ? error.message : String(error));
    }) as Record<string, unknown>;
    if (body.thread && reply.approval) service.gpuApprovals.show(body.thread, reply.approval);
    // A stop cancels a request that may still have its card open: close it now, not at the next minute's re-check.
    else if (body.thread && body.argv[0] === "stop") void service.gpuApprovals.recheck(body.thread);
    return context.json(reply);
  });
  // Cloudroom Agent (docs/scopes/cloudroom-agent.md): its plugin asks for a token that can only buy inference, signed
  // in as this account. The account's own sign-in never leaves this server.
  app.post("/api/v1/cloudroom/account/inference", async (context) => {
    return context.json(await cloudroom(deps).sandboxes.inference().catch((error: unknown) => {
      const status = error instanceof CloudroomError ? error.status : null;
      throw new ApiError(status === 401 || status === 403 ? status : 503, "cloud_inference", error instanceof Error ? error.message : String(error));
    }) as Record<string, unknown>);
  });
  // Import from this Mac: the list shows names only, and values go straight to the website.
  app.get("/api/v1/cloudroom/account/environment/mac", async (context) => context.json({ names: Object.keys(await macVariables()).sort() }));
  app.post("/api/v1/cloudroom/account/environment/mac", async (context) => {
    const { names, envId } = z.object({ names: z.array(z.string()).min(1).max(100), envId: z.string().nullable().optional() }).strict().parse(await context.req.json());
    const found = await macVariables();
    const variables = Object.fromEntries(names.flatMap(name => found[name] ? [[name, found[name]]] : []));
    if (!Object.keys(variables).length) throw new ApiError(404, "mac_variables_missing", `Those variables are no longer set in your shell on this ${COMPUTER}.`);
    return context.json(await environment({ action: "set", ...(envId ? { envId } : {}), variables }));
  });
  // Skills from this Mac that every new cloud thread gets. A change saves at once; the upload runs in the background.
  const skillList = async () => {
    const choice = await cloudSkills(deps);
    const inCloud = skillInCloud(choice);
    const skills = (await macSkills()).map(({ name, description }) => ({ name, description, cloud: inCloud(name) }));
    const service = cloudroom(deps);
    const { sandboxes } = service;
    const [copiedAt, me, devBlocked] = await Promise.all([
      sandboxes.configCopiedAt(),
      sandboxes.computerIdentity(),
      service.devProdSyncBlocked(),
    ]);
    return {
      auto: choice.auto,
      skills,
      issue: sandboxes.configIssue,
      leftOut: sandboxes.configLeftOut,
      copiedAt,
      owner: sandboxes.configOwner,
      computerId: me?.id ?? null,
      devBlocked,
    };
  };
  app.get("/api/v1/cloudroom/account/skills", async (context) => context.json(await skillList()));
  app.post("/api/v1/cloudroom/account/skills", async (context) => {
    if (await cloudroom(deps).devProdSyncBlocked()) {
      throw new ApiError(409, "cloud_skills_dev_blocked", "Dev builds don't sync skills to production cloudroom.dev. Point to a local website or set CLOUDROOM_DEV_SYNC=1.");
    }
    const input = z.union([
      z.object({ names: z.array(z.string().min(1)).min(1).max(1000), cloud: z.boolean() }).strict(),
      z.object({ auto: z.boolean() }).strict(),
      z.object({ claim: z.literal(true) }).strict(),
    ]).parse(await context.req.json());
    // One change at a time, so quick clicks never overwrite each other.
    await withCloudSkillChange(async () => {
      const choice = await cloudSkills(deps);
      if ("claim" in input) {
        const sandboxes = cloudroom(deps).sandboxes;
        const me = await sandboxes.computerIdentity();
        const wasOwner = Boolean(me && sandboxes.configOwner?.id === me.id);
        try {
          await sandboxes.copyMacConfig(skillInCloud(choice), true, true);
        } catch (error) {
          // If ownership already moved and the bundle uploaded (only a skipped-skill warning or awake push failed),
          // return 200 with skillList() so Settings reflects the new owner and displays `issue` cleanly.
          if (!wasOwner && me && sandboxes.configOwner?.id === me.id) return;
          const status = error instanceof CloudroomError && error.status ? 400 : 503;
          throw new ApiError(status, "cloud_skills_claim", error instanceof Error ? error.message : String(error));
        }
        return;
      }
      if ("auto" in input) {
        // Skills already on this Mac keep their place; only skills added later follow the new setting.
        const inCloud = skillInCloud(choice);
        for (const { name } of await macSkills()) choice.chosen[name] = inCloud(name);
        choice.auto = input.auto;
      } else for (const name of input.names) choice.chosen[name] = input.cloud;
      await setCloudSkills(deps, choice);
      void cloudroom(deps).sandboxes.copyMacConfig(skillInCloud(choice), true).catch((error: unknown) => deps.logger.warn({ error }, "Skills could not be copied to cloud sandboxes"));
    });
    return context.json(await skillList());
  });
  // CLIs on this Mac that Cloudroom knows how to install in a sandbox. The app adds them to the setup script.
  app.get("/api/v1/cloudroom/account/clis", (context) => context.json({ clis: macClis() }));
  // MCP servers from this Mac. The Cloud environment answer says which are in the cloud; their keys go straight to the website.
  // `signIn` marks cloud servers that use OAuth: "needed" until the user signs in once for the cloud, then "done".
  app.get("/api/v1/cloudroom/account/mcp", async (context) => {
    const servers = await macMcpServers();
    const signIns = await cloudroom(deps).sandboxes.mcpSignIns(servers).catch((): Record<string, "needed" | "done"> => ({}));
    return context.json({ servers: servers.map(({ name, server }) => ({ name, macOnly: !server, ...(signIns[name] ? { signIn: signIns[name] } : {}) })) });
  });
  // The browser sign-in returns to this Mac; the tokens go straight to the website and never reach the app.
  app.post("/api/v1/cloudroom/account/mcp/sign-in", async (context) => {
    const { name } = z.object({ name: z.string().min(1) }).strict().parse(await context.req.json());
    const account = await cloudroom(deps).sandboxes.account();
    if (!account) throw new ApiError(409, "cloud_mcp", "Sign in to Cloudroom first.");
    const server = (await macMcpServers()).find(entry => entry.name === name)?.server ?? null;
    if (!isRemoteMcp(server)) throw new ApiError(400, "cloud_mcp", `${name} doesn't use a sign-in Cloudroom can do.`);
    const redirect = `${new URL(context.req.url).origin}/api/v1/cloudroom/account/mcp/callback`;
    return context.json({ url: await startMcpSignIn(name, server, redirect, account).catch((error: unknown) => {
      throw new ApiError(error instanceof CloudroomError && error.status ? 400 : 503, "cloud_mcp", error instanceof Error ? error.message : String(error));
    }) });
  });
  app.get("/api/v1/cloudroom/account/mcp/callback", async (context) => {
    const escape = (text: string) => text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);
    const page = (title: string, detail: string) => context.html(`<!doctype html><meta charset="utf-8"><title>${escape(title)}</title><body style="font:15px system-ui;margin:15vh auto;max-width:28rem;padding:0 1rem;text-align:center"><h1 style="font-size:20px">${escape(title)}</h1><p>${escape(detail)}</p></body>`);
    try {
      const sandboxes = cloudroom(deps).sandboxes;
      const { name, server, signIn, account } = await finishMcpSignIn(new URL(context.req.url).searchParams, await sandboxes.account());
      await sandboxes.saveMcpSignIn(name, server, signIn, account);
      return page(`Signed in to ${name}`, "Claude Code cloud threads can use it from their next message. You can close this tab.");
    } catch (error) {
      deps.logger.warn({ error: error instanceof Error ? error.message : String(error) }, "Cloud MCP sign-in failed");
      return page("Sign-in didn't finish", `${error instanceof Error ? error.message : String(error)} Try again in Cloudroom.`);
    }
  });
  app.post("/api/v1/cloudroom/account/mcp", async (context) => {
    const { names, cloud, envId } = z.object({ names: z.array(z.string().min(1)).min(1).max(50), cloud: z.boolean(), envId: z.string().nullable().optional() }).strict().parse(await context.req.json());
    return context.json(await cloudroom(deps).sandboxes.setMacMcp(names, cloud, envId).catch((error: unknown) => {
      throw new ApiError(error instanceof CloudroomError && error.status ? 400 : 503, "cloud_mcp", error instanceof Error ? error.message : String(error));
    }));
  });
  app.post("/api/v1/cloudroom/account/copy-logins", async (context) => {
    const input = z.object({ enabled: z.boolean() }).strict().parse(await context.req.json());
    await setCopyLogins(deps, input.enabled);
    if (input.enabled) cloudroom(deps).resetSignInCopy();
    return context.json({ ok: true });
  });
  // Settings → General → DeepAPI: whether DeepAPI is paid from the account's Cloud Credits (ADR 20261115-235507).
  app.post("/api/v1/cloudroom/account/deepapi", async (context) => {
    const input = z.object({ enabled: z.boolean() }).strict().parse(await context.req.json());
    await cloudroom(deps).sandboxes.copyDeepapiKey(input.enabled);
    return context.json({ ok: true });
  });
  app.post("/api/v1/cloudroom/vm/run", async (context) => {
    const problem = browserRequestProblem(context, deps, { requireJsonForMutation: true });
    if (problem) return context.json({ message: "Use the local Cloudroom app or CLI." }, problem.status);
    const { threadId, ...input } = z.object({ command: z.string().min(1).max(65536), stdin: z.string().max(32 * 1024 * 1024).regex(/^(?:[0-9a-f]{2})*$/).optional(), cwd: z.string().min(1).max(4096).optional(), threadId: z.string().min(1).max(200).optional() }).strict().parse(await context.req.json());
    return context.json(await cloudroom(deps).runOnVm(input, threadId, context.req.raw.signal));
  });
  const claudeStatus = async () => withClaudeTokenRun(await cloudroom(deps).claudeAuth());
  app.get("/api/v1/cloudroom/account/claude", async context => context.json(await claudeStatus()));
  app.post("/api/v1/cloudroom/account/claude/setup-token", async context => {
    const problem = browserRequestProblem(context, deps, { requireJsonForMutation: true });
    if (problem) return context.json({ message: "Use the local Cloudroom app." }, problem.status);
    const { requestId } = z.object({ requestId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/) }).strict().parse(await context.req.json());
    // The token is written only to the Cloudroom sign-in this started under (#1924).
    const owner = await cloudroom(deps).loginOwner();
    await connectClaude(requestId, async token => cloudroom(deps).claudeAuth("token", requestId, token, await claudePlan(), false, owner), deps);
    return context.json(await claudeStatus());
  });
  // The Accounts plugin names the accounts a switch moves between, for the line it leaves in limited threads.
  const switchedSchema = z.object({ from: z.string().min(1).max(320), to: z.string().min(1).max(320) }).strict().optional();
  // The Accounts plugin saves the account in use as the Cloud login (ADR 0197).
  app.post("/api/v1/cloudroom/account/claude/token", async context => {
    const problem = browserRequestProblem(context, deps, { requireJsonForMutation: true });
    if (problem) return context.json({ message: "Use the local Cloudroom app." }, problem.status);
    const input = z.object({ requestId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), token: z.string().regex(/^sk-ant-oat[A-Za-z0-9_-]{20,}$/), plan: z.string().regex(/^[a-z_]{1,32}$/).optional(), follow: z.boolean().optional(), switched: switchedSchema }).strict().parse(await context.req.json());
    noteCloudAccountSwitch("claude-code", input.switched);
    const status = await cloudroom(deps).claudeAuth("token", input.requestId, input.token, input.plan, input.follow).catch((error: unknown) => {
      forgetCloudAccountSwitch("claude-code");
      throw error;
    });
    if (status.state !== "connected") forgetCloudAccountSwitch("claude-code");
    cloudroom(deps).restartAwake("claude-code");
    return context.json(status);
  });
  app.post("/api/v1/cloudroom/account/claude/key", async context => {
    const parsed = z.object({ requestId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), apiKey: z.string().refine(isClaudeApiKey) }).strict().safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_claude_key", "Paste an Anthropic API key from the Claude Console. It starts with sk-ant-.");
    return context.json(await cloudroom(deps).claudeAuth("key", parsed.data.requestId, parsed.data.apiKey));
  });
  for (const action of ["login", "cancel", "complete"] as const) {
    app.post(`/api/v1/cloudroom/account/claude/${action}`, async context => {
      const input = z.object({ requestId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), ...(action === "complete" ? { code: z.string().min(1).max(2048), state: z.string().min(1).max(512) } : {}) }).strict().parse(await context.req.json());
      if (action === "cancel" && cancelClaudeToken()) return context.json(await claudeStatus());
      return context.json(await cloudroom(deps).claudeAuth(action, input.requestId, "code" in input ? String(input.code) : undefined, "state" in input ? String(input.state) : undefined));
    });
  }
  app.get("/api/v1/cloudroom/account/cursor", async context => context.json(await cloudroom(deps).cursorAuth()));
  app.post("/api/v1/cloudroom/account/antigravity", async context => {
    const problem = browserRequestProblem(context, deps, { requireJsonForMutation: true });
    if (problem) return context.json({ message: "Use the local Cloudroom app." }, problem.status);
    const ticket = z.string().min(1).max(4096), requestId = z.string().uuid();
    const input = z.discriminatedUnion("action", [
      z.object({ action: z.literal("status") }).strict(),
      z.object({ action: z.literal("refresh") }).strict(),
      z.object({ action: z.literal("disconnect") }).strict(),
      z.object({ action: z.literal("begin"), requestId }).strict(),
      z.object({ action: z.literal("complete"), ticket, code: z.string().min(1).max(4096) }).strict(),
      z.object({ action: z.literal("cancel"), ticket }).strict(),
      z.object({ action: z.literal("key"), requestId, apiKey: z.string().min(1).max(4096) }).strict(),
      z.object({
        action: z.literal("sync"),
        oauth: z.record(z.string(), z.unknown()),
        catalog: z.string().max(32768).optional(),
        switched: switchedSchema,
      }).strict(),
    ]).safeParse(await context.req.json().catch(() => null));
    if (!input.success) throw new ApiError(400, "invalid_antigravity_auth", "Invalid Antigravity sign-in request.");
    if (input.data.action === "sync") {
      const { switched, ...payload } = input.data;
      noteCloudAccountSwitch("acp-antigravity", switched);
      const result = await cloudroom(deps).antigravityLogin(payload).catch((error: unknown) => {
        forgetCloudAccountSwitch("acp-antigravity");
        throw error;
      });
      if (!result.connected) forgetCloudAccountSwitch("acp-antigravity");
      return context.json(result);
    }
    return context.json(await cloudroom(deps).antigravityLogin(input.data));
  });
  for (const action of ["login", "cancel", "key"] as const) {
    app.post(`/api/v1/cloudroom/account/cursor/${action}`, async context => {
      const schema = z.object({ requestId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), ...(action === "key" ? { apiKey: z.string().min(1).max(4096).regex(/^[!-~]+$/) } : {}) }).strict();
      const parsed = schema.safeParse(await context.req.json().catch(() => null));
      if (!parsed.success) throw new ApiError(400, "invalid_cursor_auth", "Invalid Cursor account request.");
      const input = parsed.data;
      return context.json(await cloudroom(deps).cursorAuth(action, input.requestId, "apiKey" in input ? String(input.apiKey) : undefined));
    });
  }
  // The Accounts plugin's Cursor account in use becomes the Cloud login; `null` goes back to this computer's own login.
  app.post("/api/v1/cloudroom/account/cursor/account", async context => {
    const problem = browserRequestProblem(context, deps, { requireJsonForMutation: true });
    if (problem) return context.json({ message: "Use the local Cloudroom app." }, problem.status);
    const parsed = z.object({ requestId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), apiKey: z.string().min(1).max(4096).regex(/^[!-~]+$/).nullable(), follow: z.boolean().optional(), switched: switchedSchema }).strict().safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_cursor_auth", "Invalid Cursor account request.");
    noteCloudAccountSwitch("acp-cursor", parsed.data.switched);
    const status = await cloudroom(deps).cursorAccount(parsed.data.requestId, parsed.data.apiKey, parsed.data.follow).catch((error: unknown) => {
      forgetCloudAccountSwitch("acp-cursor");
      throw error;
    });
    if (status.state !== "connected") forgetCloudAccountSwitch("acp-cursor");
    return context.json(status);
  });
  app.post("/api/v1/cloudroom/account/pi/key", async context => {
    const parsed = z.object({ provider: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/), apiKey: z.string().min(1).max(8192).regex(/^[!-~]+$/) }).strict().safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_pi_auth", "Invalid Pi key request.");
    return context.json(await cloudroom(deps).piApiKey(parsed.data.provider, parsed.data.apiKey));
  });
  app.get("/api/v1/cloudroom/account/codex", async context => context.json(await cloudroom(deps).codexAuth()));
  // Agents Cloud refused for their login, with the threads and loops waiting on each (the "disconnected in Cloud" banner).
  app.get("/api/v1/cloudroom/cloud-logins", async context => context.json({ issues: await cloudroom(deps).cloudLogins() }));
  // The Accounts plugin's Codex accounts (ADR 0195). Responses never hold tokens.
  app.post("/api/v1/cloudroom/account/codex-accounts", async context => {
    const problem = browserRequestProblem(context, deps, { requireJsonForMutation: true });
    if (problem) return context.json({ message: "Use the local Cloudroom app." }, problem.status);
    const id = z.string().min(1).max(100);
    const parsed = z.discriminatedUnion("action", [
      z.object({ action: z.enum(["list", "start"]) }).strict(),
      z.object({ action: z.literal("poll"), sessionId: id }).strict(),
      z.object({ action: z.literal("use"), id: id.nullable() }).strict(),
      z.object({ action: z.literal("remove"), id }).strict(),
      z.object({ action: z.literal("rename"), id, name: z.string().max(60) }).strict(),
      z.object({ action: z.literal("move"), id, direction: z.enum(["up", "down"]) }).strict(),
    ]).safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_codex_accounts", "Invalid Codex accounts request.");
    const result = await cloudroom(deps).codexAccounts.request(parsed.data);
    // Adding or picking a Codex account connects Codex again (ADR 0327).
    if (parsed.data.action === "use" || (parsed.data.action === "poll" && (result as { status?: string }).status === "complete")) await markLogin(deps, "codex", null);
    return context.json(result);
  });
  app.post("/api/v1/cloudroom/account/codex/method", async context => {
    const parsed = z.object({ method: z.enum(["subscription", "api_key"]) }).strict().safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_codex_auth_method", "Invalid Codex login choice.");
    return context.json(await cloudroom(deps).codexAuthMethod(parsed.data.method));
  });
  for (const action of ["login", "cancel"] as const) {
    app.post(`/api/v1/cloudroom/account/codex/${action}`, async context => {
      const input = z.object({ requestId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/) }).strict().parse(await context.req.json());
      return context.json(await cloudroom(deps).codexAuth(action, input.requestId));
    });
  }
  const macCodexStatus = (run: ReturnType<typeof macCodexLogin>) =>
    !run ? { state: "idle" as const } : !run.done ? { state: "waiting" as const, installing_since: run.installingSince, verification_url: run.url } : run.error ? { state: "error" as const, message: run.error } : { state: "done" as const };
  app.post("/api/v1/cloudroom/mac/codex-login", async context => {
    await markLogin(deps, "codex", null);
    return context.json(macCodexStatus(startMacCodexLogin(deps)));
  });
  app.get("/api/v1/cloudroom/mac/codex-login", context => context.json(macCodexStatus(macCodexLogin())));
  app.delete("/api/v1/cloudroom/mac/codex-login", context => {
    cancelMacCodexLogin();
    return context.json({ state: "idle" as const });
  });
  app.get("/api/v1/cloudroom/mac/agents", async context => {
    const [agents, warnings] = await Promise.all([macSignedInAgents(), macAgentWarnings()]);
    return context.json({ agents, installed: macInstalledAgents(), warnings });
  });
  // Account-wide read: like other GETs, outside the thread mutation table.
  app.get("/api/v1/cloudroom/skills", async (context) => {
    return context.json(await cloudroom(deps).skills(context.req.raw.signal));
  });
  // War Room fork (Tweak #23): the browser-target preference lives on the
  // connected core (warroom.browserTarget), so both of the user's apps
  // agree and the core-side mirror can hand it to agents. GET returns the
  // effective target — "server" when the preference is unset.
  app.get("/api/v1/cloudroom/warroom/browser-target", async context => {
    return context.json({ target: await cloudroom(deps).browserTarget() });
  });
  app.post("/api/v1/cloudroom/warroom/browser-target", async context => {
    const problem = browserRequestProblem(context, deps, { requireJsonForMutation: true });
    if (problem) return context.json({ message: "Use the local Zendo app." }, problem.status);
    const parsed = z.object({ target: z.enum(["server", "mac"]) }).strict().safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_browser_target", "Invalid browser target request.");
    return context.json({ target: await cloudroom(deps).setBrowserTarget(parsed.data.target) });
  });
  // Build 84: Provider Usage travels the real app -> Core channel. The receipts
  // credential stays in the Core host's token file, never in app settings.
  app.get("/api/v1/cloudroom/warroom/usage-quotas", async context => {
    try {
      return context.json(await cloudroom(deps).usageQuotas(context.req.raw.signal));
    } catch (error) {
      throw new ApiError(502, "usage_quotas_unavailable", error instanceof Error ? error.message : "The usage service couldn't be reached.");
    }
  });
  // Build 56: the catalogue comes through a server, never the renderer.
  app.get("/api/v1/cloudroom/warroom/openrouter-models", async context => {
    try {
      return context.json(await cloudroom(deps).openrouterModels(context.req.query("refresh") === "1"));
    } catch (error) {
      throw new ApiError(502, "openrouter_unavailable", error instanceof Error ? error.message : "The OpenRouter catalogue couldn't be fetched.");
    }
  });
  // Build 77: the model picker's "Refresh model lists" button. The Core
  // does the re-probing; this route only forwards its per-harness
  // report. Nothing here caches the answer.
  app.post("/api/v1/cloudroom/warroom/catalog-refresh", async context => {
    z.object({}).strict().parse(await context.req.json().catch(() => ({})));
    try {
      return context.json(await cloudroom(deps).catalogRefresh());
    } catch (error) {
      throw new ApiError(502, "catalog_refresh_unavailable", error instanceof Error ? error.message : "The catalogue refresh couldn't reach the Core.");
    }
  });
  app.get("/api/v1/cloudroom/local-models", async context => context.json(await getLocalModelsSnapshot(deps)));
  app.get("/api/v1/cloudroom/local-models/downloads", context => context.json(localModelDownloads(deps)));
  app.post("/api/v1/cloudroom/local-models/download", async context => {
    const body = z.union([
      z.object({ action: z.literal("download"), modelId: z.string().min(1), engine: z.enum(["ollama", "lmstudio", "llamacpp"]).optional() }).strict(),
      z.object({ action: z.literal("cancel"), modelId: z.string().min(1).optional() }).strict(),
      z.object({ action: z.literal("ack"), modelId: z.string().min(1).optional() }).strict(),
      z.object({ action: z.literal("use"), modelId: z.string().min(1), detectedModelId: z.string().min(1), engine: z.enum(["ollama", "lmstudio", "llamacpp", "vllm", "mlx"]) }).strict(),
    ]).parse(await context.req.json());
    if (body.action === "cancel" || body.action === "ack") return context.json(removeLocalModelDownloads(deps, body.modelId));
    if (body.action === "use") return context.json(await useDetectedLocalModel(deps, { modelId: body.modelId, detectedModelId: body.detectedModelId, engine: body.engine }));
    return context.json(await startLocalModelDownload(deps, { modelId: body.modelId, ...(body.engine ? { engine: body.engine } : {}) }), 202);
  });
  app.post("/api/v1/cloudroom/mac/logins", async context => { await cloudroom(deps).copyLoginsNow(); return context.json({ ok: true }); });
  app.post("/api/v1/cloudroom/mac/hermes-login", async context => {
    const problem = browserRequestProblem(context, deps, { requireJsonForMutation: true });
    if (problem) return context.json({ message: "Use the local Cloudroom app." }, problem.status);
    const parsed = z.object({ provider: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/), apiKey: z.string().regex(/^[\w.:-]{8,500}$/).optional() }).strict().safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_hermes_login", "That doesn't look like an API key.");
    await macHermesSignIn(parsed.data.provider, parsed.data.apiKey).catch((error: Error) => { throw new ApiError(400, "hermes_login", error.message); });
    return context.json({ ok: true });
  });
  app.get("/api/v1/cloudroom/account/github", async context => context.json(await githubAuth(deps)));
  app.post("/api/v1/cloudroom/account/github/mac", async context => {
    const problem = browserRequestProblem(context, deps, { requireJsonForMutation: true });
    if (problem) return context.json({ message: "Use the local Cloudroom app." }, problem.status);
    const body = await context.req.json().catch(() => null);
    const parsed = z.object({ expectedLogin: z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/).nullish() }).strict().safeParse(body);
    if (!parsed.success) throw new ApiError(400, "invalid_github_mac", "Invalid GitHub request.");
    return context.json(await copyMacGithub(deps, parsed.data.expectedLogin));
  });
  app.get("/api/v1/cloudroom/account/github/account", async context => context.json(await githubAccount(deps)));
  app.post("/api/v1/cloudroom/account/github/disconnect", async context => { await disconnectGithub(deps); return context.json({ ok: true }); });
  const agentId = (context: { req: { param: (name: string) => string | undefined } }) => z.string().min(1).max(100).parse(context.req.param("providerId"));
  app.post("/api/v1/cloudroom/account/agents/:providerId/disconnect", async context => {
    const { remove, macOnly } = z.object({ remove: z.boolean().default(false), macOnly: z.boolean().default(false) }).strict().parse(await context.req.json().catch(() => ({})));
    // `macOnly`: the Accounts page removes "This Mac" and keeps the added accounts.
    await (macOnly ? signOutMac(deps, agentId(context)) : disconnectAgent(deps, plugins, agentId(context), remove));
    return context.json({ ok: true });
  });
  app.post("/api/v1/cloudroom/account/agents/:providerId/restore", async context => {
    await restoreAgent(deps, agentId(context));
    return context.json({ ok: true });
  });
  app.post("/api/v1/cloudroom/account/previews/check", async context => { cloudroom(deps).retryPreviews(); await checkPreviewsNow(deps); return context.json({ ok: true }); });
  app.post("/api/v1/cloudroom/account/project-suggestion", async context => {
    const input = z.object({ prompt: z.string().min(1).max(20_000), projectId: z.string().min(1) }).strict().parse(await context.req.json());
    const projectId = await projectSuggestion(deps, input.prompt, input.projectId).catch((error: unknown) => {
      deps.logger.debug({ error }, "Project suggestion failed");
      return null;
    });
    return context.json({ projectId });
  });
  app.post("/api/v1/cloudroom/account/prompt-suggestion", async context => {
    const { threadId } = z.object({ threadId: z.string().min(1).max(200) }).strict().parse(await context.req.json());
    return context.json({ suggestion: await promptSuggestion(deps, threadId, context.req.raw.signal) });
  });
  app.post("/api/v1/cloudroom/account/prompt-suggestion/event", async context => {
    const input = z.object({ threadId: z.string().min(1).max(200), action: z.enum(["shown", "accepted"]) }).strict().parse(await context.req.json());
    await promptSuggestionEvent(deps, input.threadId, input.action);
    return context.json({ ok: true });
  });
  app.post("/api/v1/cloudroom/account/skill-suggestion", async context => {
    const { threadId } = z.object({ threadId: z.string().min(1).max(200) }).strict().parse(await context.req.json());
    return context.json({ suggestion: await skillSuggestion(deps, threadId) });
  });
  app.post("/api/v1/cloudroom/account/skill-suggestion/event", async context => {
    const input = z.object({ threadId: z.string().min(1).max(200), action: z.enum(["shown", "accepted", "dismissed"]) }).strict().parse(await context.req.json());
    await skillSuggestionEvent(deps, input.threadId, input.action);
    return context.json({ ok: true });
  });
  app.post("/api/v1/cloudroom/account/search-rank", async context => {
    const item = z.object({ id: z.string().min(1).max(200), title: z.string().max(500), text: z.string().max(2_000) }).strict();
    const input = z.object({ query: z.string().min(1).max(500), items: z.array(item).min(1).max(1_500) }).strict().parse(await context.req.json());
    const off = { probabilities: null, ranked: [] };
    // Smart search (docs/scopes/search.md): nothing leaves the Mac unless the plan is confirmed paid and the switch isn't off.
    const plan = cloudroom(deps).sandboxes.currentPlan();
    if (plan === null || plan === "free" || readUiPreferences(deps)["search.smart"].value === false) return context.json(off);
    const rank = await cloudroom(deps).sandboxes.searchRank(input, context.req.raw.signal).catch((error: unknown) => {
      deps.logger.debug({ error }, "Search rank failed");
      return off;
    });
    return context.json(rank);
  });
  app.post("/api/v1/cloudroom/account/deep-search", async context => {
    const { query } = z.object({ query: z.string().trim().min(1).max(500) }).strict().parse(await context.req.json());
    return context.json({ threads: await deepSearch(deps, query, context.req.raw.signal) });
  });
  app.post("/api/v1/cloudroom/account/gitlab", async context => {
    const input = z.object({action:z.enum(["status","start","cancel","disconnect"])}).strict().parse(await context.req.json());
    return context.json(await cloudroom(deps).sandboxes.gitlabConnection(input.action).catch(gitlabRouteError));
  });
  app.post("/api/v1/cloudroom/account/gitlab/check", async context => {
    const {repo}=z.object({repo:z.string().max(1024)}).strict().parse(await context.req.json());
    return context.json(await cloudroom(deps).sandboxes.gitlabCheck(repo).catch(gitlabRouteError));
  });
  for (const action of ["login", "cancel"] as const) {
    app.post(`/api/v1/cloudroom/account/github/${action}`, async context => {
      // `repos` stays accepted for older clients, though login always uses the GitHub App now.
      const input = z.object({ requestId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), repos: z.boolean().optional(), mode: z.enum(["default", "add"]).optional(), envId: z.string().nullable().optional() }).strict().parse(await context.req.json());
      return context.json(await githubAuth(deps, action, input.requestId, input.mode ? { mode: input.mode, envId: input.envId ?? null } : undefined));
    });
  }
  app.post("/api/v1/cloudroom/account/sign-in", async (context) => context.json(await cloudroomAccount(deps).signIn(await context.req.json())));
  app.post("/api/v1/cloudroom/account/cancel", (context) => { cloudroomAccount(deps).cancel(); return context.json({ ok: true }); });
  app.post("/api/v1/cloudroom/account/logout", async (context) => { await cloudroomAccount(deps).logout(); return context.json({ ok: true }); });
  app.get("/api/v1/cloudroom", async (context) => context.json(await cloudroom(deps).status()));
  app.post("/api/v1/cloudroom", async (context) => {
    const problem = browserRequestProblem(context, deps, { requireJsonForMutation: true });
    if (problem) return context.json({ message: "Use the local Cloudroom app or CLI." }, problem.status);
    await cloudroom(deps).configure(await context.req.json());
    // A browser sign-in still open would replace this Core with a hosted account if the user finished it.
    cloudroomAccount(deps).cancel();
    return context.json(await cloudroom(deps).status(true));
  });
  app.get("/api/v1/cloudroom/threads/:id", async (context) => {
    const id = context.req.param("id");
    const status = cloudroom(deps).threadStatus(id);
    const thread = getThread(deps.db, id);
    if (!status || !thread) return context.json(null);
    return context.json(status);
  });
  app.get("/api/v1/cloudroom/threads/:id/delivery/:requestId", async (context) => {
    const { id, requestId } = context.req.param();
    context.header("Cache-Control", "no-store");
    return context.json(await cloudroom(deps).messageDelivery(id, requestId));
  });
  app.get("/api/v1/cloudroom/threads/:id/workspace", async (context) => context.json(await cloudroom(deps).threadWorkspace(context.req.param("id"), context.req.raw.signal)));
  // The edit boundary pill. A change is a human decision about what an agent may touch, so it
  // takes the same human-click check the other consequential routes do.
  app.get("/api/v1/cloudroom/threads/:id/boundary", async (context) => context.json(await cloudroom(deps).threadBoundary(context.req.param("id"), context.req.raw.signal)));
  app.get("/api/v1/cloudroom/threads/:id/boundary/folders", async (context) => {
    const path = context.req.query("path") ?? "";
    if (!path.startsWith("/code/") && path !== "/code") throw new ApiError(400, "invalid_boundary_path", "The folder browser only looks under /code.");
    return context.json(await cloudroom(deps).boundaryFolders(context.req.param("id"), path, context.req.raw.signal));
  });
  app.post("/api/v1/cloudroom/threads/:id/boundary", async (context) => {
    assertHumanClick(context);
    const parsed = z.object({
      mode: z.enum(["project", "custom", "full"]),
      folders: z.array(z.string().max(500)).max(32),
    }).strict().safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "invalid_boundary", "That boundary doesn't look right.");
    return context.json(await cloudroom(deps).setThreadBoundary(context.req.param("id"), parsed.data));
  });
  app.post("/api/v1/cloudroom/threads/:id/retry-hermes", async (context) => {
    const problem = browserRequestProblem(context, deps, { requireJsonForMutation: true });
    if (problem) return context.json({ message: "Use the local Cloudroom app or CLI." }, problem.status);
    await cloudroom(deps).retryHermes(context.req.param("id"));
    return context.json({ ok: true });
  });
  app.post("/api/v1/cloudroom/threads/:id/retry-start", async (context) => {
    const problem = browserRequestProblem(context, deps, { requireJsonForMutation: true });
    if (problem) return context.json({ message: "Use the local Cloudroom app or CLI." }, problem.status);
    await cloudroom(deps).retryStart(context.req.param("id"));
    return context.json({ ok: true });
  });
  app.post("/api/v1/cloudroom/threads/:id/clear-disk", async (context) => {
    const problem = browserRequestProblem(context, deps, { requireJsonForMutation: true });
    if (problem) return context.json({ message: "Use the local Cloudroom app or CLI." }, problem.status);
    return context.json(await cloudroom(deps).clearDisk(context.req.param("id")));
  });
  app.post("/api/v1/cloudroom/threads/:id/move", async (context) => {
    const problem = browserRequestProblem(context, deps, { requireJsonForMutation: true });
    if (problem) return context.json({ message: "Use the local Cloudroom app or CLI." }, problem.status);
    await cloudroom(deps).moveToCloud(context.req.param("id"));
    return context.json({ ok: true });
  });
  app.post("/api/v1/cloudroom/threads/:id/from-copy", async (context) => {
    const problem = browserRequestProblem(context, deps, { requireJsonForMutation: true });
    if (problem) return context.json({ message: "Use the local Cloudroom app or CLI." }, problem.status);
    await cloudroom(deps).continueFromCopy(context.req.param("id"));
    return context.json({ ok: true });
  });
  app.post("/api/v1/cloudroom/threads/:id/retry-copy", async (context) => {
    const result = await cloudroom(deps).retryCopy(context.req.param("id"));
    return context.json({ ok: true, ...result });
  });
  app.post("/api/v1/cloudroom/threads/:id/wake", async (context) => {
    const { reason } = await context.req.json<{ reason?: unknown }>().catch(() => ({ reason: undefined }));
    const id = context.req.param("id");
    if (reason === "retry") {
      void cloudroom(deps).retryReconnect(id).catch(() => {});
      return context.json({ ok: true }, 202);
    }
    void cloudroom(deps).wakeAhead(id, reason === "typing" ? "thread_typing" : "thread_view", reason !== "hover").catch(() => {});
    return context.json({ ok: true }, 202);
  });
  app.post("/api/v1/cloudroom/preload", async (context) => {
    const { threads } = await context.req.json<{ threads?: unknown }>().catch(() => ({ threads: undefined }));
    const ids = Array.isArray(threads) ? threads.filter((id): id is string => typeof id === "string").slice(0, 50) : [];
    if (ids.length) void cloudroom(deps).preload(ids).catch(() => {});
    return context.json({ ok: true }, 202);
  });
  const guard: MiddlewareHandler = async (context, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(context.req.method)) return next();
    // This runs before publicApi's browser guard, and the Cloud handlers below answer on their own, so check here too.
    const problem = browserRequestProblem(context, deps);
    if (problem) return context.json({ message: "Use the local Cloudroom app or CLI." }, problem.status);
    const id = context.req.param("id");
    if (!id) return next();
    const thread = getThread(deps.db, id);
    if (!thread || !isCloudThread(thread)) return next();
    const path = context.req.path.slice(`/api/v1/threads/${thread.id}`.length);
    if (context.req.method === "PATCH" && path === "") {
      const body = await context.req.json<unknown>();
      // A model or harness change switches the thread in place (ADR 0211); a new parent is saved to the website first.
      // Visibility, like the section, is sidebar state on this computer only (#2210).
      if (body && typeof body === "object" && !Array.isArray(body) && Object.keys(body).every((key) => ["title", "reasoningLevel", "model", "providerId", "parentThreadId", "sectionId", "visibility", "resend", "idleSessionOnly", "shortMode", "leanMode"].includes(key))) {
        const parentId = (body as { parentThreadId?: unknown }).parentThreadId;
        if (parentId === undefined || parentId === thread.parentThreadId || thread.deletedAt || (parentId !== null && typeof parentId !== "string") || !updateThreadRequestSchema.safeParse(body).success) return next();
        if (["model", "providerId", "reasoningLevel"].some((key) => key in body)) return context.json({ message: "Change a Cloud thread's parent on its own, then change its model.", code: "cloudroom_parent_alone" }, 400);
        const sectionId = (body as { sectionId?: unknown }).sectionId;
        if (typeof sectionId === "string" && !getThreadSectionById(deps.db, sectionId)) throw new ApiError(404, "section_not_found", "Section not found");
        const saved = binding(deps.db, thread.id), newParent = typeof parentId === "string" ? binding(deps.db, parentId) : null;
        const sandbox = saved && sandboxThread(saved.coreUrl);
        const onVm = Boolean(saved && !sandbox);
        const ownSandbox = sandbox === thread.id;
        const sameCore = ownSandbox && parentId !== thread.id && newParent?.coreUrl === saved?.coreUrl;
        // Zendo sync: a thread on the self-hosted Core changes its parent here, and the edit syncs like
        // any other. A local parent stays a local fact — the Core is never told about that thread.
        if (onVm) {
          if (typeof parentId === "string") assertValidParentThread(deps, { childThreadId: thread.id, parentThreadId: parentId, cloudChild: true });
          return next();
        }
        if (parentId === null ? !onVm : ownSandbox && !sameCore) {
          if (typeof parentId === "string") assertValidParentThread(deps, { childThreadId: thread.id, parentThreadId: parentId, cloudChild: true });
          for (const own of [saved, newParent]) if (own) await cloudroom(deps).requireOwnThread(own);
          await cloudroom(deps).changeParent(thread.id, parentId as string | null, () => next());
          return;
        }
        return context.json({ message: sameCore ? "A Cloud thread can't move under a thread that shares its sandbox." : onVm ? "A thread on your cloud VM can't change its parent." : `Only a Cloud thread in its own sandbox can ${thread.parentThreadId ? "move under another parent. Clear its parent (--clear-parent-thread) to make it top-level." : "get a parent."}`, code: "cloudroom_unsupported" }, 409);
      }
    }
    // The table at the top of this file decides, and a test keeps it
    // complete against the real route table. "guard" falls through to
    // the handlers just below; native is refused at the bottom, exactly
    // as before. Unlisted is a different fact: because the test holds
    // the table equal to every mutating thread route that exists, an
    // unlisted mutation names a route that isn't there at all, so it
    // answers 404 here rather than the native refusal. The guard still
    // never passes it on -- build 76's live absence case caught the old
    // shape, where a removed App route and a blocked local action were
    // indistinguishable on a server thread.
    const mutation = cloudThreadMutation(context.req.method, path);
    if (mutation === null) return context.json({ message: "Not found" }, 404);
    if (mutation === "cloud") return next();
    if (context.req.method === "POST" && (path === "/goal" || path === "/goal/clear")) {
      const goal = path === "/goal" ? threadGoalSetRequestSchema.parse(await context.req.json()) : { clear: true };
      await cloudroom(deps).goal(thread, goal);
      return context.json({ ok: true });
    }
    if (context.req.method === "POST" && /^\/queued-messages\/[^/]+\/send$/.test(path)) {
      return context.json(await cloudroom(deps).sendQueued(thread, path.split("/")[2]!));
    }
    // `thread retry` is a Local action; name the Cloud recovery instead of the generic refusal (#1325).
    if (context.req.method === "POST" && path === "/retry") {
      // A rejected start, prompt or side chat alike, is the one retryStart() accepts.
      const recovery = thread.deletedAt ? "This Cloud thread has been deleted and cannot be retried."
        : thread.archivedAt ? `Restore it first with \`room-cli thread unarchive ${thread.id}\`.`
        : !binding(deps.db, thread.id)?.sessionId && command(deps.db, `first_${thread.id}`)?.state === "failed"
          ? `This Cloud start was rejected; retry it with \`room-cli cloud retry-start ${thread.id}\`.`
          : `Check \`room-cli thread show ${thread.id}\` and \`room-cli thread output ${thread.id}\` first, and send a follow-up only if work is really unfinished.`;
      return context.json({ message: `thread retry is for Local threads. ${recovery}`, code: "cloudroom_unsupported" }, 409);
    }
    return context.json({ message: "This action is not enabled for Cloud threads. Native execution is blocked.", code: "cloudroom_unsupported" }, 409);
  };
  app.use("/api/v1/threads/:id/*", guard);
}
