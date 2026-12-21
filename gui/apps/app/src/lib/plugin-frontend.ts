import * as questionFormHost from "@cloudroom/shared-ui/question-form-host";
import * as react from "react";
import * as reactDom from "react-dom";
import * as reactDomClient from "react-dom/client";
import * as jsxRuntime from "react/jsx-runtime";
import * as jsxDevRuntime from "react/jsx-dev-runtime";
import * as radixAlertDialog from "@cloudroom/shared-ui/lib/alert-dialog-primitive";
import * as radixContextMenu from "@radix-ui/react-context-menu";
import * as radixDialog from "@radix-ui/react-dialog";
import * as radixDropdownMenu from "@radix-ui/react-dropdown-menu";
import * as radixHoverCard from "@radix-ui/react-hover-card";
import * as radixMenubar from "@radix-ui/react-menubar";
import * as radixNavigationMenu from "@radix-ui/react-navigation-menu";
import * as radixPopover from "@radix-ui/react-popover";
import * as radixSelect from "@radix-ui/react-select";
import * as radixTooltip from "@cloudroom/shared-ui/lib/tooltip-primitive";
import * as sonner from "@cloudroom/shared-ui/lib/sonner";
import * as vaul from "@cloudroom/shared-ui/lib/vaul";
import * as pierreDiffs from "@pierre/diffs";
import * as clsx from "@cloudroom/shared-ui/lib/clsx";
import * as tailwindMerge from "@cloudroom/shared-ui/lib/tailwind-merge";
import * as classVarianceAuthority from "@cloudroom/shared-ui/lib/cva";
import * as sharedUiIcon from "@cloudroom/shared-ui/icon";
import * as browserDimming from "@/hooks/useBrowserDimmingModal";
import { createDebouncedCallbackScheduler } from "@cloudroom/domain";
import { RoomHttpError } from "@cloudroom/sdk/browser";
import { isCancelledError, type QueryClient } from "@tanstack/react-query";
import { markEnabledPluginListStale } from "@/hooks/cache-owners/plugin-cache-owner";
import {
  fetchInstalledPlugins,
  pluginListQueryOptions,
} from "@/hooks/queries/plugin-settings-queries";
import { pluginListQueryKey } from "@/hooks/queries/query-keys";
import { createRecordingToast } from "@/lib/notifications/plugin-toast-recording";
import { runInBackgroundLane, withDeadline } from "@/lib/request-policy";
import { appQueryClient } from "./app-query-client";
import {
  recordPluginFrontendLoad,
  recordPluginFrontendReconcile,
  recordPluginFrontendReconcileStart,
  recordPluginFrontendWatchdog,
} from "./perf";
import {
  getServerPluginsStarting,
  setServerPluginsStarting,
  setPluginFrontendReconcilePending,
} from "./plugin-frontend-boot-state";
import type {
  PluginContentScriptDisposer,
  PluginContentScriptRegistration,
  PluginSdkApp,
} from "@cloudroom/plugin-sdk";
import { normalizePluginThreadRowStatus } from "@cloudroom/plugin-sdk/internal/composer-customization-validation";
import { resetCrashedPluginSlots } from "@/components/plugin/PluginSlotMount";
import { runWithPluginDomIsolationAsync } from "./foreign-dom-mutation-guard";
import { applyPluginCss, retainPluginCss } from "./plugin-css";
import {
  collectPluginAppRegistrations,
  isPluginAppDefinition,
} from "./plugin-app-definition";
import { setPluginLogoUrls, type PluginLogoUrls } from "./plugin-logos";
import { createGatedPierreDiffsReact } from "./plugin-pierre-diffs-react";
import { getPluginPanelRoutePluginId } from "./route-paths";
import { pluginSdkAppImplementation } from "./plugin-sdk-app-impl";
import {
  beginPluginSlotBatch,
  removePluginSlotRegistrations,
  setPluginSlotRegistrations,
  type PluginRegistrationSet,
} from "./plugin-slots";
import {
  clearPluginThreadRowStatuses,
  clearPluginThreadRowStatusesByOwner,
  setPluginThreadRowStatus,
} from "./plugin-thread-row-status";

interface PluginFrontendBundle {
  jsUrl: string;
  cssUrl: string | null;
  jsBytes: number;
  hash: string;
  sdkMajor: number;
  sdkVersion: string;
  compatible: boolean;
}

export interface PluginFrontendCandidate {
  pluginId: string;
  bundle: PluginFrontendBundle;
}

type PluginFrontendRecord =
  | {
      pluginId: string;
      status: "loaded";
      module: Record<string, unknown>;
    }
  | { pluginId: string; status: "failed"; error: string }
  | {
      pluginId: string;
      status: "needs-update";
      sdkMajor: number;
      sdkVersion: string;
    };

interface PluginFrontendFailure {
  phase: "load" | "setup" | "mount" | "dispose";
  message: string;
  scriptId: string | null;
}

interface PluginFrontendActiveGenerationDiagnostic {
  generation: number;
  hash: string;
  contentScriptIds: readonly string[];
}

export type PluginFrontendDiagnostic =
  | {
      pluginId: string;
      status: "active";
      active: PluginFrontendActiveGenerationDiagnostic;
      lastFailure: PluginFrontendFailure | null;
      /** Invalid default shortcuts dropped at setup; their commands still load. */
      shortcutWarnings: readonly string[];
    }
  | {
      pluginId: string;
      status: "failed";
      active: PluginFrontendActiveGenerationDiagnostic | null;
      lastFailure: PluginFrontendFailure;
    }
  | {
      pluginId: string;
      status: "needs-update";
      active: PluginFrontendActiveGenerationDiagnostic | null;
      sdkMajor: number;
      sdkVersion: string;
      lastFailure: null;
    };

/**
 * War Room (Tweak #35): one bundle-load observation for the reconcile
 * instrumentation. Emitted at load start and at load end (with the elapsed
 * time and outcome) so a load that never ends is visible as a start with no
 * matching end in the server log.
 */
export interface PluginFrontendLoadEvent {
  pluginId: string;
  phase: "start" | "end";
  attempt: number;
  ms?: number;
  outcome?: string;
}

interface PluginFrontendLoaderDeps {
  importModule: (url: string) => Promise<unknown>;
  injectCss: (pluginId: string, url: string) => void;
  warn: (message: string) => void;
  importTimeoutMs?: number;
  onLoadEvent?: (event: PluginFrontendLoadEvent) => void;
}

/**
 * War Room (Tweak #35): a bundle import that never settles wedged the whole
 * plugin-frontend boot — no record, no diagnostic, and every later reconcile
 * waited on the same unsettled promise. Imports now race a timeout; a
 * timeout produces an ordinary failed record (phase "load"), which publishes
 * a diagnostic and arms the follow-up retry ladder.
 */
export const PLUGIN_FRONTEND_IMPORT_TIMEOUT_MS = 25_000;

function bundleUrlForAttempt(jsUrl: string, attempt: number): string {
  if (attempt <= 1) return jsUrl;
  // A retry must not reuse the identical URL: the module map can hand back
  // the same pending (or failed) import for a URL it has already seen. The
  // server asset route reads only the `h` query param, so an extra `r`
  // param is ignored for content but makes this a distinct module URL.
  return `${jsUrl}${jsUrl.includes("?") ? "&" : "?"}r=${attempt}`;
}

async function importModuleWithTimeout(
  importModule: (url: string) => Promise<unknown>,
  url: string,
  timeoutMs: number,
): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      importModule(url),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`import timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function loadPluginFrontends(
  candidates: readonly PluginFrontendCandidate[],
  deps: PluginFrontendLoaderDeps,
  loadAttempts?: ReadonlyMap<string, number>,
): Promise<Map<string, PluginFrontendRecord>> {
  const records = new Map<string, PluginFrontendRecord>();
  await Promise.all(
    candidates.map(async (candidate) => {
      records.set(
        candidate.pluginId,
        await loadOneBundle(
          candidate,
          deps,
          loadAttempts?.get(candidate.pluginId) ?? 1,
        ),
      );
    }),
  );
  return records;
}

async function loadOneBundle(
  { pluginId, bundle }: PluginFrontendCandidate,
  deps: PluginFrontendLoaderDeps,
  attempt = 1,
): Promise<PluginFrontendRecord> {
  const startedAt = Date.now();
  deps.onLoadEvent?.({ pluginId, phase: "start", attempt });
  const endEvent = (outcome: string): void => {
    deps.onLoadEvent?.({
      pluginId,
      phase: "end",
      attempt,
      ms: Date.now() - startedAt,
      outcome,
    });
  };
  if (!bundle.compatible) {
    deps.warn(
      `[plugin:${pluginId}] frontend bundle was built against plugin SDK ${bundle.sdkVersion} (incompatible major) — skipping until the plugin is updated`,
    );
    endEvent("needs-update");
    return {
      pluginId,
      status: "needs-update",
      sdkMajor: bundle.sdkMajor,
      sdkVersion: bundle.sdkVersion,
    };
  }
  try {
    if (bundle.cssUrl !== null) deps.injectCss(pluginId, bundle.cssUrl);
    const mod = await importModuleWithTimeout(
      deps.importModule,
      bundleUrlForAttempt(bundle.jsUrl, attempt),
      deps.importTimeoutMs ?? PLUGIN_FRONTEND_IMPORT_TIMEOUT_MS,
    );
    if (typeof mod !== "object" || mod === null) {
      throw new Error("bundle did not evaluate to a module namespace");
    }
    endEvent("loaded");
    return {
      pluginId,
      status: "loaded",
      module: mod as Record<string, unknown>,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    deps.warn(
      `[plugin:${pluginId}] frontend bundle failed to load: ${message}`,
    );
    endEvent("failed");
    return { pluginId, status: "failed", error: message };
  }
}

interface RoomPluginRuntime {
  react: unknown;
  reactDom: unknown;
  reactDomClient: unknown;
  jsxRuntime: unknown;
  jsxDevRuntime: unknown;
  pluginSdkApp: PluginSdkApp;
  radixAlertDialog: unknown;
  radixContextMenu: unknown;
  radixDialog: unknown;
  radixDropdownMenu: unknown;
  radixHoverCard: unknown;
  radixMenubar: unknown;
  radixNavigationMenu: unknown;
  radixPopover: unknown;
  radixSelect: unknown;
  radixTooltip: unknown;
  sonner: unknown;
  vaul: unknown;
  pierreDiffs: unknown;
  pierreDiffsReact: unknown;
  clsx: unknown;
  tailwindMerge: unknown;
  classVarianceAuthority: unknown;
  sharedUiIcon: unknown;
  questionFormHost: typeof questionFormHost;
  browserDimming: typeof browserDimming;
}

type RuntimeHost = typeof globalThis & {
  __roomPluginRuntime?: RoomPluginRuntime;
  /** Compat mirror for pre-built third-party BB plugins reading `__bbPluginRuntime`. */
  __bbPluginRuntime?: RoomPluginRuntime;
};

export function installPluginRuntime(): void {
  const host = globalThis as RuntimeHost;
  if (host.__roomPluginRuntime !== undefined) return;
  const runtime: RoomPluginRuntime = {
    react,
    reactDom,
    reactDomClient,
    jsxRuntime,
    jsxDevRuntime,
    pluginSdkApp: pluginSdkAppImplementation,
    radixAlertDialog,
    radixContextMenu,
    radixDialog,
    radixDropdownMenu,
    radixHoverCard,
    radixMenubar,
    radixNavigationMenu,
    radixPopover,
    radixSelect,
    radixTooltip,
    sonner: { ...sonner, toast: createRecordingToast(sonner.toast) },
    vaul,
    pierreDiffs,
    pierreDiffsReact: createGatedPierreDiffsReact(),
    clsx,
    tailwindMerge,
    classVarianceAuthority,
    sharedUiIcon,
    questionFormHost,
    browserDimming,
  };
  host.__roomPluginRuntime = runtime;
  host.__bbPluginRuntime = runtime;
}

/**
 * War Room (Tweak #34): what the most recent plugin-list fetch behind
 * `fetchFrontendCandidates` actually saw. The reconcile report and the
 * follow-up "work left undone" check read this, because a fetch outcome used
 * to be invisible: a 401 at boot was swallowed into an empty candidate list
 * and the reconcile "succeeded" having collected nothing.
 */
/**
 * War Room (Tweak #35): why the candidate filter skipped one enabled plugin.
 * `reason` is `status=<status>` for a non-loadable server status, `no-app`
 * when the plugin has no frontend app, or `bundle-null` when it has an app
 * whose bundle is not built yet.
 */
export interface PluginFrontendFetchSkip {
  pluginId: string;
  hasApp: boolean;
  reason: string;
}

export interface PluginFrontendFetchDetail {
  /** "ok" on success; otherwise the HTTP status ("401") or the error's name. */
  outcome: string;
  /**
   * War Room (Tweak #48): on failure, the error's message (flattened and
   * truncated for the single-line perf detail). The name alone hid the
   * actual failure: TanStack's CancelledError reports the name "Error",
   * indistinguishable from a plain Error, so 600+ failed attempts all
   * read `fetch=Error` with no hint the fetch had been cancelled.
   */
  message?: string;
  /**
   * War Room (Tweak #49, review S2): set when the Tweak #48 direct-fetch
   * fallback produced (or attempted) this outcome — the shared query was
   * cancelled and the inventory was fetched outside it. Recorded so the
   * field telemetry can confirm the cancellation diagnosis: a success
   * with no `via` is the ordinary shared-query path.
   */
  via?: "direct-after-cancel";
  candidateCount: number;
  /** provider-usage's status in the fetched list, or "absent" when not listed. */
  providerUsageStatus: string;
  /** Enabled plugins the candidate filter skipped, with the reason. */
  skipped?: readonly PluginFrontendFetchSkip[];
}

/**
 * War Room (F2): what one candidate fetch established. `candidates` are
 * the plugins loadable right now. `transientPluginIds` are plugins the
 * inventory DID list but which cannot be (re)loaded this pass — status
 * `starting`, or a loadable status whose bundle is not built yet. A
 * mounted plugin in that set is mid-restart or mid-reload, not gone,
 * and the reconcile must not unmount it. `listedPluginIds` is every
 * plugin the (enabled-only) inventory named, loadable or not.
 */
export interface PluginFrontendFetchResult {
  candidates: PluginFrontendCandidate[];
  transientPluginIds: ReadonlySet<string>;
  listedPluginIds: ReadonlySet<string>;
}

let lastFetchDetail: PluginFrontendFetchDetail | null = null;

export function getLastPluginFrontendFetchDetail(): PluginFrontendFetchDetail | null {
  return lastFetchDetail;
}

function describeFetchError(error: unknown): string {
  if (error instanceof RoomHttpError) return String(error.status);
  if (error instanceof Error) return error.name;
  // War Room (Tweak #49): a DOMException is not an Error instance, so the
  // fallback deadline's TimeoutError would record as the uninformative
  // "Error" — the label Tweak #48 exists to eliminate. Name it properly.
  if (typeof DOMException !== "undefined" && error instanceof DOMException) {
    return error.name;
  }
  return "Error";
}

/** War Room (Tweak #48): the error's message, flattened to one line and
 * truncated, for the perf detail's `fetchMsg=` field. */
function describeFetchErrorMessage(error: unknown): string {
  const raw =
    error instanceof Error ||
    (typeof DOMException !== "undefined" && error instanceof DOMException)
      ? error.message
      : String(error);
  const flat = raw.replace(/\s+/g, " ").replace(/"/g, "'").trim();
  return flat.length > 140 ? `${flat.slice(0, 137)}...` : flat;
}

/**
 * War Room (Tweak #49, review M1): deadline for the Tweak #48 direct-fetch
 * fallback. The fallback deliberately runs outside the shared query, so no
 * lifecycle cancel can free it — and the reconcile scheduler is
 * single-flight, so a hung fallback would block every later reconcile with
 * no telemetry row at all. The fallback fires exactly when the page is
 * hiding (laptop about to sleep, tunnel about to go half-open), which is
 * when a fetch is most likely to hang. A timeout rejects as an ordinary
 * failure: recorded with its message, retried by the follow-up ladder.
 */
const FALLBACK_FETCH_TIMEOUT_MS = 15_000;

export async function fetchFrontendCandidates(
  queryClient: QueryClient = appQueryClient,
): Promise<PluginFrontendFetchResult> {
  let plugins;
  let fetchVia: PluginFrontendFetchDetail["via"];
  try {
    plugins = await queryClient.fetchQuery(
      pluginListQueryOptions({ enabled: true }),
    );
  } catch (error) {
    // War Room (Tweak #48): a cancelled shared query is not a failed
    // fetch. The plugin-list query is shared with every usePluginList
    // observer, and react-query cancels its in-flight fetch when the
    // browser-lifecycle controller suspends active queries (pagehide /
    // visibility-hidden — routine in the desktop shell) or when the
    // last observer unmounts mid-fetch. The rejection is TanStack's
    // CancelledError, whose `name` is the literal string "Error", so
    // every reconcile attempt recorded fetch=Error and failed, and the
    // Provider Usage frontend never mounted. The reconcile is a
    // background driver, not an observer: on a cancellation, fetch the
    // inventory directly (no shared signal for lifecycle machinery to
    // abort) and publish it into the shared query cache, so observers
    // converge on the same data.
    if (isCancelledError(error)) {
      fetchVia = "direct-after-cancel";
      // War Room (Tweak #49, review S1): the direct fetch reads server
      // state as of when it starts. A newer cache write can land while it
      // is in flight (an install dialog's apply, the lifecycle resume
      // refetch); publishing unconditionally would replace that newer
      // list with this older snapshot and stamp it fresh for the query's
      // staleTime. Capture the start time and publish only over data no
      // newer than it, stamped at the start time. The fetched list is
      // still used for this reconcile pass either way.
      const startedAt = Date.now();
      try {
        plugins = await fetchInstalledPlugins(
          globalThis.fetch,
          AbortSignal.timeout(FALLBACK_FETCH_TIMEOUT_MS),
        );
        const key = pluginListQueryKey(true);
        if ((queryClient.getQueryState(key)?.dataUpdatedAt ?? 0) <= startedAt) {
          queryClient.setQueryData(key, plugins, { updatedAt: startedAt });
        }
      } catch (fallbackError) {
        setServerPluginsStarting(false);
        lastFetchDetail = {
          outcome: describeFetchError(fallbackError),
          message: describeFetchErrorMessage(fallbackError),
          via: fetchVia,
          candidateCount: 0,
          providerUsageStatus: "absent",
          skipped: [],
        };
        throw fallbackError;
      }
    } else {
      setServerPluginsStarting(false);
      lastFetchDetail = {
        outcome: describeFetchError(error),
        message: describeFetchErrorMessage(error),
        candidateCount: 0,
        providerUsageStatus: "absent",
        skipped: [],
      };
      // War Room (Item 0, connection-drop resilience): a 403 is a failed
      // fetch like any other — it must not be swallowed into an empty
      // inventory either. Tweak #35 returned [] for a 403 to restore the
      // pre-#34 teardown semantics, but that made an auth failure unmount
      // every active frontend; under Item 0 only a successful pass may
      // change the mounted set, so the 403 rethrows with the rest and the
      // follow-up ladder retries it.
      // War Room (Tweak #34): never swallow a failed list fetch. Returning []
      // for a 401 made the reconcile "succeed" with zero candidates: no
      // record, no diagnostic, and the follow-up retry never armed, so a boot
      // fetch that raced caller-proof setup (401 caller_proof_required)
      // silently cost every plugin frontend — the Provider Usage footer button
      // was the visible casualty. Rethrowing marks the reconcile failed; the
      // bounded follow-up ladder retries until the fetch lands.
      throw error;
    }
  }
  setServerPluginsStarting(
    plugins.some((plugin) => plugin.enabled && plugin.status === "starting"),
  );
  const candidates: PluginFrontendCandidate[] = [];
  const skipped: PluginFrontendFetchSkip[] = [];
  const logoUrls = new Map<string, PluginLogoUrls>();
  for (const plugin of plugins) {
    logoUrls.set(plugin.id, {
      displayName: plugin.name,
      icon: plugin.icon,
      compactIconUrl: plugin.iconUrl,
      logoUrl: plugin.logoUrl,
      logoDarkUrl: plugin.logoDarkUrl,
      icons: new Map(Object.entries(plugin.icons)),
    });
    if (
      plugin.status !== "running" &&
      plugin.status !== "needs-configuration" &&
      plugin.status !== "degraded"
    ) {
      // War Room (Tweak #35): record why enabled plugins were skipped, so
      // the reconcile report (and the follow-up check) can see a plugin that
      // exists but was never a load candidate.
      if (plugin.enabled) {
        skipped.push({
          pluginId: plugin.id,
          hasApp: plugin.app.hasApp,
          reason: `status=${plugin.status}`,
        });
      }
      continue;
    }
    const bundle = plugin.app.bundle;
    if (bundle === null) {
      if (plugin.enabled) {
        skipped.push({
          pluginId: plugin.id,
          hasApp: plugin.app.hasApp,
          reason: plugin.app.hasApp ? "bundle-null" : "no-app",
        });
      }
      continue;
    }
    candidates.push({ pluginId: plugin.id, bundle });
  }
  lastFetchDetail = {
    outcome: "ok",
    ...(fetchVia ? { via: fetchVia } : {}),
    candidateCount: candidates.length,
    providerUsageStatus:
      plugins.find((plugin) => plugin.id === "provider-usage")?.status ??
      "absent",
    skipped,
  };
  setPluginLogoUrls(logoUrls);
  // War Room (F2): classify the skips. A skipped plugin the inventory
  // still lists as on its way — status `starting`, or loadable with its
  // bundle not built yet — is transient: the reconcile keeps a mounted
  // generation for it instead of unmounting it mid-restart.
  const transientPluginIds = new Set<string>();
  for (const skip of skipped) {
    if (skip.reason === "bundle-null" || skip.reason === "status=starting") {
      transientPluginIds.add(skip.pluginId);
    }
  }
  return {
    candidates,
    transientPluginIds,
    // Enabled only: the list query already filters to enabled plugins,
    // and a plugin reported disabled must count as unlisted so a mounted
    // frontend for it is removed.
    listedPluginIds: new Set(
      plugins.filter((plugin) => plugin.enabled).map((plugin) => plugin.id),
    ),
  };
}

export { applyPluginCss } from "./plugin-css";

export const PLUGIN_FRONTEND_LOAD_CONCURRENCY = 3;

export function orderPluginFrontendCandidates(
  candidates: readonly PluginFrontendCandidate[],
  routePluginId: string | null,
): PluginFrontendCandidate[] {
  return [...candidates].sort((left, right) => {
    if (left.pluginId === routePluginId) return -1;
    if (right.pluginId === routePluginId) return 1;
    return left.bundle.jsBytes - right.bundle.jsBytes;
  });
}

async function runWithConcurrencyLimit<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const lane = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next++]!;
      await worker(item);
    }
  };
  const lanes = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    () => lane(),
  );
  await Promise.all(lanes);
}

interface PluginFrontendReconcileState {
  records: Map<string, PluginFrontendRecord>;
  appliedHashes: Map<string, string>;
  activeGenerations: Map<string, ActivePluginFrontendGeneration>;
  generationByPluginId: Map<string, number>;
  pendingControllers: Map<string, AbortController>;
  pendingStatusOwners: Map<string, symbol>;
  diagnostics: Map<string, PluginFrontendDiagnostic>;
  tornDown: boolean;
  /** War Room (Tweak #35): bundle-load attempt count per plugin, so a retry imports a cache-busted URL instead of the identical one. */
  loadAttempts: Map<string, number>;
  /** War Room (Tweak #35): plugin ids whose bundle load is in flight right now (for the reconcile watchdogs). */
  inFlightLoads: Set<string>;
  /** War Room (Tweak #35): whether the candidate fetch is in flight right now (for the reconcile watchdogs). */
  fetchInFlight: boolean;
}

export function createPluginFrontendReconcileState(): PluginFrontendReconcileState {
  return {
    records: new Map(),
    appliedHashes: new Map(),
    activeGenerations: new Map(),
    generationByPluginId: new Map(),
    pendingControllers: new Map(),
    pendingStatusOwners: new Map(),
    diagnostics: new Map(),
    tornDown: false,
    loadAttempts: new Map(),
    inFlightLoads: new Set(),
    fetchInFlight: false,
  };
}

export interface PluginFrontendReconcileDeps {
  fetchCandidates: () => Promise<PluginFrontendFetchResult>;
  importModule: (url: string) => Promise<unknown>;
  applyCss: (pluginId: string, url: string | null) => void | Promise<void>;
  retainCss: (pluginId: string) => () => void;
  resetCrashedSlots: (pluginId: string) => void;
  setRegistrations: (
    pluginId: string,
    registrations: PluginRegistrationSet,
  ) => void;
  removeRegistrations: (pluginId: string) => void;
  beginSlotBatch: () => () => void;
  warn: (message: string) => void;
  routePluginId: () => string | null;
  mountTimeoutMs?: number;
  /** War Room (Tweak #35): per-bundle import timeout; defaults to PLUGIN_FRONTEND_IMPORT_TIMEOUT_MS. */
  importTimeoutMs?: number;
  /** War Room (Tweak #35): bundle load start/end observations for the reconcile instrumentation. */
  loadEvent?: (event: PluginFrontendLoadEvent) => void;
  diagnosticsChanged?: () => void;
  /**
   * War Room (Tweak #36): false once the reconcile that owns these deps has
   * been superseded (a boot the watchdog abandoned). A stale reconcile must
   * not touch shared state: the newer generation owns the records, the
   * registrations and the diagnostics now. Defaults to always-current.
   */
  isCurrent?: () => boolean;
}

interface MountedContentScript {
  id: string;
  dispose: PluginContentScriptDisposer | null;
}

interface ActivePluginFrontendGeneration {
  generation: number;
  hash: string;
  controller: AbortController;
  statusOwner: symbol;
  scripts: MountedContentScript[];
  cssRelease: (() => void) | null;
  disposed: boolean;
}

const DEFAULT_CONTENT_SCRIPT_MOUNT_TIMEOUT_MS = 10_000;

class ContentScriptMountError extends Error {
  constructor(
    readonly scriptId: string,
    message: string,
  ) {
    super(message);
    this.name = "ContentScriptMountError";
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function publishDiagnostic(
  state: PluginFrontendReconcileState,
  deps: PluginFrontendReconcileDeps,
  diagnostic: PluginFrontendDiagnostic,
): void {
  state.diagnostics.set(diagnostic.pluginId, diagnostic);
  deps.diagnosticsChanged?.();
}

async function callDisposer(
  pluginId: string,
  scriptId: string,
  disposer: PluginContentScriptDisposer,
  deps: PluginFrontendReconcileDeps,
): Promise<PluginFrontendFailure | null> {
  try {
    await runWithPluginDomIsolationAsync(() => disposer(), pluginId);
    return null;
  } catch (error) {
    const message = errorMessage(error);
    deps.warn(
      `[plugin:${pluginId}] content script "${scriptId}" cleanup failed: ${message}`,
    );
    return { phase: "dispose", message, scriptId };
  }
}

async function disposeGeneration(
  pluginId: string,
  activation: ActivePluginFrontendGeneration,
  deps: PluginFrontendReconcileDeps,
): Promise<PluginFrontendFailure[]> {
  if (activation.disposed) return [];
  activation.disposed = true;
  activation.controller.abort();
  const failures: PluginFrontendFailure[] = [];
  for (const script of [...activation.scripts].reverse()) {
    if (script.dispose === null) continue;
    const failure = await callDisposer(
      pluginId,
      script.id,
      script.dispose,
      deps,
    );
    if (failure !== null) failures.push(failure);
  }
  activation.cssRelease?.();
  activation.cssRelease = null;
  clearPluginThreadRowStatusesByOwner(activation.statusOwner);
  return failures;
}

async function deactivateCommittedGeneration(
  pluginId: string,
  state: PluginFrontendReconcileState,
  deps: PluginFrontendReconcileDeps,
  removePublishedUi = true,
): Promise<PluginFrontendFailure[]> {
  const active = state.activeGenerations.get(pluginId);
  if (active === undefined) {
    clearPluginThreadRowStatuses(pluginId);
    return [];
  }
  const failures = await disposeGeneration(pluginId, active, deps);
  clearPluginThreadRowStatuses(pluginId);
  state.activeGenerations.delete(pluginId);
  state.appliedHashes.delete(pluginId);
  if (removePublishedUi) {
    deps.removeRegistrations(pluginId);
    deps.applyCss(pluginId, null);
  }
  return failures;
}

async function mountWithTimeout(
  pluginId: string,
  registration: PluginContentScriptRegistration,
  generation: number,
  controller: AbortController,
  statusOwner: symbol,
  deps: PluginFrontendReconcileDeps,
): Promise<PluginContentScriptDisposer | null> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const mountPromise = Promise.resolve().then(() =>
    runWithPluginDomIsolationAsync(
      () =>
        registration.mount({
          pluginId,
          generation,
          signal: controller.signal,
          experimental_setThreadRowStatus: (
            threadId: unknown,
            status: unknown,
          ) => {
            if (controller.signal.aborted) return;
            if (typeof threadId !== "string") {
              deps.warn(
                `Cloudroom plugin "${pluginId}": contentScript.experimental_setThreadRowStatus: "threadId" must be a non-empty string`,
              );
              return;
            }
            const normalizedThreadId = threadId.trim();
            if (normalizedThreadId.length === 0) {
              deps.warn(
                `Cloudroom plugin "${pluginId}": contentScript.experimental_setThreadRowStatus: "threadId" must be a non-empty string`,
              );
              return;
            }
            const normalizedStatus = normalizePluginThreadRowStatus(
              status,
              (reason) =>
                deps.warn(`Cloudroom plugin "${pluginId}": ${reason}`),
            );
            if (normalizedStatus === undefined) return;
            setPluginThreadRowStatus(
              normalizedThreadId,
              pluginId,
              normalizedStatus,
              statusOwner,
            );
          },
        }),
      pluginId,
      controller.signal,
    ),
  );
  const timeoutMs =
    deps.mountTimeoutMs ?? DEFAULT_CONTENT_SCRIPT_MOUNT_TIMEOUT_MS;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(
        new ContentScriptMountError(
          registration.id,
          `mount timed out after ${timeoutMs}ms`,
        ),
      );
    }, timeoutMs);
  });
  try {
    const disposer = await Promise.race([mountPromise, timeoutPromise]);
    if (disposer !== undefined && typeof disposer !== "function") {
      throw new ContentScriptMountError(
        registration.id,
        "mount must return a cleanup function, a promise of one, or nothing",
      );
    }
    return disposer ?? null;
  } catch (error) {
    if (error instanceof ContentScriptMountError) throw error;
    throw new ContentScriptMountError(registration.id, errorMessage(error));
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
    if (timedOut) {
      void mountPromise
        .then(async (lateDisposer) => {
          if (typeof lateDisposer === "function") {
            await callDisposer(pluginId, registration.id, lateDisposer, deps);
          }
        })
        .catch(() => {});
    }
  }
}

async function activateContentScripts(
  pluginId: string,
  hash: string,
  generation: number,
  registrations: readonly PluginContentScriptRegistration[],
  controller: AbortController,
  statusOwner: symbol,
  cssRelease: (() => void) | null,
  deps: PluginFrontendReconcileDeps,
): Promise<
  | { ok: true; activation: ActivePluginFrontendGeneration }
  | { ok: false; failure: PluginFrontendFailure }
> {
  const activation: ActivePluginFrontendGeneration = {
    generation,
    hash,
    controller,
    statusOwner,
    scripts: [],
    cssRelease,
    disposed: false,
  };
  try {
    for (const registration of registrations) {
      const dispose = await mountWithTimeout(
        pluginId,
        registration,
        generation,
        controller,
        statusOwner,
        deps,
      );
      activation.scripts.push({ id: registration.id, dispose });
    }
    return { ok: true, activation };
  } catch (error) {
    controller.abort();
    await disposeGeneration(pluginId, activation, deps);
    const scriptId =
      error instanceof ContentScriptMountError ? error.scriptId : null;
    const message = errorMessage(error);
    deps.warn(
      `[plugin:${pluginId}] content script${scriptId === null ? "" : ` "${scriptId}"`} mount failed: ${message}`,
    );
    return {
      ok: false,
      failure: { phase: "mount", message, scriptId },
    };
  }
}

export async function reconcilePluginFrontends(
  state: PluginFrontendReconcileState,
  deps: PluginFrontendReconcileDeps,
): Promise<void> {
  if (state.tornDown) return;
  const isCurrent = deps.isCurrent ?? (() => true);
  state.fetchInFlight = true;
  let fetched: PluginFrontendFetchResult;
  try {
    fetched = await deps.fetchCandidates();
  } finally {
    state.fetchInFlight = false;
  }
  if (state.tornDown) return;
  // War Room (Tweak #36): superseded while the fetch was in flight — the
  // newer generation works from a fresher inventory; touching state from
  // this stale snapshot could only remove or overwrite its work.
  if (!isCurrent()) return;
  const { candidates } = fetched;
  const candidateIds = new Set(candidates.map((c) => c.pluginId));
  // War Room (Item 0, connection-drop resilience): an empty candidate list
  // never unmounts anything. A pass that collected no candidates carries
  // no evidence that any plugin is gone — during a connection blip the
  // inventory can come back empty while every plugin is in fact still
  // installed — so the removal pass runs only when the pass actually
  // listed candidates. A plugin missing from a NON-empty inventory is
  // still removed exactly as before. The follow-up ladder already treats
  // a zero-candidate fetch as work left undone and retries it.
  // War Room (F2): the gate is the LISTED set, not the candidate set, and
  // a listed-but-transient plugin is never removed. A pass can list
  // plugins while collecting zero candidates (everything mid-restart),
  // and a mounted plugin the inventory shows as `starting` or awaiting
  // its bundle is coming back — unmounting it was the statistics icon
  // vanishing during a server restart or plugin reload. Removal is now
  // only for a plugin the inventory does not list at all (a disabled
  // plugin is omitted from the enabled-only inventory the same way).
  for (const pluginId of fetched.listedPluginIds.size === 0
    ? []
    : [...state.records.keys()]) {
    if (candidateIds.has(pluginId)) continue;
    if (fetched.transientPluginIds.has(pluginId)) continue;
    state.pendingControllers.get(pluginId)?.abort();
    state.pendingControllers.delete(pluginId);
    await deactivateCommittedGeneration(pluginId, state, deps);
    if (!isCurrent()) return;
    state.records.delete(pluginId);
    state.appliedHashes.delete(pluginId);
    state.diagnostics.delete(pluginId);
    state.loadAttempts.delete(pluginId);
    deps.diagnosticsChanged?.();
  }
  const closeSlotBatch = deps.beginSlotBatch();
  try {
    await reconcileCandidates(candidates, state, deps);
  } finally {
    closeSlotBatch();
  }
}

/**
 * War Room (Item 0, connection-drop resilience): the diagnostic view of the
 * generation currently mounted for a plugin, or null when none is. A failed
 * replacement pass reports its failure alongside this still-active
 * generation instead of deactivating it.
 */
function activeGenerationDiagnostic(
  state: PluginFrontendReconcileState,
  pluginId: string,
): PluginFrontendActiveGenerationDiagnostic | null {
  const active = state.activeGenerations.get(pluginId);
  if (active === undefined) return null;
  return {
    generation: active.generation,
    hash: active.hash,
    contentScriptIds: active.scripts.map(({ id }) => id),
  };
}

async function reconcileCandidates(
  candidates: readonly PluginFrontendCandidate[],
  state: PluginFrontendReconcileState,
  deps: PluginFrontendReconcileDeps,
): Promise<void> {
  // War Room (Tweak #36): see the isCurrent dep — a superseded reconcile
  // checks this after every await and bails out without touching state.
  const isCurrent = deps.isCurrent ?? (() => true);
  await runWithConcurrencyLimit(
    orderPluginFrontendCandidates(candidates, deps.routePluginId()),
    PLUGIN_FRONTEND_LOAD_CONCURRENCY,
    async (candidate) => {
      const pluginId = candidate.pluginId;
      const previous = state.records.get(pluginId);
      if (
        previous !== undefined &&
        previous.status !== "failed" &&
        state.appliedHashes.get(pluginId) === candidate.bundle.hash
      ) {
        return;
      }
      deps.resetCrashedSlots(pluginId);
      // War Room (Tweak #35): count load attempts per plugin so a retry
      // imports a cache-busted URL (see bundleUrlForAttempt) instead of the
      // identical URL whose import may be wedged in the module map.
      const attempt = (state.loadAttempts.get(pluginId) ?? 0) + 1;
      state.loadAttempts.set(pluginId, attempt);
      state.inFlightLoads.add(pluginId);
      let loaded: Map<string, PluginFrontendRecord>;
      try {
        loaded = await loadPluginFrontends(
          [candidate],
          {
            importModule: deps.importModule,
            injectCss: () => {},
            warn: deps.warn,
            importTimeoutMs: deps.importTimeoutMs,
            onLoadEvent: deps.loadEvent,
          },
          new Map([[pluginId, attempt]]),
        );
      } finally {
        state.inFlightLoads.delete(pluginId);
      }
      const record = loaded.get(pluginId);
      if (record === undefined) return;
      if (!isCurrent()) return;
      if (record.status === "failed") {
        // War Room (Item 0, connection-drop resilience): a bundle that
        // fails to load — the classic shape of a brief connection drop —
        // never unmounts the generation already on screen. The mounted
        // generation keeps its registrations, CSS and applied hash; the
        // failure is recorded (so the follow-up ladder keeps retrying)
        // and the diagnostic names the still-active generation. Only
        // when nothing is mounted does the old deactivate run, and it is
        // a no-op beyond clearing stray thread-row statuses.
        const active = activeGenerationDiagnostic(state, pluginId);
        if (active === null) {
          await deactivateCommittedGeneration(pluginId, state, deps);
          if (!isCurrent()) return;
        }
        state.records.set(pluginId, record);
        publishDiagnostic(state, deps, {
          pluginId,
          status: "failed",
          active,
          lastFailure: {
            phase: "load",
            message: record.error,
            scriptId: null,
          },
        });
        return;
      }
      if (record.status === "needs-update") {
        // War Room (Item 0): same rule — an incompatible replacement
        // bundle leaves the working generation mounted until a
        // compatible one actually loads.
        const active = activeGenerationDiagnostic(state, pluginId);
        if (active === null) {
          await deactivateCommittedGeneration(pluginId, state, deps);
          if (!isCurrent()) return;
        }
        state.records.set(pluginId, record);
        publishDiagnostic(state, deps, {
          pluginId,
          status: "needs-update",
          active,
          sdkMajor: record.sdkMajor,
          sdkVersion: record.sdkVersion,
          lastFailure: null,
        });
        return;
      }

      let collected: ReturnType<typeof collectPluginAppRegistrations>;
      const shortcutWarnings: string[] = [];
      try {
        const definition = record.module.default;
        if (!isPluginAppDefinition(definition)) {
          throw new Error(
            "the bundle's default export is not definePluginApp(...) from @cloudroom/plugin-sdk/app",
          );
        }
        collected = collectPluginAppRegistrations(
          definition,
          (reason) => {
            deps.warn(
              `[plugin:${pluginId}] composer customization rejected: ${reason}`,
            );
          },
          (reason) => {
            deps.warn(`[plugin:${pluginId}] ${reason}`);
            shortcutWarnings.push(reason);
          },
        );
      } catch (error) {
        const message = errorMessage(error);
        deps.warn(
          `[plugin:${pluginId}] frontend registration failed: ${message}`,
        );
        // War Room (Item 0): a replacement whose setup throws leaves the
        // mounted generation untouched, like a failed load above.
        const active = activeGenerationDiagnostic(state, pluginId);
        if (active === null) {
          await deactivateCommittedGeneration(pluginId, state, deps);
          if (!isCurrent()) return;
        }
        const failed: PluginFrontendRecord = {
          pluginId,
          status: "failed",
          error: message,
        };
        state.records.set(pluginId, failed);
        publishDiagnostic(state, deps, {
          pluginId,
          status: "failed",
          active,
          lastFailure: { phase: "setup", message, scriptId: null },
        });
        return;
      }

      const generation = (state.generationByPluginId.get(pluginId) ?? 0) + 1;
      state.generationByPluginId.set(pluginId, generation);
      await deps.applyCss(pluginId, candidate.bundle.cssUrl);
      if (!isCurrent()) return;
      const cssRelease =
        collected.contentScripts.length > 0 ? deps.retainCss(pluginId) : null;
      const disposeFailures = await deactivateCommittedGeneration(
        pluginId,
        state,
        deps,
        false,
      );
      if (!isCurrent()) return;
      const controller = new AbortController();
      const statusOwner = Symbol(
        `${pluginId}:content-script-generation:${generation}`,
      );
      state.pendingControllers.set(pluginId, controller);
      state.pendingStatusOwners.set(pluginId, statusOwner);
      const activationResult = await activateContentScripts(
        pluginId,
        candidate.bundle.hash,
        generation,
        collected.contentScripts,
        controller,
        statusOwner,
        cssRelease,
        deps,
      );
      // War Room (Tweak #36): only remove the pending entries if they are
      // still ours — a newer generation may have registered its own for
      // this plugin while this activation was in flight.
      if (state.pendingControllers.get(pluginId) === controller) {
        state.pendingControllers.delete(pluginId);
      }
      if (state.pendingStatusOwners.get(pluginId) === statusOwner) {
        state.pendingStatusOwners.delete(pluginId);
      }
      if (state.tornDown) {
        if (activationResult.ok) {
          await disposeGeneration(pluginId, activationResult.activation, deps);
        }
        deps.removeRegistrations(pluginId);
        deps.applyCss(pluginId, null);
        return;
      }
      if (!isCurrent()) {
        // Superseded mid-activation: dispose the generation this stale
        // reconcile just mounted instead of committing it. The newer
        // generation's registrations and records stay untouched.
        if (activationResult.ok) {
          await disposeGeneration(pluginId, activationResult.activation, deps);
        }
        return;
      }
      if (!activationResult.ok) {
        deps.removeRegistrations(pluginId);
        deps.applyCss(pluginId, null);
        const failed: PluginFrontendRecord = {
          pluginId,
          status: "failed",
          error: activationResult.failure.message,
        };
        state.records.set(pluginId, failed);
        publishDiagnostic(state, deps, {
          pluginId,
          status: "failed",
          active: null,
          lastFailure: activationResult.failure,
        });
        return;
      }

      state.activeGenerations.set(pluginId, activationResult.activation);
      deps.setRegistrations(pluginId, collected);
      state.records.set(pluginId, record);
      state.appliedHashes.set(pluginId, candidate.bundle.hash);
      // War Room (Tweak #36): the load-attempt counter is deliberately NOT
      // reset on success. It is monotonic for the page lifetime (cleared
      // only on dispose/removal), so a later reload of this plugin keeps
      // importing cache-busted URLs instead of first retrying the original
      // URL — the one whose import may have wedged in the module map.
      publishDiagnostic(state, deps, {
        pluginId,
        status: "active",
        active: {
          generation: activationResult.activation.generation,
          hash: activationResult.activation.hash,
          contentScriptIds: activationResult.activation.scripts.map(
            ({ id }) => id,
          ),
        },
        lastFailure: disposeFailures[0] ?? null,
        shortcutWarnings,
      });
    },
  );
}

export async function disposePluginFrontends(
  state: PluginFrontendReconcileState,
  deps: PluginFrontendReconcileDeps,
): Promise<void> {
  state.tornDown = true;
  const pendingPluginIds = [...state.pendingControllers.keys()];
  for (const [pluginId, controller] of state.pendingControllers) {
    controller.abort();
    const statusOwner = state.pendingStatusOwners.get(pluginId);
    if (statusOwner !== undefined) {
      clearPluginThreadRowStatusesByOwner(statusOwner);
    }
  }
  state.pendingControllers.clear();
  state.pendingStatusOwners.clear();
  const pluginIds = new Set([
    ...pendingPluginIds,
    ...state.records.keys(),
    ...state.activeGenerations.keys(),
  ]);
  for (const pluginId of pluginIds) {
    const active = state.activeGenerations.get(pluginId);
    if (active !== undefined) {
      await disposeGeneration(pluginId, active, deps);
    }
    clearPluginThreadRowStatuses(pluginId);
    deps.removeRegistrations(pluginId);
    deps.applyCss(pluginId, null);
  }
  state.records.clear();
  state.appliedHashes.clear();
  state.activeGenerations.clear();
  state.diagnostics.clear();
  state.loadAttempts.clear();
  state.inFlightLoads.clear();
  state.fetchInFlight = false;
  deps.diagnosticsChanged?.();
}

/** Build 56: the shortest gap between reconcile starts, and the longer
 *  one after a failed pass. A reconcile fetches the plugin list and can
 *  import bundles; nothing a user does needs it more often than this, and
 *  a broadcast loop can't make it continuous any more. */
export const PLUGIN_RECONCILE_MIN_INTERVAL_MS = 5_000;
export const PLUGIN_RECONCILE_FAILURE_INTERVAL_MS = 20_000;

export function createPluginFrontendReconcileScheduler(args: {
  /** Resolves false when the pass failed, so the next start waits longer. */
  run: () => Promise<boolean | void>;
  debounceMs?: number;
  minIntervalMs?: number;
  failureIntervalMs?: number;
}): { schedule: () => void } {
  const debounceMs = args.debounceMs ?? 250;
  const minIntervalMs = args.minIntervalMs ?? PLUGIN_RECONCILE_MIN_INTERVAL_MS;
  const failureIntervalMs =
    args.failureIntervalMs ?? PLUGIN_RECONCILE_FAILURE_INTERVAL_MS;
  let inFlight = false;
  let queued = false;
  let nextAllowedAt = 0;
  let waitTimer: ReturnType<typeof setTimeout> | null = null;

  const requestRun = (): void => {
    if (inFlight) {
      queued = true;
      return;
    }
    const waitMs = nextAllowedAt - Date.now();
    if (waitMs > 0) {
      // One timer for the whole wait, however many triggers land in it.
      queued = true;
      if (waitTimer === null) {
        waitTimer = setTimeout(() => {
          waitTimer = null;
          if (queued && !inFlight) {
            queued = false;
            requestRun();
          }
        }, waitMs);
      }
      return;
    }
    void execute();
  };

  const execute = async (): Promise<void> => {
    inFlight = true;
    const startedAt = Date.now();
    let failed = false;
    try {
      failed = (await args.run()) === false;
    } catch {
      failed = true;
    } finally {
      inFlight = false;
      nextAllowedAt = startedAt + (failed ? failureIntervalMs : minIntervalMs);
      if (queued) {
        queued = false;
        // Through the interval check, never straight into another run:
        // the immediate queued rerun was how a trigger landing mid-run
        // bypassed the debounce entirely.
        requestRun();
      }
    }
  };
  const scheduler = createDebouncedCallbackScheduler({
    debounceMs,
    maxWaitMs: debounceMs * 4,
    onFlush: requestRun,
  });
  return { schedule: () => scheduler.schedule() };
}

/**
 * War Room: delays for re-running the plugin frontend reconcile when the last
 * pass left work undone: an enabled plugin still "starting" on the server, a
 * bundle that failed to load, or a candidate fetch that threw. Without this
 * the renderer retries only on the next `plugins-changed` broadcast, so a
 * frontend missed at launch (the Provider usage footer button) stays missing
 * until some unrelated plugin event, which can be many minutes away.
 */
export const PLUGIN_FRONTEND_FOLLOW_UP_DELAYS_MS: readonly number[] = [
  1_000, 2_000, 4_000, 8_000, 15_000, 30_000, 30_000, 60_000, 60_000, 120_000,
];

export function createPluginFrontendFollowUpScheduler(args: {
  needsFollowUp: () => boolean;
  run: () => void;
  /** War Room (Tweak #35): called once when the ladder runs out while work is still undone. */
  onExhausted?: () => void;
  delaysMs?: readonly number[];
  setTimeout?: (callback: () => void, ms: number) => unknown;
}): { afterReconcile: () => void; reset: () => void } {
  const delays = args.delaysMs ?? PLUGIN_FRONTEND_FOLLOW_UP_DELAYS_MS;
  const schedule =
    args.setTimeout ??
    ((callback: () => void, ms: number) => globalThis.setTimeout(callback, ms));
  let attempt = 0;
  let pending = false;
  let exhaustedNotified = false;
  let lastResetAt: number | null = null;
  return {
    // War Room (Tweak #36): an external trigger (a plugins-changed
    // broadcast, a page restore) re-arms the ladder from the first delay,
    // so one permanently-skipped plugin cannot leave the ladder exhausted
    // — and its teardown spent — for the rest of the session.
    reset() {
      // Build 56: only a genuinely fresh trigger re-arms the ladder.
      // Every plugins-changed broadcast used to reset it to the first
      // delay, so a broadcast loop pinned the follow-up at one second
      // forever and the backoff never happened. A repeat inside a minute
      // is the same news; the reconcile it schedules still runs (subject
      // to the scheduler's minimum interval), it just doesn't restart
      // the ladder.
      const now = Date.now();
      if (lastResetAt !== null && now - lastResetAt < 60_000) return;
      lastResetAt = now;
      attempt = 0;
      exhaustedNotified = false;
    },
    afterReconcile() {
      if (pending) return;
      if (!args.needsFollowUp()) {
        attempt = 0;
        exhaustedNotified = false;
        return;
      }
      const delay = delays[attempt];
      if (delay === undefined) {
        if (!exhaustedNotified) {
          exhaustedNotified = true;
          args.onExhausted?.();
        }
        return;
      }
      attempt += 1;
      pending = true;
      schedule(() => {
        pending = false;
        args.run();
      }, delay);
    },
  };
}

export interface PluginFrontendWorkLeftUndoneInput {
  tornDown: boolean;
  lastReconcileFailed: boolean;
  serverPluginsStarting: boolean;
  records: Iterable<{ status: string }>;
  lastFetch: PluginFrontendFetchDetail | null;
}

/**
 * War Room: whether the last reconcile left plugin frontends uncollected, so
 * the follow-up ladder should keep retrying. Beyond the original triggers
 * (reconcile threw, server plugins still starting, a bundle failed), Tweak
 * #34 treats two "successful but empty" shapes as undone: a list fetch that
 * returned zero candidates, and a fetch with candidates that collected none
 * of them. Both are the shape the swallowed boot 401 produced.
 */
export function pluginFrontendWorkLeftUndone(
  input: PluginFrontendWorkLeftUndoneInput,
): boolean {
  if (input.tornDown) return false;
  if (input.lastReconcileFailed || input.serverPluginsStarting) return true;
  let collected = 0;
  for (const record of input.records) {
    if (record.status === "failed") return true;
    if (record.status === "loaded") collected += 1;
  }
  if (input.lastFetch === null || input.lastFetch.outcome !== "ok") {
    return false;
  }
  const skipped = input.lastFetch.skipped ?? [];
  // Build 56: only a transient skip is work left undone — a plugin still
  // starting, or one whose bundle isn't built yet. A plugin in a lasting
  // non-loadable state (status=error and friends) used to count too, so
  // one broken plugin kept the ladder armed for the whole session and
  // every broadcast restarted it. Its own plugins-changed, when it
  // recovers, is what brings it back.
  const transientSkip = skipped.some(
    (skip) =>
      skip.hasApp &&
      (skip.reason === "status=starting" || skip.reason === "bundle-null"),
  );
  if (transientSkip) return true;
  if (input.lastFetch.candidateCount === 0) {
    // An inventory that named plugins and skipped every one of them for
    // lasting reasons is a settled answer, not a missed boot. A bare
    // empty list still counts: that's the shape a swallowed boot failure
    // produced.
    return skipped.length === 0;
  }
  return collected === 0;
}

const state = createPluginFrontendReconcileState();
/**
 * War Room (Tweak #36): generation counter for boot reconciles. A boot the
 * watchdog abandons keeps running against the shared module state; without
 * this guard its late settle could deactivate or overwrite the NEWER
 * generation a fresh boot committed (the footer icon appearing, then
 * disappearing). Each boot captures the incremented value; abandoning a
 * boot increments it again, which makes the wedged boot stale everywhere
 * it checks.
 */
let reconcileEpoch = 0;
let bootPromise: Promise<void> | null = null;
/** War Room (Tweak #35): bootPromise raced against the boot watchdog — this is what boot/live callers await, so a wedged boot cannot block them forever. */
let bootAwaitable: Promise<void> | null = null;
/** War Room (Tweak #35): the boot watchdog abandoned a wedged boot; the next schedule starts a fresh boot instead of awaiting the stuck one. */
let bootAbandoned = false;
let lastReconcileFailed = false;
const followUp = createPluginFrontendFollowUpScheduler({
  needsFollowUp: () =>
    pluginFrontendWorkLeftUndone({
      tornDown: state.tornDown,
      lastReconcileFailed,
      serverPluginsStarting: getServerPluginsStarting(),
      records: state.records.values(),
      lastFetch: lastFetchDetail,
    }),
  run: () => schedulePluginFrontendReconcileFromLadder(),
  onExhausted: () => {
    // War Room (Item 0, connection-drop resilience): the ladder giving up
    // is not a licence to tear down. Tweak #35 disposed every frontend
    // here when the fetch still failed with a 401; under Item 0 a failed
    // pass never removes what is on screen, so exhaustion simply stops
    // retrying and keeps the last-good mounts. A later plugins-changed
    // broadcast or page restore re-arms the ladder via reset() and a
    // successful pass reconciles from there.
  },
});
let browserDiagnosticsSnapshot: ReadonlyMap<string, PluginFrontendDiagnostic> =
  new Map();
const browserDiagnosticsListeners = new Set<() => void>();

function publishBrowserDiagnostics(): void {
  browserDiagnosticsSnapshot = new Map(state.diagnostics);
  for (const listener of browserDiagnosticsListeners) listener();
}

const PLUGIN_SLOT_BATCH_MAX_HOLD_MS = 150;

const browserReconcileDeps: PluginFrontendReconcileDeps = {
  fetchCandidates: fetchFrontendCandidates,
  // Build 56: the import itself shares the background lane, with its
  // deadline inside the lane. A dynamic import can't be cancelled, so a
  // hung one may keep its connection until the browser gives up — but the
  // lane slot frees on time, and activation happens after this returns,
  // so no slot is ever held across a mount that might call back in.
  importModule: (url) =>
    runInBackgroundLane(
      () =>
        withDeadline(
          import(/* @vite-ignore */ url),
          PLUGIN_FRONTEND_IMPORT_TIMEOUT_MS,
          "plugin bundle import",
        ),
      { deadlineMs: PLUGIN_FRONTEND_IMPORT_TIMEOUT_MS + 5_000 },
    ),
  applyCss: applyPluginCss,
  retainCss: retainPluginCss,
  routePluginId: () => getPluginPanelRoutePluginId(window.location.pathname),
  resetCrashedSlots: resetCrashedPluginSlots,
  setRegistrations: setPluginSlotRegistrations,
  removeRegistrations: removePluginSlotRegistrations,
  beginSlotBatch: () =>
    beginPluginSlotBatch({ maxHoldMs: PLUGIN_SLOT_BATCH_MAX_HOLD_MS }),
  warn: (message) => console.warn(message),
  loadEvent: (event) => {
    // War Room (Tweak #35): per-candidate load start/end lines in the server
    // log. recordPerf only queues the entry — the perf channel flushes on
    // its own interval with its own fetch — so reporting a load start is
    // never queued behind the import it observes.
    recordPluginFrontendLoad(
      event.phase === "start"
        ? `plugin=${event.pluginId} phase=start attempt=${event.attempt}`
        : `plugin=${event.pluginId} phase=end ms=${event.ms ?? 0} outcome=${event.outcome ?? "unknown"} attempt=${event.attempt}`,
    );
  },
  diagnosticsChanged: publishBrowserDiagnostics,
};

export function getPluginFrontendDiagnostics(): ReadonlyMap<
  string,
  PluginFrontendDiagnostic
> {
  return browserDiagnosticsSnapshot;
}

export function subscribePluginFrontendDiagnostics(
  listener: () => void,
): () => void {
  browserDiagnosticsListeners.add(listener);
  return () => {
    browserDiagnosticsListeners.delete(listener);
  };
}

interface PluginFrontendPageLifecycleDeps {
  restore: () => void;
  teardown: () => void;
}

export function createPluginFrontendPageLifecycle(
  deps: PluginFrontendPageLifecycleDeps,
): {
  onPageHide: (event: { persisted: boolean }) => void;
  onPageShow: (event: { persisted: boolean }) => void;
} {
  return {
    onPageHide(event) {
      if (event.persisted) return;
      deps.teardown();
    },
    onPageShow(event) {
      if (!event.persisted) return;
      deps.restore();
    },
  };
}

let pageLifecycleListenersInstalled = false;

function installPluginFrontendPageLifecycle(): void {
  if (pageLifecycleListenersInstalled) return;
  pageLifecycleListenersInstalled = true;
  const lifecycle = createPluginFrontendPageLifecycle({
    restore: () => schedulePluginFrontendReconcile(),
    teardown: () => {
      setPluginFrontendReconcilePending(true);
      void disposePluginFrontends(state, browserReconcileDeps);
    },
  });
  window.addEventListener("pagehide", (event) => lifecycle.onPageHide(event));
  window.addEventListener("pageshow", (event) => lifecycle.onPageShow(event));
}

let reconcileAttemptCount = 0;

/**
 * War Room (Tweak #34): report every boot/live reconcile attempt through the
 * UI perf channel so its outcome lands in the server log as
 * `plugin_frontend_reconcile`. Three fix attempts missed this bug because the
 * renderer left no readable record of the boot attempt anywhere.
 * Tweak #35 adds a start line (so a wedged attempt is visible while it is
 * still wedged, not only after it ends) and the candidate filter's skip
 * reasons in the summary.
 */
function reportPluginFrontendReconcileAttempt(
  reconcileError: unknown,
  attempt: number,
): void {
  let collectedCount = 0;
  let failedCount = 0;
  for (const record of state.records.values()) {
    if (record.status === "loaded") collectedCount += 1;
    else if (record.status === "failed") failedCount += 1;
  }
  // War Room (Tweak #36): the fetch label is the fetch's own outcome only.
  // A reconcile that failed AFTER a successful fetch used to report
  // fetch=<ErrorName>, which read as a fetch failure in the server log; a
  // post-fetch error now gets its own error= field.
  const fetchOutcome = lastFetchDetail?.outcome ?? "none";
  const skipped = lastFetchDetail?.skipped ?? [];
  const skippedDetail =
    skipped.length === 0
      ? "none"
      : skipped
          .slice(0, 6)
          .map((skip) => `${skip.pluginId}:${skip.reason}`)
          .join(",") +
        (skipped.length > 6 ? `,+${skipped.length - 6}more` : "");
  recordPluginFrontendReconcile(
    [
      `attempt=${attempt}`,
      `fetch=${fetchOutcome}`,
      // War Room (Tweak #48): the fetch error's message, not just its
      // name — a name of "Error" carried no information (see the
      // PluginFrontendFetchDetail.message note).
      ...(lastFetchDetail?.message
        ? [`fetchMsg="${lastFetchDetail.message}"`]
        : []),
      // War Room (Tweak #49, review S2): whether the Tweak #48
      // direct-fetch fallback produced this outcome — the field check
      // for the cancellation diagnosis.
      ...(lastFetchDetail?.via ? [`fetchVia=${lastFetchDetail.via}`] : []),
      ...(reconcileError !== null
        ? [`error=${describeFetchError(reconcileError)}`]
        : []),
      `candidates=${lastFetchDetail?.candidateCount ?? 0}`,
      `providerUsage=${lastFetchDetail?.providerUsageStatus ?? "absent"}`,
      // War Room (Tweak #36): provider-usage's collected record, alongside
      // its server-side status above — the pair distinguishes "the server
      // never listed it running" from "listed, but never collected here".
      `providerUsageRecord=${state.records.get("provider-usage")?.status ?? "none"}`,
      `collected=${collectedCount}`,
      `failed=${failedCount}`,
      `skipped=${skippedDetail}`,
    ].join(" "),
  );
}

function inFlightSummary(): string {
  const parts = [...state.inFlightLoads];
  if (state.fetchInFlight) parts.unshift("fetch");
  return parts.length > 0 ? parts.join(",") : "none";
}

const RECONCILE_WATCHDOG_DELAYS_MS: readonly number[] = [15_000, 60_000];

/**
 * War Room (Tweak #35): while a reconcile runs, report at +15 s and +60 s
 * which plugin loads are still in flight. The timers are independent of the
 * reconcile's own promises, and the perf channel flushes on its own
 * interval, so a wedged import cannot suppress its own watchdog line.
 * Returns a stop function to call when the reconcile finishes.
 */
function startReconcileWatchdogs(): () => void {
  let finished = false;
  const timers = RECONCILE_WATCHDOG_DELAYS_MS.map((afterMs) =>
    setTimeout(() => {
      if (finished) return;
      recordPluginFrontendWatchdog(
        `afterMs=${afterMs} inFlight=${inFlightSummary()}`,
      );
    }, afterMs),
  );
  return () => {
    finished = true;
    for (const timer of timers) clearTimeout(timer);
  };
}

/**
 * War Room (Tweak #35): how long boot/live callers wait for the boot
 * reconcile before treating it as wedged. A bundle import that never
 * settles otherwise blocks every live reconcile (and the lazy scheduler)
 * forever, because they all awaited the boot promise.
 */
export const PLUGIN_FRONTEND_BOOT_WATCHDOG_MS = 30_000;

export function raceBootAgainstWatchdog(
  boot: Promise<void>,
  timeoutMs: number,
): Promise<"settled" | "timed-out"> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve("timed-out"), timeoutMs);
    boot.then(
      () => {
        clearTimeout(timer);
        resolve("settled");
      },
      () => {
        clearTimeout(timer);
        resolve("settled");
      },
    );
  });
}

async function watchBootPromise(raw: Promise<void>): Promise<void> {
  const outcome = await raceBootAgainstWatchdog(
    raw,
    PLUGIN_FRONTEND_BOOT_WATCHDOG_MS,
  );
  if (outcome === "settled") return;
  // The boot reconcile is wedged (a bundle import that never settles).
  // Abandon it: mark the boot failed so the follow-up ladder arms, and clear
  // the boot promise so the next trigger starts a fresh reconcile instead
  // of awaiting this one forever.
  if (bootPromise === raw) {
    bootPromise = null;
    bootAwaitable = null;
    bootAbandoned = true;
    // War Room (Tweak #36): invalidate the wedged boot's epoch (and only
    // here, where this watchdog still owns the current boot) so its late
    // settle cannot touch the newer generation's state or bookkeeping.
    reconcileEpoch += 1;
    lastReconcileFailed = true;
  }
  recordPluginFrontendWatchdog(
    `boot afterMs=${PLUGIN_FRONTEND_BOOT_WATCHDOG_MS} inFlight=${inFlightSummary()}`,
  );
  followUp.afterReconcile();
}

export function bootPluginFrontends(): Promise<void> {
  if (bootPromise === null) {
    bootAbandoned = false;
    // War Room (Tweak #36): this boot owns the new epoch until the watchdog
    // abandons it (incrementing the epoch) or a later boot replaces it.
    const epoch = ++reconcileEpoch;
    const isCurrent = () => epoch === reconcileEpoch;
    const attempt = ++reconcileAttemptCount;
    const raw = (async () => {
      recordPluginFrontendReconcileStart(`kind=boot attempt=${attempt}`);
      const stopWatchdogs = startReconcileWatchdogs();
      let reconcileError: unknown = null;
      let failed = false;
      try {
        installPluginRuntime();
        installPluginFrontendPageLifecycle();
        await reconcilePluginFrontends(state, {
          ...browserReconcileDeps,
          isCurrent,
        });
      } catch (error) {
        reconcileError = error;
        failed = true;
        console.warn(
          `plugin frontend boot failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        stopWatchdogs();
      }
      // A stale (abandoned) boot writes nothing on its way out: the failed
      // flag, the attempt report and the follow-up check all belong to the
      // generation that owns the state now. (The watchdog already marked
      // the failure and armed the ladder when it abandoned this boot.)
      if (isCurrent()) {
        lastReconcileFailed = failed;
        reportPluginFrontendReconcileAttempt(reconcileError, attempt);
      }
    })().finally(() => {
      if (isCurrent()) followUp.afterReconcile();
    });
    bootPromise = raw;
    bootAwaitable = watchBootPromise(raw);
  }
  return bootAwaitable ?? bootPromise;
}

async function runLiveReconcile(): Promise<boolean> {
  setPluginFrontendReconcilePending(true);
  // War Room (Tweak #36): a live reconcile does not own an epoch, but it
  // goes stale the same way if a boot is abandoned or replaced while it
  // runs — the fresh boot redoes the full reconcile anyway.
  const epoch = reconcileEpoch;
  const isCurrent = () => epoch === reconcileEpoch;
  const attempt = ++reconcileAttemptCount;
  let reconcileError: unknown = null;
  let reportedByReboot = false;
  let stopWatchdogs: (() => void) | null = null;
  try {
    await (bootAwaitable ?? bootPromise);
    await markEnabledPluginListStale({ queryClient: appQueryClient });
    if (state.tornDown) {
      state.tornDown = false;
      bootPromise = null;
      bootAwaitable = null;
      // The reboot runs (and reports) its own reconcile attempt.
      reportedByReboot = true;
      await bootPluginFrontends();
      return !lastReconcileFailed;
    }
    recordPluginFrontendReconcileStart(`kind=live attempt=${attempt}`);
    stopWatchdogs = startReconcileWatchdogs();
    await reconcilePluginFrontends(state, {
      ...browserReconcileDeps,
      isCurrent,
    });
    if (isCurrent()) lastReconcileFailed = false;
  } catch (error) {
    reconcileError = error;
    if (isCurrent()) lastReconcileFailed = true;
    console.warn(
      `plugin frontend reconcile failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    stopWatchdogs?.();
    if (!reportedByReboot) {
      reportPluginFrontendReconcileAttempt(reconcileError, attempt);
    }
    setPluginFrontendReconcilePending(false);
    followUp.afterReconcile();
  }
  return reconcileError === null;
}

let liveScheduler: { schedule: () => void } | null = null;

export function schedulePluginFrontendReconcile(): void {
  // War Room (Tweak #36): every external entry (the plugins-changed
  // handler via the lazy wrapper, the page-restore path) re-arms the
  // follow-up ladder before scheduling, so fresh evidence gets a fresh
  // ladder. The ladder's own runs use the FromLadder variant below —
  // resetting there would pin the ladder to its first delay forever.
  followUp.reset();
  schedulePluginFrontendReconcileFromLadder();
}

function schedulePluginFrontendReconcileFromLadder(): void {
  if (bootPromise === null) {
    // War Room (Tweak #35): after the boot watchdog abandoned a wedged boot,
    // a schedule starts a fresh boot (which runs a full reconcile) instead
    // of being a no-op that leaves the wedged boot in place forever.
    if (bootAbandoned) void bootPluginFrontends();
    return;
  }
  liveScheduler ??= createPluginFrontendReconcileScheduler({
    run: runLiveReconcile,
  });
  liveScheduler.schedule();
}
