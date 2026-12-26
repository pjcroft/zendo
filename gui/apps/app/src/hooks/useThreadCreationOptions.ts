import { cloudModelOptions } from "@/cloud/cloud-api";
import {
  cloudHarness,
  cloudHarnessOption,
  useCloudroomConnection,
} from "@/hooks/queries/cloudroom-queries";
import {
  antigravityCloudModels,
  antigravityCloudState,
  useAntigravityCloud,
} from "@/lib/antigravity-cloud";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  AvailableModel,
  PermissionMode,
  ProviderComposerAction,
  ProviderInfo,
  ProviderModelCatalogScope,
  ReasoningLevel,
  ServiceTier,
} from "@cloudroom/domain";
import { reasoningLevelSchema } from "@cloudroom/domain";
import type {
  CreateExecutionInputSources,
  ExecutionInputFieldSource,
  ExistingThreadExecutionInputSources,
  SystemExecutionOptionsModelLoadError,
  SystemExecutionOptionsQuery,
} from "@cloudroom/server-contract";
import {
  PROJECT_CHECKOUT_ENVIRONMENT_PROVIDER_ID,
  GIT_WORKTREE_ENVIRONMENT_PROVIDER_ID,
} from "@cloudroom/client-core";
import type { PickerOption } from "@/components/pickers/OptionPicker";
import type { ModelPickerOption } from "@/components/pickers/model-picker-option";
import type { ProviderPickerOption } from "@/components/pickers/model-brand-prefix";
import {
  encodeProviderValue,
  parseEnvironmentValue,
} from "@/components/pickers/environment-picker-value";
import {
  openRouterModelDisplayName,
  openRouterPiModelId,
  useOpenRouterCatalogNamesValue,
  useOpenRouterModelSelectionValue,
} from "@/lib/openrouter-models";
import { PERMISSION_MODE_OPTIONS } from "@/lib/permission-mode-options";
import { useRootComposeReuseEnvironment } from "@/lib/root-compose-selection";
import { getProviderIconInfo } from "@/lib/provider-icon";
import {
  DENIED_CLOUD_PROVIDER_IDS,
  coreHarnessOrderIndex,
  isCloudProviderHidden,
} from "@/lib/cloud-harnesses";
import { fastServiceTierLabel } from "@/lib/reasoning-labels";
import {
  permissionModeRank,
  providerModelCatalogDependsOnWorkspace,
} from "@cloudroom/domain";
import { selectPrimaryHost, useHosts } from "./queries/host-queries";
import {
  useKnownProviderModelCatalogScope,
  useSystemProviderStates,
  useSystemConfig,
  useSystemExecutionOptions,
} from "./queries/system-queries";
import {
  usePromptBoxEnvironmentPreference,
  usePromptBoxModelPreference,
  usePromptBoxPermissionModePreference,
  usePromptBoxProviderPreference,
  usePromptBoxReasoningLevelPreference,
  usePromptBoxServiceTierPreference,
  useSetPromptBoxProviderModelReasoningPreference,
} from "./thread-creation-options/persisted-selection-fields";
import {
  buildExecutionInputSources,
  formatModelLabel,
  getInitialThreadPromptSelections,
  resolvePermissionModeSelection,
  syncUntouchedThreadPromptSelections,
  type ScopedExecutionInputSources,
  type ThreadPromptField,
  type ThreadPromptSelections,
  type UseComponentLocalCreationOptions,
  type UseNewThreadCreationOptions,
  type UsePromptModelReasoningOptions,
  updateThreadPromptSelections,
} from "./thread-creation-options/selection-state";
import {
  resolveModelCatalogSelection,
  resolveModelReasoningLevel,
} from "./thread-creation-options/model-catalog-selection";
import { useProviderInfoRegistry } from "./thread-creation-options/provider-info-registry";

export { formatModelLabel, resolvePermissionModeSelection };

const EMPTY_PROVIDERS: ProviderInfo[] = [];
const EMPTY_COMPOSER_ACTIONS: ProviderComposerAction[] = [];

// The Core harness order and the denylist live in lib/cloud-harnesses.ts,
// shared with the app thread pool so the two can't drift.

const DEFAULT_SUPPORTED_PERMISSION_MODES: readonly PermissionMode[] = ["full"];

const PERMISSION_CEILING_REASON =
  "Above the selected machine's permission limit. Change it in Settings → Machines.";

// War Room tweak #14: picker label for a Core-reported Claude model id
// ("claude-sonnet-5-5" → "Sonnet 5.5", "claude-haiku-4-5-20251001" →
// "Haiku 4.5"). A port of the provider-claude-code plugin's
// `claudeModelLabel` (gui/plugins/provider-claude-code/src/model-catalog-data.ts),
// which the app cannot import; keep the two in step.
function claudeCloudModelLabel(id: string): string | null {
  const [, family, major, minor, oneMillion] =
    /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/u.exec(id) ??
    [];
  if (!family || !major) return null;
  const name = `${family.charAt(0).toUpperCase()}${family.slice(1)} ${minor ? `${major}.${minor}` : major}`;
  return oneMillion ? `${name} (1M)` : name;
}

type StringSelectionSetter = (value: string) => void;
type ServiceTierSelectionSetter = (value: ServiceTier | undefined) => void;
type ReasoningLevelSelectionSetter = (value: ReasoningLevel) => void;
type PermissionModeSelectionSetter = (value: PermissionMode) => void;
type ClearSelectionHandler = () => void;

interface ModelReasoningSelection {
  model: string;
  reasoningLevel?: ReasoningLevel;
  serviceTier?: ServiceTier;
}

// Omitting reasoningLevel keeps that provider's last-selected level.
interface ProviderModelReasoningSelection
  extends Omit<ModelReasoningSelection, "reasoningLevel"> {
  providerId: string;
  reasoningLevel?: ReasoningLevel;
}

type ProviderModelReasoningSelectionSetter = (
  selection: ProviderModelReasoningSelection,
) => void;

interface UseThreadCreationOptionsResult<TExecutionInputSources> {
  executionOptionsRouting: SystemExecutionOptionsQuery;
  selectedProviderId: string;
  setSelectedProviderId: StringSelectionSetter;
  setProviderModelReasoning: ProviderModelReasoningSelectionSetter;
  providers: readonly ProviderInfo[];
  providerOptions: ProviderPickerOption[];
  hasMultipleProviders: boolean;
  selectedProviderDisplayName: string;
  selectedProviderComposerActions: readonly ProviderComposerAction[];
  selectedModel: string;
  setSelectedModel: StringSelectionSetter;
  serviceTier: ServiceTier | undefined;
  setServiceTier: ServiceTierSelectionSetter;
  reasoningLevel: ReasoningLevel;
  /** The pick is the self-hosted Core's own Pi model with an untouched effort: start without one. */
  reasoningLevelIsModelDefault: boolean;
  setReasoningLevel: ReasoningLevelSelectionSetter;
  permissionMode: PermissionMode;
  setPermissionMode: PermissionModeSelectionSetter;
  environmentSelectionValue: string;
  setEnvironmentSelectionValue: StringSelectionSetter;
  clearReuseEnvironment: ClearSelectionHandler;
  activeModel: AvailableModel | undefined;
  modelOptions: ModelPickerOption[];
  moreModelOptions: ModelPickerOption[];
  isLoadingModels: boolean;
  modelLoadFailed: boolean;
  modelLoadError: SystemExecutionOptionsModelLoadError | null;
  modelCatalogIsVerified: boolean;
  reasoningOptions: PickerOption<ReasoningLevel>[];
  permissionModeOptions: PickerOption<PermissionMode>[];
  supportsPermissionModeSelection: boolean;
  permissionModeIsVerified: boolean;
  supportsServiceTier: boolean;
  /** The selected model offers Ultra Fast on this machine. */
  supportsUltraFast: boolean;
  serviceTierSupportByProvider: Record<string, boolean>;
  serviceTierFastLabel: string;
  executionInputSources: TExecutionInputSources;
  /** The user picked an access mode, unlike a source forced explicit by another field (#2166). */
  permissionModePicked: boolean;
}

interface ResolveThreadCreationProviderRoutingArgs {
  environmentId?: string;
  environmentHostId?: string;
  environmentSelectionValue: string;
  modelCatalogScope?: ProviderModelCatalogScope;
  scope: "component-local" | "new-thread";
}

function resolveThreadCreationProviderRouting({
  environmentId,
  environmentHostId,
  environmentSelectionValue,
  modelCatalogScope,
  scope,
}: ResolveThreadCreationProviderRoutingArgs): SystemExecutionOptionsQuery {
  if (scope === "component-local") {
    if (environmentId === undefined) {
      return {};
    }
    if (
      environmentHostId !== undefined &&
      !providerModelCatalogDependsOnWorkspace(modelCatalogScope)
    ) {
      return { hostId: environmentHostId };
    }
    return { environmentId };
  }
  const parsed = parseEnvironmentValue(environmentSelectionValue);
  if (parsed?.type === "reuse" && parsed.environmentId !== null) {
    return { environmentId: parsed.environmentId };
  }
  return {};
}

const NO_MODEL_LOAD_ERROR: SystemExecutionOptionsModelLoadError | null = null;

type InitialReadyProviderResolution =
  | { status: "unresolved" }
  | { status: "resolved"; providerId: string | null };

const LEGACY_MANAGED_WORKTREE_VALUE = /^host:[^:]+:worktree$/;
const LEGACY_HOST_LOCAL_VALUE = /^host:[^:]+:local$/;

function migrateLegacyStoredEnvironmentValue(stored: string): string {
  if (LEGACY_MANAGED_WORKTREE_VALUE.test(stored)) {
    return encodeProviderValue(GIT_WORKTREE_ENVIRONMENT_PROVIDER_ID);
  }
  if (LEGACY_HOST_LOCAL_VALUE.test(stored)) {
    return encodeProviderValue(PROJECT_CHECKOUT_ENVIRONMENT_PROVIDER_ID);
  }
  return stored;
}

export function sanitizeStoredEnvironmentValue(stored: string): string {
  if (!stored) return "";
  const migrated = migrateLegacyStoredEnvironmentValue(stored);
  const parsed = parseEnvironmentValue(migrated);
  if (parsed?.type === "reuse") return "";
  return migrated;
}

const EMPTY_THREAD_CREATION_OPTIONS: UsePromptModelReasoningOptions = {};

export function useThreadCreationOptions(
  options: UseComponentLocalCreationOptions,
): UseThreadCreationOptionsResult<ExistingThreadExecutionInputSources>;
export function useThreadCreationOptions(
  options?: UseNewThreadCreationOptions,
): UseThreadCreationOptionsResult<CreateExecutionInputSources>;
export function useThreadCreationOptions(
  options: UsePromptModelReasoningOptions,
): UseThreadCreationOptionsResult<ScopedExecutionInputSources>;
export function useThreadCreationOptions(
  options?: UsePromptModelReasoningOptions,
): UseThreadCreationOptionsResult<ScopedExecutionInputSources> {
  const {
    enabled = true,
    environmentId,
    environmentHostId,
    initialEnvironmentSelectionValue,
    initialModel,
    initialProviderId,
    initialPermissionMode,
    initialReasoningLevel,
    initialServiceTier,
    preferReadyProviderWhenUnset = false,
    preferenceProjectId,
    resolveProviderRouting,
    resetKey,
    scope = "new-thread",
  } = options ?? EMPTY_THREAD_CREATION_OPTIONS;
  const { setValue: setStoredProviderId, value: storedProviderId } =
    usePromptBoxProviderPreference();
  const setStoredProviderModelReasoning =
    useSetPromptBoxProviderModelReasoningPreference();
  const { setValue: setStoredPermissionMode, value: storedPermissionMode } =
    usePromptBoxPermissionModePreference();
  const {
    setValue: setStoredEnvironmentSelectionValue,
    value: storedEnvironmentSelectionValue,
  } = usePromptBoxEnvironmentPreference(preferenceProjectId);
  const [rootComposeReuseValue, setRootComposeReuseValue] =
    useRootComposeReuseEnvironment();
  const [threadSelections, setThreadSelections] =
    useState<ThreadPromptSelections>(() =>
      getInitialThreadPromptSelections({
        initialEnvironmentSelectionValue,
        initialModel,
        initialProviderId,
        initialPermissionMode,
        initialReasoningLevel,
        initialServiceTier,
      }),
    );
  const [initialReadyProvider, setInitialReadyProvider] =
    useState<InitialReadyProviderResolution>({ status: "unresolved" });
  const localProviderSelectionsRef = useRef<
    Map<string, ModelReasoningSelection>
  >(new Map());
  const [localProvidersUsingDefaults, setLocalProvidersUsingDefaults] =
    useState<ReadonlySet<string>>(() => new Set());
  const touchedThreadFieldsRef = useRef<Set<ThreadPromptField>>(new Set());
  const [touchedThreadFields, setTouchedThreadFields] = useState<
    ReadonlySet<ThreadPromptField>
  >(() => new Set());
  const [threadResetKey, setThreadResetKey] = useState<
    string | number | null | undefined
  >(resetKey);
  const threadResetKeyRef = useRef<string | number | null | undefined>(
    resetKey,
  );
  const markTouchedFields = useCallback((...fields: ThreadPromptField[]) => {
    let changed = false;
    for (const field of fields) {
      if (!touchedThreadFieldsRef.current.has(field)) {
        touchedThreadFieldsRef.current.add(field);
        changed = true;
      }
    }
    if (changed) {
      setTouchedThreadFields(new Set(touchedThreadFieldsRef.current));
    }
  }, []);
  const prevNextThreadSelectionsRef = useRef<ThreadPromptSelections | null>(
    null,
  );
  const usesLocalThreadSelections = scope !== "new-thread";
  const usesStoredCreateSelections = scope === "new-thread";
  const nextThreadSelections = useMemo(
    () =>
      getInitialThreadPromptSelections({
        initialEnvironmentSelectionValue,
        initialModel,
        initialProviderId,
        initialPermissionMode,
        initialReasoningLevel,
        initialServiceTier,
      }),
    [
      initialEnvironmentSelectionValue,
      initialModel,
      initialProviderId,
      initialPermissionMode,
      initialReasoningLevel,
      initialServiceTier,
    ],
  );
  const renderedThreadSelections = useMemo(() => {
    if (!usesLocalThreadSelections) {
      return nextThreadSelections;
    }
    if (threadResetKey !== resetKey) {
      return nextThreadSelections;
    }
    return syncUntouchedThreadPromptSelections({
      currentSelections: threadSelections,
      nextSelections: nextThreadSelections,
      touchedFields: touchedThreadFields,
    });
  }, [
    nextThreadSelections,
    resetKey,
    threadResetKey,
    threadSelections,
    touchedThreadFields,
    usesLocalThreadSelections,
  ]);

  const systemConfig = useSystemConfig();
  const settingsHiddenProviderIds =
    systemConfig.data?.generalSettings.hiddenProviderIds ?? [];
  // Build 60: a cloud create treats the denied harnesses (Hermes,
  // Cursor) as hidden for selection too, so a stored Hermes pick falls
  // back to a real provider instead of sitting on a tab that isn't there.
  const hiddenProviderIds = usesStoredCreateSelections
    ? options?.cloud === true
      ? [...settingsHiddenProviderIds, ...DENIED_CLOUD_PROVIDER_IDS]
      : settingsHiddenProviderIds
    : [];
  const visibleProvider = (id: string | null | undefined) =>
    id && !hiddenProviderIds.includes(id) ? id : "";
  const selectedProviderIdBeforeReadyFallback = usesStoredCreateSelections
    ? visibleProvider(storedProviderId) ||
      visibleProvider(renderedThreadSelections.selectedProviderId)
    : renderedThreadSelections.selectedProviderId;
  const rawPermissionMode = usesStoredCreateSelections
    ? storedPermissionMode || renderedThreadSelections.permissionMode
    : renderedThreadSelections.permissionMode;
  const rawEnvironmentSelectionValue =
    scope === "new-thread"
      ? (rootComposeReuseValue ??
        sanitizeStoredEnvironmentValue(storedEnvironmentSelectionValue))
      : renderedThreadSelections.environmentSelectionValue;

  const knownModelCatalogScope = useKnownProviderModelCatalogScope(
    selectedProviderIdBeforeReadyFallback,
  );
  const executionOptionsQueryEnabled = enabled;
  const executionOptionsRouting = resolveProviderRouting
    ? resolveProviderRouting(
        rawEnvironmentSelectionValue,
        selectedProviderIdBeforeReadyFallback,
      )
    : resolveThreadCreationProviderRouting({
        environmentId,
        environmentHostId,
        environmentSelectionValue: rawEnvironmentSelectionValue,
        ...(knownModelCatalogScope === undefined
          ? {}
          : { modelCatalogScope: knownModelCatalogScope }),
        scope,
      });
  const canResolveReadyProvider =
    executionOptionsQueryEnabled &&
    scope === "new-thread" &&
    preferReadyProviderWhenUnset &&
    selectedProviderIdBeforeReadyFallback.length === 0;
  const shouldResolveReadyProvider =
    canResolveReadyProvider && initialReadyProvider.status === "unresolved";
  const providerStatesQuery = useSystemProviderStates({
    enabled: shouldResolveReadyProvider,
    ...executionOptionsRouting,
    poll: false,
  });
  const queriedReadyProviderId = shouldResolveReadyProvider
    ? providerStatesQuery.data?.providers.find(
        (provider) =>
          provider.status === "ready" &&
          visibleProvider(provider.providerId) !== "",
      )?.providerId
    : undefined;
  const readyProviderId =
    initialReadyProvider.status === "resolved"
      ? (initialReadyProvider.providerId ?? undefined)
      : queriedReadyProviderId;
  useEffect(() => {
    if (!shouldResolveReadyProvider || providerStatesQuery.isPending) {
      return;
    }
    setInitialReadyProvider((current) =>
      current.status === "resolved"
        ? current
        : {
            status: "resolved",
            providerId: queriedReadyProviderId ?? null,
          },
    );
  }, [
    providerStatesQuery.isPending,
    queriedReadyProviderId,
    shouldResolveReadyProvider,
  ]);
  const rawSelectedProviderId =
    selectedProviderIdBeforeReadyFallback || readyProviderId || "";
  const executionOptionsProviderId = rawSelectedProviderId || undefined;
  // Cloud lists Antigravity's models; Hermes only on a self-hosted Core, since managed Cloud runs the Mac's synced Hermes.
  // War Room tweak #6: OpenCode joins the cloud-catalogue providers. Its
  // local registration is installed-only (`visibility: "installed"` in the
  // ACP plugin), so a Mac without the `opencode` CLI never lists it in the
  // system execution options — and the picker, which is built from that
  // list, had no OpenCode tab even though Paul's self-hosted Core runs it.
  const cloudCatalogProviderId =
    options?.cloud === true &&
    (rawSelectedProviderId === "acp-antigravity" ||
      rawSelectedProviderId === "acp-hermes-agent" ||
      rawSelectedProviderId === "acp-opencode" ||
      rawSelectedProviderId === "pi")
      ? rawSelectedProviderId
      : undefined;
  const cloudStatus = useCloudroomConnection(
    executionOptionsQueryEnabled &&
      (options?.cloud === true || cloudCatalogProviderId !== undefined),
  );
  const cloudProfile = cloudHarness(cloudStatus.data, cloudCatalogProviderId);
  const hermesSelfHosted =
    cloudCatalogProviderId === "acp-hermes-agent" &&
    cloudStatus.data?.selfHosted === true;
  const agySelected =
    !!cloudProfile &&
    (cloudCatalogProviderId === "acp-antigravity" || hermesSelfHosted);
  // War Room tweak #6: the Core's OpenCode harness, offered as a picker tab
  // whenever the connected Core is Paul's self-hosted one and lists models
  // for it — regardless of what this Mac has installed. Managed Cloud is
  // untouched: there `selfHosted` is false and the Mac-list behaviour stands.
  const openCodeCloudProfile =
    options?.cloud === true
      ? cloudHarness(cloudStatus.data, "acp-opencode")
      : undefined;
  const selfHostedOpenCodeOffered =
    cloudStatus.data?.selfHosted === true &&
    openCodeCloudProfile !== undefined &&
    (openCodeCloudProfile.models?.length ?? 0) > 0 &&
    !hiddenProviderIds.includes("acp-opencode");
  const openCodeSelected =
    cloudCatalogProviderId === "acp-opencode" &&
    cloudStatus.data?.selfHosted === true &&
    !!cloudProfile;
  // War Room tweak #26: Codex on the Core. It has no cloudCatalogProviderId
  // entry (that list routes the Mac-catalogue lookups), so the selected-
  // provider path below never sourced its models from the Core: the tab
  // fell through to this Mac's catalogue, whose refresh fails with "could
  // not find the Codex CLI on this machine" on a Mac with no local Codex —
  // the home composer's Codex tab showed "Not available" forever, however
  // long the Core had been connected. Like OpenCode, a self-hosted Core's
  // Codex models are the Core's own list.
  const codexCloudProfile =
    options?.cloud === true
      ? cloudHarness(cloudStatus.data, "codex")
      : undefined;
  const codexSelected =
    options?.cloud === true &&
    rawSelectedProviderId === "codex" &&
    cloudStatus.data?.selfHosted === true &&
    (codexCloudProfile?.models?.length ?? 0) > 0;
  // War Room tweak #22: the gate for the picker's Core-authoritative
  // behaviour (fixes 1, 2 and 4) — a Cloud thread against Paul's own
  // self-hosted Core. Managed Cloud and Local threads keep upstream
  // behaviour byte-for-byte.
  const selfHostedCloud =
    options?.cloud === true && cloudStatus.data?.selfHosted === true;
  const executionOptionsQuery = useSystemExecutionOptions({
    enabled: executionOptionsQueryEnabled,
    ...executionOptionsRouting,
    // Hermes keeps its id: the Mac lists an uninstalled Hermes only when asked for it by name.
    providerId:
      agySelected && cloudCatalogProviderId === "acp-antigravity"
        ? undefined
        : executionOptionsProviderId,
  });
  const hostsQuery = useHosts({ enabled: executionOptionsQueryEnabled });
  const baseProviders = executionOptionsQuery.data?.providers ?? EMPTY_PROVIDERS;
  // War Room tweak #6: the real OpenCode ProviderInfo, asked for by name —
  // the server answers a by-name execution-options request with the
  // registered provider even when it is installed-only and not installed
  // on this Mac. (The models in that response are the Mac's and are
  // ignored; the picker models come from the Core's catalogue below.)
  const openCodeInfoQuery = useSystemExecutionOptions({
    enabled:
      executionOptionsQueryEnabled &&
      selfHostedOpenCodeOffered &&
      !baseProviders.some((provider) => provider.id === "acp-opencode"),
    ...executionOptionsRouting,
    providerId: "acp-opencode",
  });
  const openCodeProviderInfo = openCodeInfoQuery.data?.providers.find(
    (provider) => provider.id === "acp-opencode",
  );
  // War Room tweak #22 (Fix 1): every ProviderInfo the Mac has ever
  // answered with is remembered in the persisted registry, so the tab
  // list can be built from the Core's harness list (below) instead of
  // from whichever Mac response happened to land last. The by-name
  // OpenCode answer seeds the registry like any other response.
  const registryInfos = useMemo(
    () =>
      openCodeProviderInfo &&
      !baseProviders.some((provider) => provider.id === openCodeProviderInfo.id)
        ? [...baseProviders, openCodeProviderInfo]
        : baseProviders,
    [baseProviders, openCodeProviderInfo],
  );
  const providerInfoRegistry = useProviderInfoRegistry(registryInfos);
  // On Paul's self-hosted Core, the Core decides which harnesses exist:
  // the tabs are its harness list, in a fixed order, each resolved to the
  // remembered ProviderInfo. A harness whose ProviderInfo has never been
  // seen is skipped until the Mac first answers with it (the by-name
  // OpenCode query above is one such answer). Until the registry knows
  // any of the Core's harnesses — a true first run — the Mac-derived
  // list below stands, exactly as before.
  const coreProviders = useMemo(() => {
    if (!selfHostedCloud) return undefined;
    const harnesses = cloudStatus.data?.harnesses;
    if (!harnesses || harnesses.length === 0) return undefined;
    const orderedCoreIds = harnesses
      .map((harness) => harness.id)
      .sort((a, b) => coreHarnessOrderIndex(a) - coreHarnessOrderIndex(b));
    const result: ProviderInfo[] = [];
    for (const coreId of orderedCoreIds) {
      const pickerId = cloudHarnessOption(coreId)?.id ?? coreId;
      const info = providerInfoRegistry.get(pickerId);
      if (info && !result.includes(info)) result.push(info);
    }
    return result.length > 0 ? result : undefined;
  }, [cloudStatus.data, providerInfoRegistry, selfHostedCloud]);
  const providers =
    coreProviders ??
    (selfHostedOpenCodeOffered &&
    openCodeProviderInfo &&
    !baseProviders.some((provider) => provider.id === "acp-opencode")
      ? [...baseProviders, openCodeProviderInfo]
      : baseProviders);
  // A self-hosted Core whose Hermes lists no models gets `default`: an older Core runs it; after a failed probe
  // (`models: null`) the server refuses the start as "Cloud model discovery is unavailable" (protocol.ts).
  const selfHostedModels = useMemo(
    () =>
      !cloudStatus.data?.selfHosted
        ? undefined
        : hermesSelfHosted && !cloudProfile?.models?.length
          ? [
              {
                model: "default",
                reasoning_levels: cloudProfile?.reasoning_levels ?? [],
              },
            ]
          : cloudProfile?.models,
    [cloudProfile, cloudStatus.data?.selfHosted, hermesSelfHosted],
  );
  const agyAuth = useAntigravityCloud(agySelected && !selfHostedModels);
  const agyCloudState =
    agySelected &&
    cloudCatalogProviderId === "acp-antigravity" &&
    !selfHostedModels
      ? antigravityCloudState(cloudStatus, agyAuth)
      : null;
  const agyModels = useMemo(() => {
    if (selfHostedModels) return cloudModelOptions(selfHostedModels, hermesSelfHosted ? "medium" : "high");
    const saved = antigravityCloudModels(agyAuth.data?.catalog ?? "");
    // Core asks the signed-in CLI for models released since this login's last refresh.
    return agyAuth.data?.connected ? cloudModelOptions(cloudProfile?.models ?? [], "high", saved) : saved;
  }, [agyAuth.data, cloudProfile, hermesSelfHosted, selfHostedModels]);
  // War Room tweak #6: a self-hosted Core's OpenCode models, converted the
  // same way as the Antigravity/Hermes cloud catalogues above.
  const openCodeModels = useMemo(
    () =>
      openCodeSelected
        ? cloudModelOptions(cloudProfile?.models ?? [], "medium")
        : undefined,
    [cloudProfile, openCodeSelected],
  );
  // War Room tweak #26: the Core's Codex models, converted the same way
  // as buildCloudPickerModels' generic branch in useCloudPickerCatalog
  // (cloudModelOptions at "medium"); keep the two in step.
  const codexModels = useMemo(
    () =>
      codexSelected
        ? cloudModelOptions(codexCloudProfile?.models ?? [], "medium")
        : undefined,
    [codexCloudProfile, codexSelected],
  );
  // Zendo 2026-12-17: Pi's cloud list is synthesized from the Core profile
  // plus Paul's curated selection, so once the profile is known (a held
  // status snapshot counts) the picker must not wait on the Mac's
  // execution-options catalog — a cold Pi bridge or a sleeping deb-gpu
  // behind another harness's probe held hosted models for ~a minute.
  const piCoreKnown =
    cloudCatalogProviderId === "pi" &&
    cloudStatus.data?.selfHosted === true &&
    !!cloudProfile?.provider &&
    !!cloudProfile.model;
  const isLoadingModels = agySelected
    ? agyAuth.isLoading || agyCloudState === "checking"
    : openCodeSelected || codexSelected
      ? cloudStatus.isPending && !cloudStatus.data
      : piCoreKnown
        ? false
        : (cloudCatalogProviderId === "pi" &&
            cloudStatus.isPending &&
            !cloudStatus.data) ||
          (executionOptionsQueryEnabled &&
            (executionOptionsQuery.isLoading ||
              (executionOptionsQuery.isPlaceholderData &&
                (executionOptionsQuery.data?.models.length ?? 0) === 0)));
  const agyCloudFailed = agyAuth.isError || agyCloudState === "unavailable";
  const modelLoadError = agySelected
    ? agyCloudFailed && cloudCatalogProviderId
      ? { providerId: cloudCatalogProviderId, code: "failed" as const }
      : null
    : openCodeSelected
      ? cloudStatus.isError
        ? { providerId: "acp-opencode", code: "failed" as const }
        : null
      : codexSelected
        ? cloudStatus.isError
          ? { providerId: "codex", code: "failed" as const }
          : null
        : executionOptionsQuery.data?.modelLoadError ?? NO_MODEL_LOAD_ERROR;
  const modelLoadFailed = agySelected
    ? agyCloudFailed
    : openCodeSelected
      ? cloudStatus.isError
      : codexSelected
        ? cloudStatus.isError
        : executionOptionsQuery.isError || modelLoadError !== null;
  // War Room tweak #22: for the Core-fed catalogues, "verified" must mean
  // the LIVE status query succeeded. Tweak #21's held snapshot keeps
  // `cloudStatus.data` non-undefined even when the live query has never
  // answered, which marked a stale catalogue verified.
  const modelCatalogIsVerified = agySelected ? ((cloudStatus.isSuccess && selfHostedModels !== undefined) || agyAuth.data !== undefined) :
    openCodeSelected ? (cloudStatus.isSuccess && !!cloudProfile) :
    codexSelected ? (cloudStatus.isSuccess && !!codexCloudProfile) :
    executionOptionsQuery.data !== undefined &&
    !executionOptionsQuery.isPlaceholderData &&
    !executionOptionsQuery.isError &&
    modelLoadError === null;
  const permissionModeIsVerified =
    executionOptionsQuery.data !== undefined &&
    !executionOptionsQuery.isPlaceholderData &&
    !executionOptionsQuery.isError;
  const hasMultipleProviders = providers.length >= 2;

  const effectiveProviderId = useMemo(() => {
    if (
      rawSelectedProviderId &&
      providers.some((provider) => provider.id === rawSelectedProviderId)
    ) {
      return rawSelectedProviderId;
    }
    // War Room tweak #22 (Fix 2): on Paul's self-hosted Core, pin the
    // stored provider while the Mac's list can't vouch for it — the Core
    // offering it is enough, and while the Mac list hasn't loaded at all
    // the stored provider stands instead of "". Falling back to the
    // first listed provider here silently re-keyed every stored model
    // selection to that provider whenever the Mac list was late, partial,
    // or missing OpenCode (the crossed-pair writer P-c).
    if (rawSelectedProviderId && selfHostedCloud) {
      if (
        cloudHarness(cloudStatus.data, rawSelectedProviderId) !== undefined ||
        executionOptionsQuery.data === undefined
      ) {
        return rawSelectedProviderId;
      }
    }
    // A stored pick for a provider this build doesn't have lands here
    // once the real list loads, and falls back to the first real one.
    return providers[0]?.id ?? "";
  }, [
    cloudStatus.data,
    executionOptionsQuery.data,
    providers,
    rawSelectedProviderId,
    selfHostedCloud,
  ]);

  // A self-hosted Core runs its configured Pi provider and model, so it comes first. The PC's Pi models stay listed:
  // copying logins (ADR 0130) can make them work there too. Without the PC's levels for it, the Core's Pi levels are
  // offered, and an untouched effort starts on the model's own default: no one level works for every Pi model.
  const piCoreModel =
    cloudCatalogProviderId === "pi" &&
    effectiveProviderId === "pi" &&
    cloudStatus.data?.selfHosted === true &&
    cloudProfile?.provider &&
    cloudProfile.model
      ? `${cloudProfile.provider}/${cloudProfile.model}`
      : undefined;
  const pcModels = executionOptionsQuery.data?.models;
  const piCoreLevels =
    cloudProfile?.reasoning_levels.filter(
      (level) => reasoningLevelSchema.safeParse(level).success,
    ).join(",") || "none";
  const piCoreOnly =
    !!piCoreModel && !pcModels?.some((model) => model.model === piCoreModel);
  // War Room tweak #1: Paul's curated OpenRouter models (Settings →
  // OpenRouter models) join the Core's own Pi model in the picker. The Core
  // accepts any of them as the per-session model; Pi resolves the
  // `openrouter/…` id against its OpenRouter login on the Core.
  // War Room tweak #5: once a selection exists it is AUTHORITATIVE — the
  // picker offers exactly the ticked models, in tick order, and the Core's
  // own model appears only when it is ticked too (unticking it in Settings
  // now really removes it). With no selection stored, the Core's list
  // stands as before. `openrouter/…` entries also get friendly display
  // names (cached catalogue name, else the id's last segment) so picker
  // rows and the composer chip don't show the raw id string.
  const openRouterModelSelection = useOpenRouterModelSelectionValue();
  const openRouterCatalogNames = useOpenRouterCatalogNamesValue();
  const hostModels = useMemo(() => {
    if (!piCoreModel) return pcModels;
    // The Mac catalog only enriches levels/labels when present; the Core
    // model and curated selection stand on their own (see piCoreKnown).
    const pcList = pcModels ?? [];
    const own =
      pcList.find((model) => model.model === piCoreModel) ??
      antigravityCloudModels(
        `${piCoreModel}\t${piCoreModel}\t${piCoreLevels}\tnone`,
        "medium",
      )[0];
    const rest = pcList
      .filter((model) => model.model !== piCoreModel)
      .map((model) => ({ ...model, isDefault: false }));
    const base = own ? [{ ...own, isDefault: true }, ...rest] : pcList;
    let models = base;
    if (openRouterModelSelection.length > 0) {
      const byModel = new Map(base.map((model) => [model.model, model]));
      const curated = openRouterModelSelection.flatMap((bareModelId) => {
        const modelId = openRouterPiModelId(bareModelId);
        const existing = byModel.get(modelId);
        if (existing) {
          return [{ ...existing, isDefault: modelId === piCoreModel }];
        }
        const synthesized = antigravityCloudModels(
          `${modelId}\t${modelId}\t${piCoreLevels}\tnone`,
          "medium",
        )[0];
        return synthesized
          ? [{ ...synthesized, isDefault: modelId === piCoreModel }]
          : [];
      });
      // The Core's model is the default only when it is ticked; otherwise
      // the first ticked model takes that role for a fresh pick.
      const hasDefault = curated.some((model) => model.isDefault);
      models = hasDefault
        ? curated
        : curated.map((model, index) => ({
            ...model,
            isDefault: index === 0,
          }));
    }
    return models.map((model) =>
      model.model.startsWith("openrouter/")
        ? {
            ...model,
            displayName: openRouterModelDisplayName(
              model.model,
              openRouterCatalogNames,
            ),
          }
        : model,
    );
  }, [
    pcModels,
    piCoreLevels,
    piCoreModel,
    openRouterModelSelection,
    openRouterCatalogNames,
  ]);
  // War Room tweak #14: a self-hosted Core's Claude Code models join the
  // picker the way Antigravity's and OpenCode's already do (tweak #6).
  // Upstream feeds Claude's picker from the Mac host's catalog alone — on
  // Paul's Mac that is the provider plugin's static 7-model fallback, so
  // the Core's own list (18 models, read via the connection status) never
  // reached the picker: claude-sonnet-5-5, both Haikus, Sonnet 4.6 and
  // Opus 4.6 were unpickable in Cloud threads even though the Core runs
  // them. The merge starts from the Mac catalog (its labels, [1m]
  // variants and default survive) and appends every named model the Core
  // reports, with the Core's per-model reasoning levels. The Core's bare
  // aliases (default/sonnet/opus/haiku/fable) stay out of the list —
  // upstream treats them as selected-only duplicates, and every named
  // equivalent is present. Managed Cloud is untouched: the merge runs
  // only against Paul's self-hosted Core.
  const claudeCloudProfile =
    options?.cloud === true
      ? cloudHarness(cloudStatus.data, "claude-code")
      : undefined;
  const claudeSelected =
    options?.cloud === true &&
    rawSelectedProviderId === "claude-code" &&
    cloudStatus.data?.selfHosted === true &&
    (claudeCloudProfile?.models?.length ?? 0) > 0;
  const claudeModels = useMemo(
    () =>
      claudeSelected
        ? cloudModelOptions(
            (claudeCloudProfile?.models ?? []).filter((row) =>
              row.model.startsWith("claude-"),
            ),
            "high",
            hostModels ?? [],
          ).map((model) =>
            hostModels?.some((host) => host.model === model.model)
              ? model
              : {
                  ...model,
                  displayName:
                    claudeCloudModelLabel(model.model) ?? model.model,
                },
          )
        : undefined,
    [claudeCloudProfile, claudeSelected, hostModels],
  );
  // A pick of the Core-only model and its effort live here, not in the Pi preferences Local threads share.
  const [corePicked, setCorePicked] = useState(false);
  const [coreReasoning, setCoreReasoning] = useState<ReasoningLevel>();
  const { setValue: setStoredSelectedModel, value: storedSelectedModel } =
    usePromptBoxModelPreference(effectiveProviderId);
  const { setValue: setStoredReasoningLevel, value: storedReasoningLevel } =
    usePromptBoxReasoningLevelPreference(effectiveProviderId);
  const { setValue: setStoredServiceTier, value: storedServiceTier } =
    usePromptBoxServiceTierPreference(effectiveProviderId);
  const effectiveProviderMatchesInitialProvider =
    effectiveProviderId.length > 0 &&
    effectiveProviderId === renderedThreadSelections.selectedProviderId;
  const rawSelectedModel = usesStoredCreateSelections
    ? (corePicked && piCoreOnly && piCoreModel) ||
      storedSelectedModel ||
      (effectiveProviderMatchesInitialProvider
        ? renderedThreadSelections.selectedModel
        : "")
    : renderedThreadSelections.selectedModel;
  // War Room tweak #22 (Fix 4): reconcile the provider/model pair against
  // the Core's LIVE catalogue before it can reach the app server, whose
  // validateReasoning 400 was the first check that ever ran. Only on
  // Paul's self-hosted Core, only when the live status query succeeded
  // (never the Tweak #21 snapshot alone, never on error — the server
  // stays the last line of defence), and only for the harnesses whose
  // picker list IS the Core's list. Pi is exempt (its list is Paul's
  // curated OpenRouter set, not the Core profile's), as are the
  // "default"/"acp-default" sentinels. For Claude the check runs against
  // the merged picker list, so the Mac catalog's [1m] variants the Core
  // accepts stay valid.
  const pairCatalog = useMemo((): {
    ids: ReadonlySet<string>;
    defaultModel: string;
  } | undefined => {
    if (!selfHostedCloud || !cloudStatus.isSuccess) return undefined;
    // Tweak #26: Codex joins OpenCode here — since this tweak its picker
    // list IS the Core's list too, so a crossed pair heals the same way.
    if (
      effectiveProviderId === "acp-opencode" ||
      effectiveProviderId === "codex"
    ) {
      const rows = cloudHarness(cloudStatus.data, effectiveProviderId)?.models;
      if (!rows || rows.length === 0) return undefined;
      return {
        ids: new Set(rows.map((row) => row.model)),
        defaultModel: rows[0].model,
      };
    }
    // Claude's merged list is only complete once the Mac's catalogue has
    // landed too — reconciling against the Core half alone would
    // substitute valid Mac-catalog models (the [1m] variants) on a cold
    // mount. The other branches are purely Core-derived.
    const models =
      effectiveProviderId === "claude-code"
        ? executionOptionsQuery.data !== undefined &&
          !executionOptionsQuery.isPlaceholderData
          ? claudeModels
          : undefined
        : (effectiveProviderId === "acp-antigravity" ||
              effectiveProviderId === "acp-hermes-agent") &&
            selfHostedModels !== undefined
          ? agyModels
          : undefined;
    if (!models || models.length === 0) return undefined;
    return {
      ids: new Set(models.map((model) => model.model)),
      defaultModel: (models.find((model) => model.isDefault) ?? models[0])
        .model,
    };
  }, [
    agyModels,
    claudeModels,
    cloudStatus.data,
    cloudStatus.isSuccess,
    effectiveProviderId,
    executionOptionsQuery.data,
    executionOptionsQuery.isPlaceholderData,
    selfHostedCloud,
    selfHostedModels,
  ]);
  // The structural half of Fix 4, catalogue or no catalogue: an OpenCode
  // model id always contains "/", so a bare id under OpenCode is another
  // harness's selection caught mid-switch — treat it as unset (Tweak #21
  // observed this for the banner; here it heals the value itself).
  const catalogSelectedModel =
    selfHostedCloud &&
    effectiveProviderId === "acp-opencode" &&
    rawSelectedModel &&
    !rawSelectedModel.includes("/")
      ? ""
      : pairCatalog &&
          rawSelectedModel &&
          rawSelectedModel !== "default" &&
          rawSelectedModel !== "acp-default" &&
          !pairCatalog.ids.has(rawSelectedModel)
        ? pairCatalog.defaultModel
        : rawSelectedModel;
  const pairWasCrossed =
    catalogSelectedModel !== rawSelectedModel && rawSelectedModel !== "";
  // Drop the stale stored entry once per crossed pair, so the bad value
  // doesn't survive to the next launch. New-thread scope only: the other
  // scopes keep their selections in thread state, not in this store.
  const clearedCrossedPairRef = useRef<string | null>(null);
  useEffect(() => {
    if (!usesStoredCreateSelections || !pairWasCrossed) return;
    const key = `${effectiveProviderId}:${rawSelectedModel}`;
    if (clearedCrossedPairRef.current === key) return;
    clearedCrossedPairRef.current = key;
    setStoredSelectedModel("");
  }, [
    effectiveProviderId,
    pairWasCrossed,
    rawSelectedModel,
    setStoredSelectedModel,
    usesStoredCreateSelections,
  ]);
  const rawServiceTier = usesStoredCreateSelections
    ? storedServiceTier ||
      (effectiveProviderMatchesInitialProvider
        ? renderedThreadSelections.serviceTier
        : undefined)
    : renderedThreadSelections.serviceTier;
  const preferredReasoningLevel: ReasoningLevel | undefined =
    usesStoredCreateSelections
      ? piCoreOnly && (!rawSelectedModel || rawSelectedModel === piCoreModel)
        ? coreReasoning
        : storedReasoningLevel ||
        (effectiveProviderMatchesInitialProvider
          ? initialReasoningLevel
          : undefined)
      : localProvidersUsingDefaults.has(effectiveProviderId)
        ? undefined
        : renderedThreadSelections.reasoningLevel;

  const selectedProviderInfo = useMemo(
    () => providers.find((p) => p.id === effectiveProviderId),
    [effectiveProviderId, providers],
  );

  const cloudTarget = options?.cloud === true;
  const agyCloudSignedOut = agyCloudState === "signed_out";
  const providerOptions = useMemo(
    (): ProviderPickerOption[] =>
      providers.map((p) => {
        // Cloud Antigravity signs in via Cloud Google/API-key flow, never the local CLI (`agy acp --login`).
        const cloudAgy = cloudTarget && p.id === "acp-antigravity";
        return {
          value: p.id,
          label: p.displayName,
          icon: getProviderIconInfo("agent", p.id, p)?.icon,
          iconProvider: p,
          ...(p.strings?.brandPrefix === undefined
            ? {}
            : { brandPrefix: p.strings.brandPrefix }),
          ...(p.strings?.planModeCopy === undefined
            ? {}
            : { planModeCopy: p.strings.planModeCopy }),
          ...(p.strings?.installUrl === undefined
            ? {}
            : { installUrl: p.strings.installUrl }),
          ...(cloudAgy || p.strings?.signInCommand === undefined
            ? {}
            : { signInCommand: p.strings.signInCommand }),
          ...(cloudAgy || p.strings?.signInHint === undefined
            ? {}
            : { signInHint: p.strings.signInHint }),
          ...(cloudAgy && agyCloudSignedOut ? { cloudSignIn: true } : {}),
        };
      }),
    [agyCloudSignedOut, cloudTarget, providers],
  );

  // War Room tweak #27: on Paul's self-hosted Core the picker's tab
  // list is the Core's harness list itself. Every harness the Core
  // names gets a tab with a stable identity — the picker's id, the
  // Core catalogue's display name, the id's icon — whether or not the
  // Mac has ever answered with that harness's ProviderInfo. Tweak
  // #22's registry path dropped a harness from the strip until its
  // ProviderInfo landed, so tabs appeared, vanished and remounted as
  // the Mac's probes settled: the churn behind tabs losing their
  // icons/labels mid-switch. Options the Mac-derived list already
  // built (brand prefix, sign-in affordances) are reused as-is; only
  // a missing harness is synthesized, and only for the tab list —
  // selection and readiness logic still runs on `providers` above.
  const coreTabOptions = useMemo((): ProviderPickerOption[] | undefined => {
    if (!selfHostedCloud) return undefined;
    const harnesses = cloudStatus.data?.harnesses;
    if (!harnesses || harnesses.length === 0) return undefined;
    const byId = new Map(
      providerOptions.map((option) => [option.value, option]),
    );
    const orderedCoreIds = harnesses
      .map((harness) => harness.id)
      .sort((a, b) => coreHarnessOrderIndex(a) - coreHarnessOrderIndex(b));
    const seen = new Set<string>();
    const result: ProviderPickerOption[] = [];
    for (const coreId of orderedCoreIds) {
      const pickerId = cloudHarnessOption(coreId)?.id ?? coreId;
      if (seen.has(pickerId)) continue;
      // Build 60: synthesized tabs used to bypass Settings entirely —
      // the server filters its own list by hiddenProviderIds, but a tab
      // built here from the Core's harness list never met that filter,
      // so Hermes, Cursor and anything Paul hid kept coming back. The
      // one exception is the harness an existing thread is already
      // running on: hiding its own tab would break its picker.
      if (
        isCloudProviderHidden(pickerId, settingsHiddenProviderIds) &&
        !(scope !== "new-thread" && pickerId === effectiveProviderId)
      ) {
        continue;
      }
      seen.add(pickerId);
      const existing = byId.get(pickerId);
      if (existing) {
        result.push(existing);
        continue;
      }
      result.push({
        value: pickerId,
        label: cloudHarnessOption(coreId)?.label ?? pickerId,
        icon: getProviderIconInfo("agent", pickerId, null).icon,
      });
    }
    return result.length > 0 ? result : undefined;
  }, [
    cloudStatus.data,
    effectiveProviderId,
    providerOptions,
    scope,
    selfHostedCloud,
    settingsHiddenProviderIds,
  ]);

  // The same rule for the fallback list. An existing cloud thread whose
  // Core status hasn't landed (or isn't self-hosted) gets its tabs from
  // the Mac-derived providers, and those tabs offered Hermes and Cursor
  // too — clicking one then probed this Mac for a CLI that lives on the
  // server.
  const visibleProviderOptions = useMemo(() => {
    const tabs = coreTabOptions ?? providerOptions;
    if (options?.cloud !== true) return tabs;
    return tabs.filter(
      (option) =>
        !isCloudProviderHidden(option.value, settingsHiddenProviderIds) ||
        (scope !== "new-thread" && option.value === effectiveProviderId),
    );
  }, [
    coreTabOptions,
    effectiveProviderId,
    options?.cloud,
    providerOptions,
    scope,
    settingsHiddenProviderIds,
  ]);

  const activeProviderCapabilities = selectedProviderInfo?.capabilities;
  const selectedProviderComposerActions =
    selectedProviderInfo?.composerActions ?? EMPTY_COMPOSER_ACTIONS;

  const supportsServiceTier =
    activeProviderCapabilities?.supportsServiceTier ?? false;
  const permissionModes: readonly PermissionMode[] =
    activeProviderCapabilities?.permissionModes ??
    DEFAULT_SUPPORTED_PERMISSION_MODES;
  const supportsPermissionModeSelection = permissionModes.length > 1;
  const routedHostCeiling = useMemo(() => {
    const hosts = hostsQuery.data;
    if (!hosts) return null;
    const routedHostId =
      executionOptionsRouting.hostId ??
      selectPrimaryHost(hosts, systemConfig.data?.primaryHostId ?? null)?.id ??
      null;
    if (routedHostId === null) return null;
    return (
      hosts.find((host) => host.id === routedHostId)?.maxPermissionMode ?? null
    );
  }, [
    executionOptionsRouting.hostId,
    hostsQuery.data,
    systemConfig.data?.primaryHostId,
  ]);
  const routedCeiling = executionOptionsQuery.isPlaceholderData
    ? undefined
    : executionOptionsQuery.data?.permissionCeiling;
  const permissionCeiling: PermissionMode =
    routedCeiling ?? routedHostCeiling ?? "full";
  const allowedPermissionModes = useMemo(
    () =>
      permissionModes.filter(
        (mode) =>
          permissionModeRank(mode) <= permissionModeRank(permissionCeiling),
      ),
    [permissionCeiling, permissionModes],
  );
  const permissionModeOptions = useMemo(
    () =>
      PERMISSION_MODE_OPTIONS.filter((option) =>
        permissionModes.includes(option.value),
      ).map((option) =>
        permissionModeRank(option.value) > permissionModeRank(permissionCeiling)
          ? {
              ...option,
              disabled: true,
              disabledReason: PERMISSION_CEILING_REASON,
            }
          : option,
      ),
    [permissionCeiling, permissionModes],
  );

  const serviceTierSupportByProvider = useMemo(() => {
    const supportByProvider: Record<string, boolean> = {};
    for (const provider of providers) {
      supportByProvider[provider.id] =
        provider.capabilities.supportsServiceTier;
    }
    return supportByProvider;
  }, [providers]);
  const serviceTierFastLabel = fastServiceTierLabel(selectedProviderInfo);

  const resolvedCatalogSelection = useMemo(
    () =>
      resolveModelCatalogSelection({
        models: agySelected
          ? agyModels
          : openCodeSelected
            ? (openCodeModels ?? [])
            : codexSelected
              ? (codexModels ?? [])
              : claudeSelected
                ? (claudeModels ?? [])
                : (hostModels ?? []),
        selectedOnlyModels:
          agySelected ? [] : executionOptionsQuery.data?.selectedOnlyModels ?? [],
        selectedModel: agySelected && agyModels.length === 0 ? "" : catalogSelectedModel,
        preferredReasoningLevel,
        provider: selectedProviderInfo,
        catalogIsVerified: modelCatalogIsVerified,
        formatModelLabel,
      }),
    [
      agySelected, agyModels,
      openCodeSelected, openCodeModels,
      codexSelected, codexModels,
      claudeSelected, claudeModels,
      hostModels,
      executionOptionsQuery.data?.selectedOnlyModels,
      modelCatalogIsVerified,
      preferredReasoningLevel,
      catalogSelectedModel,
      selectedProviderInfo,
    ],
  );
  const {
    selectedModel,
    activeModel,
    reasoningLevel,
    reasoningOptions,
    isUnavailableModelRecovery,
  } = resolvedCatalogSelection;
  // War Room tweak #5: on the self-hosted Pi picker, an `openrouter/…`
  // option's hover title carries its full model id — its label is the
  // friendly name now, and Paul still needs to tell exact variants apart.
  const withOpenRouterTitles = useCallback(
    (options: readonly ModelPickerOption[]): ModelPickerOption[] =>
      piCoreModel
        ? options.map((option) =>
            option.value.startsWith("openrouter/")
              ? { ...option, title: option.value }
              : option,
          )
        : [...options],
    [piCoreModel],
  );
  const modelOptions = useMemo(
    () => withOpenRouterTitles(resolvedCatalogSelection.modelOptions),
    [resolvedCatalogSelection.modelOptions, withOpenRouterTitles],
  );
  const moreModelOptions = useMemo(
    () => withOpenRouterTitles(resolvedCatalogSelection.moreModelOptions),
    [resolvedCatalogSelection.moreModelOptions, withOpenRouterTitles],
  );
  // The Core-only Pi model is never saved as the Pi model or effort Local threads remember.
  const coreOnlySelected = piCoreOnly && selectedModel === piCoreModel;
  // Pi picks its own effort when none is sent: `none` (Pi's `off`) fails on reasoning-only models.
  const reasoningLevelIsModelDefault =
    usesStoredCreateSelections && coreOnlySelected && coreReasoning === undefined;
  const supportsUltraFast =
    supportsServiceTier &&
    activeModel?.serviceTiers?.includes("ultrafast") === true;
  // Ultra Fast is per model: a model without it runs at standard speed.
  const serviceTier = useMemo(() => {
    if (!supportsServiceTier) return undefined;
    return rawServiceTier === "ultrafast" && !supportsUltraFast
      ? "default"
      : rawServiceTier;
  }, [rawServiceTier, supportsServiceTier, supportsUltraFast]);

  const permissionMode = resolvePermissionModeSelection({
    rawPermissionMode,
    permissionModes:
      allowedPermissionModes.length > 0
        ? allowedPermissionModes
        : permissionModes,
  });
  const environmentSelectionValue = rawEnvironmentSelectionValue;
  const touchedFieldsPendingReset =
    usesLocalThreadSelections && threadResetKey !== resetKey;
  const effectiveInitialProviderSource: ExecutionInputFieldSource | undefined =
    canResolveReadyProvider &&
    readyProviderId !== undefined &&
    effectiveProviderId === readyProviderId
      ? "client-preference"
      : undefined;
  const executionInputSources = useMemo(
    () =>
      buildExecutionInputSources({
        effectiveValues: {
          selectedProviderId: effectiveProviderId,
          selectedModel,
          serviceTier,
          reasoningLevel,
          permissionMode,
        },
        forceExplicitModel: isUnavailableModelRecovery,
        initialProviderSource: effectiveInitialProviderSource,
        scope,
        storedValues: {
          selectedProviderId: storedProviderId,
          selectedModel: storedSelectedModel,
          serviceTier: storedServiceTier,
          reasoningLevel: storedReasoningLevel,
          permissionMode: storedPermissionMode,
        },
        touchedFields: touchedFieldsPendingReset
          ? new Set<ThreadPromptField>()
          : touchedThreadFields,
      }),
    [
      effectiveProviderId,
      effectiveInitialProviderSource,
      isUnavailableModelRecovery,
      permissionMode,
      reasoningLevel,
      scope,
      selectedModel,
      serviceTier,
      storedPermissionMode,
      storedProviderId,
      storedReasoningLevel,
      storedSelectedModel,
      storedServiceTier,
      touchedFieldsPendingReset,
      touchedThreadFields,
    ],
  );

  const permissionModePicked = useMemo(
    () =>
      !touchedFieldsPendingReset &&
      touchedThreadFields.has("permissionMode"),
    [touchedFieldsPendingReset, touchedThreadFields],
  );

  useLayoutEffect(() => {
    if (!usesLocalThreadSelections) return;
    if (threadResetKeyRef.current !== resetKey) {
      threadResetKeyRef.current = resetKey;
      setThreadResetKey(resetKey);
      prevNextThreadSelectionsRef.current = nextThreadSelections;
      touchedThreadFieldsRef.current = new Set();
      setTouchedThreadFields((current) =>
        current.size === 0 ? current : new Set(),
      );
      localProviderSelectionsRef.current = new Map();
      setLocalProvidersUsingDefaults(new Set());
      setThreadSelections(nextThreadSelections);
      return;
    }
    const prev = prevNextThreadSelectionsRef.current;
    prevNextThreadSelectionsRef.current = nextThreadSelections;
    let touchedChanged = false;
    // A confirmed server-side change (e.g. Director modal, CLI, or another device) overrides prior composer picks.
    if (prev !== null) {
      if (
        prev.selectedProviderId &&
        nextThreadSelections.selectedProviderId &&
        prev.selectedProviderId !== nextThreadSelections.selectedProviderId
      ) {
        touchedChanged =
          touchedThreadFieldsRef.current.delete("selectedProviderId") ||
          touchedChanged;
        touchedChanged =
          touchedThreadFieldsRef.current.delete("selectedModel") ||
          touchedChanged;
        touchedChanged =
          touchedThreadFieldsRef.current.delete("reasoningLevel") ||
          touchedChanged;
        localProviderSelectionsRef.current.delete(
          nextThreadSelections.selectedProviderId,
        );
        setLocalProvidersUsingDefaults((current) => {
          if (!current.has(nextThreadSelections.selectedProviderId)) {
            return current;
          }
          const next = new Set(current);
          next.delete(nextThreadSelections.selectedProviderId);
          return next;
        });
      }
      if (
        prev.selectedModel &&
        nextThreadSelections.selectedModel &&
        prev.selectedModel !== nextThreadSelections.selectedModel
      ) {
        touchedChanged =
          touchedThreadFieldsRef.current.delete("selectedModel") ||
          touchedChanged;
      }
      if (
        prev.reasoningLevel &&
        nextThreadSelections.reasoningLevel &&
        prev.reasoningLevel !== nextThreadSelections.reasoningLevel
      ) {
        touchedChanged =
          touchedThreadFieldsRef.current.delete("reasoningLevel") ||
          touchedChanged;
      }
    }
    if (touchedChanged) {
      setTouchedThreadFields(new Set(touchedThreadFieldsRef.current));
    }
    setThreadSelections((currentSelections) =>
      syncUntouchedThreadPromptSelections({
        currentSelections,
        nextSelections: nextThreadSelections,
        touchedFields: touchedThreadFieldsRef.current,
      }),
    );
  }, [nextThreadSelections, resetKey, usesLocalThreadSelections]);

  const setSelectedProviderId = useCallback(
    (value: string) => {
      if (usesStoredCreateSelections) {
        markTouchedFields("selectedProviderId");
        if (effectiveProviderId.length > 0 && !coreOnlySelected) {
          setStoredSelectedModel(selectedModel);
          if (preferredReasoningLevel !== undefined)
            setStoredReasoningLevel(reasoningLevel);
        }
        setStoredProviderId(value);
        return;
      }
      if (value !== effectiveProviderId) {
        markTouchedFields(
          "selectedProviderId",
          "selectedModel",
          "reasoningLevel",
          "serviceTier",
        );
      } else {
        markTouchedFields(
          "selectedProviderId",
          "selectedModel",
          "reasoningLevel",
        );
      }
      if (effectiveProviderId.length > 0) {
        localProviderSelectionsRef.current.set(effectiveProviderId, {
          model: selectedModel,
          reasoningLevel,
          serviceTier: rawServiceTier,
        });
      }
      const rememberedSelection = localProviderSelectionsRef.current.get(value);
      setLocalProvidersUsingDefaults((current) => {
        const next = new Set(current);
        if (rememberedSelection) {
          next.delete(value);
        } else {
          next.add(value);
        }
        return next;
      });
      setThreadSelections((currentSelections) => ({
        ...currentSelections,
        selectedProviderId: value,
        selectedModel: rememberedSelection?.model ?? "",
        serviceTier:
          value === effectiveProviderId
            ? rawServiceTier
            : rememberedSelection?.serviceTier ?? "default",
        reasoningLevel:
          rememberedSelection?.reasoningLevel ??
          currentSelections.reasoningLevel,
      }));
    },
    [
      preferredReasoningLevel,
      effectiveProviderId,
      coreOnlySelected,
      reasoningLevel,
      selectedModel,
      setStoredReasoningLevel,
      setStoredSelectedModel,
      setStoredProviderId,
      markTouchedFields,
      rawServiceTier,
      usesStoredCreateSelections,
    ],
  );

  const setProviderModelReasoning = useCallback(
    ({
      providerId,
      model,
      reasoningLevel: nextReasoningLevel,
      serviceTier: nextServiceTier,
    }: ProviderModelReasoningSelection) => {
      const fields: ThreadPromptField[] = [
        "selectedProviderId",
        "selectedModel",
      ];
      if (
        nextReasoningLevel !== undefined ||
        providerId !== effectiveProviderId
      ) {
        fields.push("reasoningLevel");
      }
      if (
        nextServiceTier !== undefined ||
        (!usesStoredCreateSelections && effectiveProviderId !== providerId)
      ) {
        fields.push("serviceTier");
      }
      markTouchedFields(...fields);
      if (usesStoredCreateSelections) {
        if (
          effectiveProviderId.length > 0 &&
          effectiveProviderId !== providerId &&
          !coreOnlySelected
        ) {
          setStoredSelectedModel(selectedModel);
          if (preferredReasoningLevel !== undefined)
            setStoredReasoningLevel(reasoningLevel);
        }
        const toCore =
          providerId === effectiveProviderId && piCoreOnly && model === piCoreModel;
        setCorePicked(toCore);
        setCoreReasoning(toCore ? nextReasoningLevel : undefined);
        if (!toCore)
          setStoredProviderModelReasoning({
            providerId,
            model,
            reasoningLevel: nextReasoningLevel,
            serviceTier: nextServiceTier,
          });
        setStoredProviderId(providerId);
        return;
      }
      if (
        effectiveProviderId.length > 0 &&
        effectiveProviderId !== providerId
      ) {
        localProviderSelectionsRef.current.set(effectiveProviderId, {
          model: selectedModel,
          reasoningLevel,
          serviceTier: rawServiceTier,
        });
      }
      const rememberedSelection =
        localProviderSelectionsRef.current.get(providerId);
      const nextTier =
        nextServiceTier ??
        (providerId === effectiveProviderId
          ? rawServiceTier
          : rememberedSelection?.serviceTier ?? "default");
      const resolvedReasoningLevel =
        nextReasoningLevel ??
        (providerId === effectiveProviderId
          ? preferredReasoningLevel === undefined
            ? undefined
            : reasoningLevel
          : rememberedSelection?.reasoningLevel ?? reasoningLevel);
      localProviderSelectionsRef.current.set(providerId, {
        model,
        reasoningLevel: resolvedReasoningLevel,
        serviceTier: nextTier,
      });
      setLocalProvidersUsingDefaults((current) => {
        if (resolvedReasoningLevel === undefined) return current;
        if (!current.has(providerId)) return current;
        const next = new Set(current);
        next.delete(providerId);
        return next;
      });
      setThreadSelections((currentSelections) => ({
        ...currentSelections,
        selectedProviderId: providerId,
        selectedModel: model,
        reasoningLevel: resolvedReasoningLevel,
        serviceTier: nextTier,
      }));
    },
    [
      preferredReasoningLevel,
      effectiveProviderId,
      coreOnlySelected,
      piCoreModel,
      piCoreOnly,
      reasoningLevel,
      selectedModel,
      setStoredProviderId,
      setStoredProviderModelReasoning,
      setStoredReasoningLevel,
      setStoredSelectedModel,
      markTouchedFields,
      rawServiceTier,
      usesStoredCreateSelections,
    ],
  );

  const setSelectedModel = useCallback(
    (value: string) => {
      markTouchedFields("selectedModel");
      const nextModel =
        (agySelected
          ? agyModels
          : openCodeSelected
            ? openCodeModels
            : claudeSelected
              ? claudeModels
              : hostModels
        )?.find((model) => model.model === value) ??
        executionOptionsQuery.data?.selectedOnlyModels.find(
          (model) => model.model === value,
        );
      // Nothing picked yet: keep it unset so the new model's default applies (#656).
      const nextReasoningLevel =
        preferredReasoningLevel === undefined
          ? undefined
          : resolveModelReasoningLevel(nextModel, reasoningLevel);
      if (usesStoredCreateSelections) {
        setCorePicked(piCoreOnly && value === piCoreModel);
        setCoreReasoning(undefined);
        if (piCoreOnly && value === piCoreModel) return;
        setStoredProviderModelReasoning({
          providerId: effectiveProviderId,
          model: value,
          reasoningLevel: nextReasoningLevel,
        });
        return;
      }
      setLocalProvidersUsingDefaults((current) => {
        if (nextReasoningLevel === undefined) return current;
        if (!current.has(effectiveProviderId)) return current;
        const next = new Set(current);
        next.delete(effectiveProviderId);
        return next;
      });
      localProviderSelectionsRef.current.set(effectiveProviderId, {
        model: value,
        reasoningLevel: nextReasoningLevel,
        serviceTier: rawServiceTier,
      });
      setThreadSelections((currentSelections) => ({
        ...currentSelections,
        selectedModel: value,
        reasoningLevel: nextReasoningLevel,
      }));
    },
    [
      effectiveProviderId,
      agySelected, agyModels,
      openCodeSelected, openCodeModels,
      claudeSelected, claudeModels,
      hostModels,
      executionOptionsQuery.data?.selectedOnlyModels,
      piCoreModel,
      piCoreOnly,
      preferredReasoningLevel,
      reasoningLevel,
      markTouchedFields,
      rawServiceTier,
      setStoredProviderModelReasoning,
      usesStoredCreateSelections,
    ],
  );
  const setServiceTier = useCallback(
    (value: ServiceTier | undefined) => {
      markTouchedFields("serviceTier");
      if (usesStoredCreateSelections) {
        setStoredServiceTier(value ?? "");
        return;
      }
      setThreadSelections((currentSelections) =>
        updateThreadPromptSelections({
          currentSelections,
          field: "serviceTier",
          value,
        }),
      );
    },
    [markTouchedFields, setStoredServiceTier, usesStoredCreateSelections],
  );
  const setReasoningLevel = useCallback(
    (value: ReasoningLevel) => {
      markTouchedFields("reasoningLevel");
      if (usesStoredCreateSelections) {
        if (coreOnlySelected) setCoreReasoning(value);
        else setStoredReasoningLevel(value);
        return;
      }
      setLocalProvidersUsingDefaults((current) => {
        if (!current.has(effectiveProviderId)) return current;
        const next = new Set(current);
        next.delete(effectiveProviderId);
        return next;
      });
      localProviderSelectionsRef.current.set(effectiveProviderId, {
        model: selectedModel,
        reasoningLevel: value,
        serviceTier: rawServiceTier,
      });
      setThreadSelections((currentSelections) =>
        updateThreadPromptSelections({
          currentSelections,
          field: "reasoningLevel",
          value,
        }),
      );
    },
    [
      coreOnlySelected,
      effectiveProviderId,
      markTouchedFields,
      selectedModel,
      setStoredReasoningLevel,
      rawServiceTier,
      usesStoredCreateSelections,
    ],
  );
  const setPermissionMode = useCallback(
    (value: PermissionMode) => {
      markTouchedFields("permissionMode");
      if (usesStoredCreateSelections) {
        setStoredPermissionMode(value);
        return;
      }
      setThreadSelections((currentSelections) =>
        updateThreadPromptSelections({
          currentSelections,
          field: "permissionMode",
          value,
        }),
      );
    },
    [markTouchedFields, setStoredPermissionMode, usesStoredCreateSelections],
  );
  const setEnvironmentSelectionValue = useCallback(
    (value: string) => {
      if (scope === "new-thread") {
        const parsed = parseEnvironmentValue(value);
        if (parsed?.type === "reuse") {
          setRootComposeReuseValue(value);
          return;
        }
        setRootComposeReuseValue(null);
        setStoredEnvironmentSelectionValue(value);
        return;
      }
      markTouchedFields("environmentSelectionValue");
      setThreadSelections((currentSelections) =>
        updateThreadPromptSelections({
          currentSelections,
          field: "environmentSelectionValue",
          value,
        }),
      );
    },
    [
      markTouchedFields,
      scope,
      setRootComposeReuseValue,
      setStoredEnvironmentSelectionValue,
    ],
  );
  const clearReuseEnvironment = useCallback(() => {
    if (scope !== "new-thread") return;
    setRootComposeReuseValue(null);
  }, [scope, setRootComposeReuseValue]);

  return {
    executionOptionsRouting,
    selectedProviderId: effectiveProviderId,
    setSelectedProviderId,
    setProviderModelReasoning,
    providers,
    // War Room tweak #27: the Core-derived tab list, when there is one.
    providerOptions: visibleProviderOptions,
    hasMultipleProviders,
    selectedProviderDisplayName:
      selectedProviderInfo?.displayName ?? effectiveProviderId,
    selectedProviderComposerActions,
    selectedModel,
    setSelectedModel,
    serviceTier,
    setServiceTier,
    reasoningLevel,
    reasoningLevelIsModelDefault,
    setReasoningLevel,
    permissionMode,
    setPermissionMode,
    environmentSelectionValue,
    setEnvironmentSelectionValue,
    clearReuseEnvironment,
    activeModel,
    modelOptions,
    moreModelOptions,
    isLoadingModels,
    modelLoadFailed,
    modelLoadError,
    modelCatalogIsVerified,
    reasoningOptions,
    permissionModeOptions,
    supportsPermissionModeSelection,
    permissionModeIsVerified,
    supportsServiceTier,
    supportsUltraFast,
    serviceTierSupportByProvider,
    serviceTierFastLabel,
    executionInputSources,
    permissionModePicked,
  };
}
