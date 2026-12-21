import { useRef } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { COMPUTER_TITLE, reasoningLevelSchema, serviceTierSchema, type ReasoningLevel } from "@cloudroom/domain";
import type { CloudroomStatus, MacAccessLevel, NativeSession, SessionImportResult } from "@cloudroom/sdk/browser";
import type { ProjectSelectorSuggestions } from "@/components/pickers/ProjectSelector";
import { relayConnectionError, OtherMacUnavailableError, viewingOtherMac } from "@/cloud/mac-connection";
import { fetchWithAppSurface } from "@/lib/app-surface";
import { sdk } from "@/lib/sdk";
import { threadReasoningSaveKey } from "@/hooks/queries/query-keys";
import { openUrlInExternalBrowser } from "@/lib/url-open-routing";
import { appToast } from "@/components/ui/app-toast";
import { getMutationErrorMessage, showMutationErrorToast } from "@/lib/mutation-errors";
import { reasoningLevelLabel } from "@/lib/reasoning-labels";
import { checkStrikeSoon } from "@/lib/popups";

export const cloudroomStatusSchema = z.object({
  ready: z.boolean(),
  selfHosted: z.boolean().optional(),
  storage: z.object({
    enabled: z.boolean(), level: z.enum(["normal", "low_space", "blocked"]),
    reason: z.enum(["disk_capacity", "measurement_unavailable", "unprotected_test_mode"]),
    workspace_available_bytes: z.number().nullable(), history_available_bytes: z.number().nullable(),
    workspace_total_bytes: z.number().nullable(), history_total_bytes: z.number().nullable(), sampled_at: z.number().nullable(),
  }).nullable().optional(),
  projectId: z.string().nullable(),
  repository: z.string().nullable(),
  model: z.string().nullable(),
  workspaces: z.boolean().default(false),
  teleport: z.boolean().default(false),
  error: z.string().nullable(),
  steer: z.boolean().default(false),
  rewind: z.boolean().default(false),
  attachments: z.boolean().default(false),
  compact: z.boolean().default(false),
  queue_edit: z.boolean().default(false),
  queue_cancel: z.boolean().default(false),
  queue_reorder: z.boolean().default(false),
  /** The account's place in the cloud queue, or a blocked region: new Cloud threads wait (docs/scopes/public-launch.md). */
  cloudQueue: z.object({ position: z.number(), total: z.number(), regionBlocked: z.boolean() }).nullable().default(null),
  /** Non-null when Metal capacity is temporarily reserved for higher plans and this tier waits (ADR 20261124-103714). */
  cloudCapacity: z.enum(["paid", "priority"]).nullable().default(null),
  /** Free's Cloud is used up (credits or its 10 threads a month) until `resetsAt`: the new-thread screen warns first. */
  cloudLimit: z.object({ kind: z.enum(["credits", "threads"]), resetsAt: z.string().nullable() }).nullable().catch(null).default(null),
  cloudPaused: z.boolean().default(false),
  usedCloud: z.boolean().default(true),
  lastCloudAt: z.number().nullable().optional(),
  /** Threads the user started in the last 30 days, by where they run (ADR 20261111-222458). */
  recentThreads: z.object({ local: z.number(), cloud: z.number() }).optional(),
  harnesses: z.array(z.object({
    id: z.string(),
    model: z.string().optional(),
    provider: z.string().nullable().optional(),
    reasoning_levels: z.array(z.string()),
    models: z.array(z.object({ model: z.string(), reasoning_levels: z.array(z.string()), service_tiers: z.array(z.string()).optional() })).nullable().optional(),
    service_tier: z.boolean().default(false),
    steer: z.boolean().optional(),
    idle_set_model: z.boolean().optional(),
    compact: z.boolean().optional(),
    rewind: z.boolean().optional(),
    prompt_reasoning: z.boolean().optional(),
    boundary_enforced: z.boolean().optional(),
  })).nullable().default([]),
});

const CORE_HARNESS_IDS: Record<string, string> = { "acp-cursor": "cursor", "acp-fx": "fx", "acp-opencode": "opencode", "acp-hermes-agent": "hermes", "acp-devin": "devin", "acp-droid": "droid", "acp-kimi": "kimi", "acp-antigravity": "antigravity", "acp-openclaw": "openclaw", "acp-agent-zero": "agent-zero" };

export function cloudHarness(status: z.infer<typeof cloudroomStatusSchema> | undefined, harness: string | undefined) {
  const id = harness === undefined ? undefined : (CORE_HARNESS_IDS[harness] ?? harness);
  return status?.harnesses?.find((item) => item.id === id);
}

const CLOUD_HARNESS_IDS = new Set(["claude-code", "codex", "pi", "cursor", "fx", "opencode", "hermes", "devin", "droid", "kimi", "antigravity", "openclaw", "agent-zero"]);
export function cloudCanRunHarness(harness: string): boolean {
  return CLOUD_HARNESS_IDS.has(CORE_HARNESS_IDS[harness] ?? harness);
}

/** Whether Cloud has told us what it offers. Unknown (a new account before its first sandbox) must not block sends. */
export function cloudCatalogKnown(status: z.infer<typeof cloudroomStatusSchema> | undefined): boolean {
  return status?.ready === true && status.harnesses !== null;
}

const HARNESS_NAMES: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex", pi: "Pi", cursor: "Cursor", fx: "fx", opencode: "opencode", hermes: "Hermes Agent", devin: "Devin", droid: "Droid", kimi: "Kimi Code", antigravity: "Antigravity", openclaw: "OpenClaw", "agent-zero": "Agent Zero" };
export function cloudHarnessOption(coreId: string) {
  const label = HARNESS_NAMES[coreId];
  if (!label) return null;
  return { id: Object.keys(CORE_HARNESS_IDS).find(id => id.startsWith("acp-") && CORE_HARNESS_IDS[id] === coreId) ?? coreId, label };
}
export function cloudHarnessNames(status: z.infer<typeof cloudroomStatusSchema> | undefined): string {
  return (status?.harnesses ?? []).map((item) => HARNESS_NAMES[item.id] ?? item.id).join(", ") || "none";
}

export function cloudServiceTierSupported(status: z.infer<typeof cloudroomStatusSchema> | undefined, harness: string | undefined): boolean {
  return cloudHarness(status, harness)?.service_tier === true;
}

/** Whether Cloud runs this model at Ultra Fast. Needs a Core that lists it on the model. */
export function cloudUltraFastSupported(status: z.infer<typeof cloudroomStatusSchema> | undefined, harness: string | undefined, model: string | undefined): boolean {
  const profile = cloudHarness(status, harness);
  return profile?.service_tier === true && profile.models?.find((item) => item.model === model)?.service_tiers?.includes("ultrafast") === true;
}

// ACP harnesses whose Core runtime switches effort per turn even before `/api/v1/cloudroom` loads.
const CLOUD_PROMPT_REASONING_ACP = new Set(["acp-fx", "acp-antigravity", "acp-hermes-agent"]);

export function cloudReasoningLevels(status: z.infer<typeof cloudroomStatusSchema> | undefined, harness: string | undefined, model: string | undefined): string[] {
  const profile = cloudHarness(status, harness);
  if (profile?.models === null) return harness === "acp-antigravity" ? (profile.reasoning_levels ?? []) : [];
  const remoteModel = harness === "pi" && model ? model.slice(model.indexOf("/") + 1) : model;
  if (!profile?.models || (harness === "acp-opencode" && remoteModel === "default")) return profile?.reasoning_levels ?? [];
  const levels = profile.models.find((item) => item.model === remoteModel)?.reasoning_levels;
  if (levels) return levels;
  if (harness === "acp-antigravity") return profile.reasoning_levels ?? [];
  // Claude runs exact models its catalog omits, such as claude-opus-5-5[1m]; core allows any VM level (ADR 0133).
  return harness === "claude-code" && remoteModel ? [...new Set(profile.models.flatMap((item) => item.reasoning_levels))] : [];
}

/** Reasoning effort options for an existing Cloud thread; falls back to the local model catalog or harness levels when Cloud's model list is unavailable. */
export function resolveCloudFollowUpReasoningOptions({
  status,
  harness,
  model,
  current,
  sessionStarted = true,
  localOptions = [],
}: {
  status: z.infer<typeof cloudroomStatusSchema> | undefined;
  harness: string;
  model: string | undefined;
  current: ReasoningLevel;
  sessionStarted?: boolean;
  localOptions?: readonly { value: ReasoningLevel }[];
}): { value: ReasoningLevel; label: string }[] {
  const profile = cloudHarness(status, harness);
  const fixed =
    sessionStarted &&
    harness.startsWith("acp-") &&
    (profile ? !profile.prompt_reasoning : !CLOUD_PROMPT_REASONING_ACP.has(harness));
  const remoteModel = harness === "pi" && model ? model.slice(model.indexOf("/") + 1) : model;
  const exactModel = profile?.models?.find((item) => item.model === remoteModel)?.reasoning_levels;
  const fallbackCloud = cloudReasoningLevels(status, harness, model);
  const levels = fixed
    ? [current]
    : exactModel?.length
      ? exactModel
      : localOptions.length > 0
        ? localOptions.map((option) => option.value)
        : fallbackCloud.length > 0
          ? fallbackCloud
          : (profile?.reasoning_levels ?? []);
  return [...new Set([current, ...levels])]
    .flatMap((level) => {
      const parsed = reasoningLevelSchema.safeParse(level);
      return parsed.success ? [{ value: parsed.data, label: reasoningLevelLabel(parsed.data, undefined) }] : [];
    })
    .sort((a, b) => reasoningLevelSchema.options.indexOf(a.value) - reasoningLevelSchema.options.indexOf(b.value));
}

export function cloudOpenCodeCatalog(
  status: z.infer<typeof cloudroomStatusSchema> | undefined,
): readonly { model: string }[] | null {
  const models = cloudHarness(status, "acp-opencode")?.models;
  return models && models.length > 0 ? models : null;
}

export function cloudOpenCodeModelIssue(
  catalog: readonly { model: string }[] | null,
  model: string | undefined,
): { alternatives: string[]; message: string } | null {
  if (!model || model === "default" || !catalog || catalog.length === 0) return null;
  if (catalog.some((item) => item.model === model)) return null;
  // War Room Tweak #21: OpenCode model ids are always "provider/model". A bare
  // id (gemini-4-neon, claude-sonnet-5-5, …) is another harness's selection
  // caught mid-switch, not an OpenCode configuration problem — no banner.
  if (!model.includes("/")) return null;
  const slash = model.indexOf("/");
  const suffix = slash > 0 ? model.slice(slash + 1) : "";
  const alternatives = suffix
    ? catalog
        .map((item) => item.model)
        .filter((candidate) => {
          const at = candidate.indexOf("/");
          return at > 0 && candidate.slice(at + 1) === suffix;
        })
        .slice(0, 4)
    : [];
  const message = alternatives.length > 0
    ? `${model} isn't available in Cloud. Available under another provider: ${alternatives.join(", ")}.`
    // War Room Tweak #21: upstream's fallback advice (opencode auth login /
    // a config file "on your computer") targets Mac-local installs. Paul's
    // OpenCode is configured on his core, by Muse — the honest advice is:
    : `${model} isn't configured in Cloud. Pick one of the Cloud models.`;
  return { alternatives, message };
}

/** Places Cloud-available OpenCode models first and moves local-only models into `more` so newly configured local models stay selectable. */
export function partitionCloudOpenCodeModelOptions<T extends { value: string; label: string }>(
  options: readonly T[],
  catalog: readonly { model: string }[] | null,
): { primary: T[]; more: T[] } | null {
  if (!catalog || catalog.length === 0) return null;
  const byValue = new Map(options.map((option) => [option.value, option]));
  const inCloud = new Set<string>();
  const primary: T[] = [];
  for (const { model } of catalog) {
    if (inCloud.has(model)) continue;
    inCloud.add(model);
    primary.push(byValue.get(model) ?? ({ value: model, label: model } as T));
  }
  const more = options.filter((option) => !inCloud.has(option.value));
  return { primary, more };
}
export function cloudFeatureSupported(status: z.infer<typeof cloudroomStatusSchema> | undefined, harness: string, feature: "steer" | "compact" | "rewind"): boolean {
  const profile = cloudHarness(status, harness);
  return status?.[feature] === true && profile?.[feature] !== false;
}
const cloudDiskSchema = z.object({ paused: z.boolean(), reason: z.enum(["disk_capacity", "measurement_unavailable"]), usedBytes: z.number().nullable(), totalBytes: z.number().nullable() });
export type CloudDisk = z.infer<typeof cloudDiskSchema>;
const cloudRestoreSchema = z.object({ state: z.enum(["queued", "running"]), doneMb: z.number(), totalMb: z.number(), pct: z.number(), queuePos: z.number().optional() });
export type CloudRestore = z.infer<typeof cloudRestoreSchema>;
const threadStatusSchema = z.object({ authRequired: z.boolean().default(false), starting: z.boolean().default(false), sessionId: z.string().nullable(), paused: z.boolean(), failedStart: z.boolean().default(false), model: z.string(), reasoning: reasoningLevelSchema, serviceTier: serviceTierSchema.default("default"), error: z.string().nullable(), reconnecting: z.boolean().default(false), usageLimit: z.boolean().default(false), launchCap: z.boolean().default(false), disk: cloudDiskSchema.nullable().default(null), awake: z.boolean().default(false), waking: z.boolean().default(false), agentWaking: z.boolean().default(false), vps: z.boolean().default(false), move: z.enum(["moving", "failed"]).nullable().default(null), waiting: z.string().nullable().default(null), restore: cloudRestoreSchema.nullable().default(null), fromCopy: z.boolean().default(false), outOfMemory: z.boolean().default(false), pendingDelivery: z.number() }).nullable();

const accountQuery = { queryKey: ["cloudroom-account"], queryFn: async ({ signal }: { signal: AbortSignal }) => {
  const status = await sdk.cloudroom.status(signal);
  if (status.account && typeof document !== "undefined" && document.visibilityState === "visible") {
    void fetchWithAppSurface("/api/v1/cloudroom/account/activity", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {});
  }
  return status;
}, refetchInterval: (query: { state: { data?: CloudroomStatus } }) => query.state.data?.signingIn ? 500 : 10000 };

export function useCloudroomAccount(enabled = true, staleTime?: number) {
  return useQuery({ enabled, ...accountQuery, ...(staleTime !== undefined ? { staleTime } : {}) });
}

/** This thread family's fast credit burn, for its sidebar row; null for almost every thread (docs/scopes/credit-burn.md).
 *  Reads the account query's cache: its other users poll it, so hundreds of rows never add a fetch. Re-renders the row
 *  only when its own burn changes. */
export function useThreadCreditBurn(threadId: string, enabled: boolean) {
  return useQuery({ enabled, queryKey: accountQuery.queryKey, queryFn: accountQuery.queryFn, staleTime: Infinity,
    select: (status: CloudroomStatus) => status.burning?.[threadId] ?? null }).data ?? null;
}

/** Starts browser sign-in, or cancels the one in progress. GitHub and Google skip the website's login page. */
export function useCloudroomSignIn() {
  const client = useQueryClient();
  return useMutation({
    // Returns the sign-in link, so setup can offer it for a browser other than the default.
    mutationFn: async (action: "signIn" | "cancel") => {
      if (action === "cancel") {
        await sdk.cloudroom.cancel();
        return null;
      }
      const { url } = await sdk.cloudroom.signIn({});
      openUrlInExternalBrowser(url);
      return url;
    },
    onSuccess: () => client.invalidateQueries({ queryKey: ["cloudroom-account"] }),
    onError: (error) => appToast.error(error.message),
  });
}

export const cloudroomConnectionQuery = { queryKey: ["cloudroom-connection"], queryFn: async ({ signal }: { signal: AbortSignal }) => cloudroomStatusSchema.parse(await (await fetchWithAppSurface("/api/v1/cloudroom", { signal })).json()) };
// War Room Tweak #21: the app server occasionally serves a transient
// empty/not-ready status while its own core connection re-syncs, and every
// picker fed by this hook used to fall back to the Mac's local catalogue for
// those seconds — harnesses "disappearing", then returning on the next poll.
// Hold the last complete catalogue (persisted across restarts) and serve it
// whenever the live payload is missing, not ready, or empty. A complete live
// payload always replaces the snapshot.
const LAST_GOOD_CLOUDROOM_STATUS_KEY = "warroom.lastGoodCloudroomStatus";
export type CloudroomStatusData = z.infer<typeof cloudroomStatusSchema>;
function loadLastGoodCloudroomStatus(): CloudroomStatusData | null {
  try {
    const text = localStorage.getItem(LAST_GOOD_CLOUDROOM_STATUS_KEY);
    if (!text) return null;
    const parsed = cloudroomStatusSchema.safeParse(JSON.parse(text));
    return parsed.success && cloudCatalogKnown(parsed.data) && (parsed.data.harnesses?.length ?? 0) > 0 ? parsed.data : null;
  } catch {
    return null;
  }
}
export function useCloudroomConnection(enabled = true) {
  const query = useQuery({ ...cloudroomConnectionQuery, enabled, staleTime: 10_000, refetchInterval: 10_000 });
  const lastGood = useRef<CloudroomStatusData | null>(null);
  if (lastGood.current === null) lastGood.current = loadLastGoodCloudroomStatus();
  const live = query.data;
  if (live && cloudCatalogKnown(live) && (live.harnesses?.length ?? 0) > 0) {
    if (lastGood.current !== live) {
      lastGood.current = live;
      try {
        localStorage.setItem(LAST_GOOD_CLOUDROOM_STATUS_KEY, JSON.stringify(live));
      } catch {
        // Storage full or blocked: the in-memory hold still applies.
      }
    }
    return { ...query, isStaleSnapshot: false };
  }
  // isStaleSnapshot: `data` is the held catalogue, not what the Core just
  // said. Pickers that only list models can ignore it; the app thread
  // panel can't — starting a thread against a remembered catalogue, or
  // calling an unreachable Core "not updated yet", would both be lies.
  return lastGood.current
    ? { ...query, data: lastGood.current, isStaleSnapshot: true }
    : { ...query, isStaleSnapshot: false };
}
/** The Cloud status right now, for code that asks at one moment instead of watching. Always fresh: a copy up to 10
 *  seconds old could miss a region block or the cloud queue. */
export const fetchCloudroomConnection = (queryClient: QueryClient) => queryClient.fetchQuery({ ...cloudroomConnectionQuery, staleTime: 0 });

const macAgentsResponseSchema = z.object({
  agents: z.array(z.string()),
  installed: z.array(z.string()).default([]),
  warnings: z.record(z.string(), z.string()).default({}),
});

function useMacAgentsQuery(enabled = true) {
  return useQuery({
    queryKey: ["cloudroom-mac-agents"],
    enabled,
    staleTime: Infinity,
    gcTime: Infinity,
    queryFn: async ({ signal }) => macAgentsResponseSchema.parse(await (await fetchWithAppSurface("/api/v1/cloudroom/mac/agents", { signal })).json()),
  });
}

export function useMacAgents(enabled = true) {
  const query = useMacAgentsQuery(enabled);
  return { ...query, data: query.data?.agents };
}

/** Supported agent CLIs found on PATH (no auth files read). Safe for onboarding telemetry. */
export function useInstalledMacAgents(enabled = true) {
  const query = useMacAgentsQuery(enabled);
  return { ...query, data: query.data?.installed };
}

export function useMacAgentWarnings(enabled = true) {
  const query = useMacAgentsQuery(enabled);
  return { ...query, data: query.data?.warnings };
}

const desktopUpdateSchema = z.object({ version: z.string(), installAt: z.number().nullable(), installing: z.boolean() }).nullable();

export function useDesktopUpdate(enabled = true, refetchInterval = 15_000) {
  return useQuery({
    queryKey: ["cloudroom-desktop-update"],
    enabled,
    staleTime: refetchInterval,
    refetchInterval: enabled ? refetchInterval : false,
    queryFn: async ({ signal }) => {
      const update = desktopUpdateSchema.parse(await (await fetchWithAppSurface("/api/v1/cloudroom/desktop-update", { signal })).json());
      return update && { ...update, minutes: update.installAt === null ? null : Math.max(1, Math.ceil((update.installAt - Date.now()) / 60_000)) };
    },
  });
}

export function useInstallDesktopUpdate() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const response = await fetchWithAppSurface("/api/v1/cloudroom/desktop-update/install", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (!response.ok) throw new Error("Could not restart to update.");
    },
    onSuccess: () => client.invalidateQueries({ queryKey: ["cloudroom-desktop-update"] }),
    onError: (error) => appToast.error(error.message),
  });
}

export function useHostDesktopUpdate(enabled: boolean) {
  const update = useDesktopUpdate(enabled, 60_000).data;
  const install = useInstallDesktopUpdate();
  if (!enabled || !update) return null;
  return {
    version: update.version,
    restart: () => install.mutate(),
    restarting: update.installing || install.isPending,
  };
}

export type HostDesktopUpdate = NonNullable<ReturnType<typeof useHostDesktopUpdate>>;

const checkedPauseErrors = new Set<string>();

export function useCloudroomThread(threadId: string, enabled: boolean) {
  const client = useQueryClient();
  return useQuery({ queryKey: ["cloudroom-thread", threadId], enabled, queryFn: async ({ signal }) => {
    const response = await fetchWithAppSurface(`/api/v1/cloudroom/threads/${encodeURIComponent(threadId)}`, { signal });
    if (!response.ok) {
      if (viewingOtherMac() && relayConnectionError(response)) throw new OtherMacUnavailableError();
      const body = await response.json().catch(() => null);
      throw new Error(typeof body?.message === "string" ? body.message : `Could not load the Cloud thread (HTTP ${response.status}).`);
    }
    const status = threadStatusSchema.parse(await response.json());
    if (status?.error?.startsWith("Paused")) {
      const key = `${threadId}:${status.error}`;
      if (!checkedPauseErrors.has(key)) {
        if (checkedPauseErrors.size >= 100) checkedPauseErrors.clear();
        checkedPauseErrors.add(key);
        checkStrikeSoon(client);
      }
    }
    return status;
  }, refetchInterval: 1500 });
}

const cloudLoginsSchema = z.object({ issues: z.array(z.object({ provider: z.enum(["codex", "claude-code", "acp-cursor", "acp-antigravity"]), threads: z.number(), loops: z.number() })) });
/** Agents Cloud refused for their login, with the threads and loops waiting on each. A local call; the server reads the
 *  website's loops at most every 15 minutes. */
export function useCloudLogins(enabled: boolean) {
  return useQuery({ queryKey: ["cloud-logins"], enabled, queryFn: async ({ signal }) => cloudLoginsSchema.parse(await (await fetchWithAppSurface("/api/v1/cloudroom/cloud-logins", { signal })).json()).issues, refetchInterval: 60_000 });
}

export function useSetCloudReasoning(threadId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationKey: threadReasoningSaveKey(threadId),
    scope: { id: `thread-update:${threadId}` },
    meta: { errorMessage: "Failed to save thread execution settings." },
    mutationFn: (reasoningLevel: ReasoningLevel) => sdk.threads.update({ threadId, reasoningLevel }),
    onSuccess: async (_thread, reasoning) => {
      await client.cancelQueries({ queryKey: ["cloudroom-thread", threadId] });
      client.setQueryData<z.infer<typeof threadStatusSchema>>(["cloudroom-thread", threadId], (data) => data && { ...data, reasoning });
    },
  });
}

const cloudWorkspaceSchema = z.object({ path: z.string(), branch: z.string().nullable(), head: z.string().nullable() }).nullable();

export function useCloudroomThreadWorkspace(threadId: string, enabled: boolean) {
  const client = useQueryClient();
  return useQuery({
    queryKey: ["cloudroom-thread-workspace", threadId],
    enabled,
    retry: false,
    refetchInterval: 10000,
    queryFn: async ({ queryKey, signal }) => {
      const workspace = cloudWorkspaceSchema.parse(await sdk.cloudroom.threadWorkspace(threadId, signal));
      // The server answers null only for a sleeping sandbox it never read; its checkout cannot change while asleep, so keep the last one.
      return workspace ?? client.getQueryData<z.infer<typeof cloudWorkspaceSchema>>(queryKey) ?? null;
    },
  });
}

export function useOpenCloudFile(threadId: string) {
  return useMutation({
    mutationFn: (path: string) => sdk.cloudroom.openCloudFile(threadId, path),
    onMutate: () => appToast.loading("Downloading from the cloud"),
    onSuccess: ({ path }, _path, toastId) => appToast.success(`Saved to ${path.replace(/^\/Users\/[^/]+/, "~")}`, { id: toastId }),
    onError: (error, _path, toastId) => appToast.error("Could not save the cloud file", { id: toastId, description: getMutationErrorMessage({ error, fallbackMessage: "The download failed." }) }),
  });
}

type MacAccessChoice = boolean | MacAccessLevel;
export const MAC_ACCESS_MUTATION_KEY = ["cloudroom-mac-access"];
/** How much cloud agents may do on this computer (ADR 0113, 0186). `true` means Full access. The account cache is the one
 *  source every menu reads: it changes at once and rolls back on failure (#109). `onSaved` and the app's error toast run
 *  with the mutation itself, so each shows once, even after the menu that made the change has closed. */
export function useSetMacAccess(onSaved?: (access: MacAccessChoice) => void, options?: { showErrorToast?: boolean }) {
  const client = useQueryClient();
  type Account = Awaited<ReturnType<typeof sdk.cloudroom.status>>;
  return useMutation({
    mutationKey: MAC_ACCESS_MUTATION_KEY,
    meta: options?.showErrorToast === false ? { showErrorToast: false } : { errorMessage: `Couldn't change ${COMPUTER_TITLE} access.` },
    mutationFn: (access: MacAccessChoice) => sdk.cloudroom.setMacAccess(access),
    onMutate: async (access) => {
      await client.cancelQueries({ queryKey: ["cloudroom-account"] });
      const previous = client.getQueryData<Account>(["cloudroom-account"]);
      const level = access === true ? "full" : access === false ? "off" : access;
      if (previous) client.setQueryData<Account>(["cloudroom-account"], { ...previous, macAccessLevel: level, macAccess: level !== "off" });
      return { previous };
    },
    onSuccess: (_result, access) => onSaved?.(access),
    onError: (_error, _access, context) => { if (context?.previous) client.setQueryData(["cloudroom-account"], context.previous); },
    onSettled: () => client.invalidateQueries({ queryKey: ["cloudroom-account"] }),
  });
}

/** War Room fork (Tweak #23): which browser agents use — the browser on
 *  the self-hosted core ("server") or this Mac's browser ("mac"). The
 *  value is a preference on the core itself (warroom.browserTarget), so
 *  both of the user's apps agree; the sidebar switch is its only writer.
 *  Unset reads as "server", the core's default. */
export const browserTargetSchema = z.object({ target: z.enum(["server", "mac"]) });
export type BrowserTarget = z.infer<typeof browserTargetSchema>["target"];
export const BROWSER_TARGET_QUERY_KEY = ["cloudroom-browser-target"];
export const BROWSER_TARGET_MUTATION_KEY = ["cloudroom-browser-target-set"];

export function useBrowserTarget(enabled = true) {
  return useQuery({
    queryKey: BROWSER_TARGET_QUERY_KEY,
    enabled,
    staleTime: 30_000,
    queryFn: async ({ signal }) => browserTargetSchema.parse(await (await fetchWithAppSurface("/api/v1/cloudroom/warroom/browser-target", { signal })).json()),
  });
}

/** The switch flips at once and rolls back on failure; the global
 *  mutation handler shows the error toast (see useSetMacAccess). */
export function useSetBrowserTarget() {
  const client = useQueryClient();
  return useMutation({
    mutationKey: BROWSER_TARGET_MUTATION_KEY,
    meta: { errorMessage: "Couldn't change the agent browser." },
    mutationFn: async (target: BrowserTarget) => browserTargetSchema.parse(await (await fetchWithAppSurface("/api/v1/cloudroom/warroom/browser-target", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ target }) })).json()),
    onMutate: async (target) => {
      await client.cancelQueries({ queryKey: BROWSER_TARGET_QUERY_KEY });
      const previous = client.getQueryData<z.infer<typeof browserTargetSchema>>(BROWSER_TARGET_QUERY_KEY);
      client.setQueryData(BROWSER_TARGET_QUERY_KEY, { target });
      return { previous };
    },
    onError: (_error, _target, context) => { if (context?.previous) client.setQueryData(BROWSER_TARGET_QUERY_KEY, context.previous); },
    onSettled: () => client.invalidateQueries({ queryKey: BROWSER_TARGET_QUERY_KEY }),
  });
}

/** Settings → General → DeepAPI: whether DeepAPI is paid from the account's Cloud Credits (ADR 20261115-235507). The
 *  account cache changes at once and rolls back on failure. */
export function useSetDeepapi() {
  const client = useQueryClient();
  type Account = Awaited<ReturnType<typeof sdk.cloudroom.status>>;
  return useMutation({
    meta: { errorMessage: "Couldn't change DeepAPI." },
    mutationFn: (enabled: boolean) => sdk.cloudroom.setDeepapi(enabled),
    onMutate: async (enabled) => {
      await client.cancelQueries({ queryKey: ["cloudroom-account"] });
      const previous = client.getQueryData<Account>(["cloudroom-account"]);
      if (previous?.deepapi) client.setQueryData<Account>(["cloudroom-account"], { ...previous, deepapi: { ...previous.deepapi, enabled } });
      return { previous };
    },
    onError: (_error, _enabled, context) => { if (context?.previous) client.setQueryData(["cloudroom-account"], context.previous); },
    onSettled: () => client.invalidateQueries({ queryKey: ["cloudroom-account"] }),
  });
}

/** "Copy my logins and model providers to my VM" (ADR 0130). */
export function useSetCopyLogins() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => sdk.cloudroom.setCopyLogins(enabled),
    onSettled: () => client.invalidateQueries({ queryKey: ["cloudroom-account"] }),
  });
}

export function useImportRoom() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (hostId: string) => sdk.cloudroom.importBb(hostId),
    onSettled: () => client.invalidateQueries(),
  });
}

export function useNativeSessions() {
  return useQuery({ queryKey: ["cloudroom-native-sessions"], queryFn: ({ signal }) => sdk.cloudroom.nativeSessions(signal), retry: false, staleTime: 30_000 });
}

/** Build 72 removed the git feature, repo suggestions included: the
 *  project picker lists projects and folders, and a bot can clone a
 *  repo when Paul asks it to. The hook stays so callers keep their shape. */
export function useProjectSuggestions(_enabled = true): ProjectSelectorSuggestions | undefined {
  return undefined;
}

/** Imports in batches so a big import shows progress and keeps going after its screen closes. */
export function useImportSessions() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ hostId, sessions, onProgress }: { hostId: string; sessions: { harness: NativeSession["harness"]; id: string }[]; onProgress?: (done: number) => void }) => {
      const result: SessionImportResult = { imported: [], skipped: [] };
      for (let index = 0; index < sessions.length; index += 20) {
        const batch = await sdk.cloudroom.importSessions(hostId, sessions.slice(index, index + 20));
        result.imported.push(...batch.imported);
        result.skipped.push(...batch.skipped);
        onProgress?.(Math.min(index + 20, sessions.length));
      }
      return result;
    },
    onSettled: () => client.invalidateQueries(),
  });
}

export function useImportConductorExport() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ hostId, clientHostId, onPicked }: { hostId: string; clientHostId: string; onPicked?: () => void }) => {
      const { path } = await sdk.hosts.pickFolder({ hostId, clientHostId });
      if (!path) return null;
      onPicked?.();
      return sdk.cloudroom.importConductorExport(hostId, path);
    },
    onSettled: () => client.invalidateQueries(),
  });
}

export function useExportableChats() {
  return useQuery({ queryKey: ["cloudroom-exportable-chats"], queryFn: ({ signal }) => sdk.cloudroom.exportableChats(signal), retry: false, staleTime: 30_000 });
}

export function useExportChats() {
  return useMutation({ mutationFn: (input: Parameters<typeof sdk.cloudroom.exportChats>[0]) => sdk.cloudroom.exportChats(input) });
}

export function useRetryProjectCopy(threadId: string, options?: { showToast?: boolean }) {
  return useMutation({
    mutationFn: () => sdk.cloudroom.retryCopy(threadId),
    meta: options?.showToast === false ? { showErrorToast: false } : undefined,
    onError: options?.showToast === false ? undefined : (error) => showMutationErrorToast({ error, fallbackMessage: "Could not copy the project" }),
  });
}

export function useRetryCloudStart(threadId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => sdk.cloudroom.retryStart(threadId),
    onSettled: () => client.invalidateQueries({ queryKey: ["cloudroom-thread", threadId] }),
  });
}

const inFlightCloudroomRequestIds = new Set<string>();

async function resolveCloudroomRequestId(
  key: string,
  input: unknown,
  trackInFlight: boolean,
): Promise<{ requestId: string; entry: { key: string; value: string }; release: () => void }> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(input)));
  const fingerprint = Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const storageKey = `cloudroom-request:${key}`;
  const previous = localStorage.getItem(storageKey)?.split(":");
  const reusable = previous?.[0] === fingerprint && previous[1] && !inFlightCloudroomRequestIds.has(previous[1]);
  const requestId = reusable ? previous[1] : crypto.randomUUID();
  const value = `${fingerprint}:${requestId}`;
  if (!reusable) localStorage.setItem(storageKey, value);
  if (trackInFlight) inFlightCloudroomRequestIds.add(requestId);
  return {
    requestId,
    entry: { key: storageKey, value },
    release: () => {
      inFlightCloudroomRequestIds.delete(requestId);
    },
  };
}

export function createCloudroomRequestId(
  key: string,
  input: unknown,
): Promise<{ requestId: string; entry: { key: string; value: string }; release: () => void }> {
  return resolveCloudroomRequestId(key, input, true);
}

export async function cloudroomRequestId(key: string, input: unknown): Promise<string> {
  return (await resolveCloudroomRequestId(key, input, false)).requestId;
}

export function clearCloudroomRequestId(key: string, expectedId?: string): void {
  const storageKey = `cloudroom-request:${key}`;
  const storedId = localStorage.getItem(storageKey)?.split(":")[1];
  if (expectedId) inFlightCloudroomRequestIds.delete(expectedId);
  else if (storedId) inFlightCloudroomRequestIds.delete(storedId);
  if (!expectedId || storedId === expectedId) localStorage.removeItem(storageKey);
}
