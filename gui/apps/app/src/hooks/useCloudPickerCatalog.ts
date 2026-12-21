import { useMemo } from "react";
import {
  reasoningLevelSchema,
  type AvailableModel,
} from "@cloudroom/domain";
import { cloudModelOptions } from "@/cloud/cloud-api";
import {
  cloudCanRunHarness,
  cloudHarness,
  useCloudroomConnection,
} from "@/hooks/queries/cloudroom-queries";
import { antigravityCloudModels } from "@/lib/antigravity-cloud";
import {
  openRouterModelDisplayName,
  openRouterPiModelId,
  useOpenRouterCatalogNamesValue,
  useOpenRouterModelSelectionValue,
} from "@/lib/openrouter-models";
import { resolveModelCatalogSelection } from "@/hooks/thread-creation-options/model-catalog-selection";
import { formatModelLabel } from "@/hooks/thread-creation-options/selection-state";
import type { ModelPreviewCatalogLookup } from "@/components/pickers/model-picker-option";

// War Room tweak #15: in a Cloud thread, the model picker's provider tabs
// previewed the *Mac's* execution options — clicking Antigravity spawned
// `agy` on the Mac (ENOENT: not installed there) and Pi showed the Mac's
// sign-in steps, even though the connected Core runs both, signed in.
// `useThreadCreationOptions` sources the *selected* provider's models from
// the Core (tweaks #6/#14), but a tab click in an existing thread is a
// picker preview, which never reaches that hook path. This hook builds
// the same Core catalogues per harness, for the picker's preview: the
// data comes from the cloudroom connection status (`/v1/capabilities`
// via the app server), exactly where the composer's cloud paths read it.

type CloudHarnessProfile = ReturnType<typeof cloudHarness>;

// Port of tweak #14's `claudeCloudModelLabel` in useThreadCreationOptions
// (itself a port of the provider-claude-code plugin's `claudeModelLabel`,
// which the app cannot import); keep the two in step.
function cloudPickerClaudeModelLabel(id: string): string | null {
  const [, family, major, minor, oneMillion] =
    /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/u.exec(id) ?? [];
  if (!family || !major) return null;
  const name = `${family.charAt(0).toUpperCase()}${family.slice(1)} ${minor ? `${major}.${minor}` : major}`;
  return oneMillion ? `${name} (1M)` : name;
}

/**
 * The Core's models for one harness, as AvailableModel rows — or undefined
 * when the Core doesn't run that harness (the picker then keeps its local
 * preview). Mirrors the per-harness conversions `useThreadCreationOptions`
 * applies for the selected provider, minus the Mac-catalog merges: a
 * preview tab is about what the Core can run, so this machine's models
 * stay out of it.
 */
export function buildCloudPickerModels(args: {
  providerId: string;
  profile: CloudHarnessProfile;
  selfHosted: boolean;
  openRouterModelSelection: readonly string[];
  openRouterCatalogNames: Record<string, string>;
}): AvailableModel[] | undefined {
  const { providerId, profile, selfHosted } = args;
  if (!profile) return undefined;
  if (providerId === "pi") {
    return buildCloudPickerPiModels(args);
  }
  if (providerId === "claude-code") {
    // Tweak #14's rule: named models only — the Core's bare aliases
    // (default/sonnet/opus/haiku/fable) stay out; every named equivalent
    // is present.
    return cloudModelOptions(
      (profile.models ?? []).filter((row) => row.model.startsWith("claude-")),
      "high",
    ).map((model) => ({
      ...model,
      displayName: cloudPickerClaudeModelLabel(model.model) ?? model.model,
    }));
  }
  if (providerId === "acp-antigravity") {
    return cloudModelOptions(profile.models ?? [], "high");
  }
  if (providerId === "acp-hermes-agent" && selfHosted && !profile.models?.length) {
    // Same fallback as the selected-provider path: an older self-hosted
    // Core lists no Hermes models; `default` is what it runs.
    return cloudModelOptions(
      [{ model: "default", reasoning_levels: profile.reasoning_levels ?? [] }],
      "medium",
    );
  }
  return cloudModelOptions(profile.models ?? [], "medium");
}

/** Pi on the Core: its configured model, replaced by Paul's curated
 * OpenRouter selection when one is stored (tweaks #1/#5 — the selection
 * is authoritative, in tick order, friendly names, full id on hover). */
function buildCloudPickerPiModels(args: {
  profile: CloudHarnessProfile;
  openRouterModelSelection: readonly string[];
  openRouterCatalogNames: Record<string, string>;
}): AvailableModel[] {
  const { profile, openRouterModelSelection, openRouterCatalogNames } = args;
  const levels =
    (profile?.reasoning_levels ?? [])
      .filter((level) => reasoningLevelSchema.safeParse(level).success)
      .join(",") || "none";
  const coreModel =
    profile?.provider && profile?.model
      ? `${profile.provider}/${profile.model}`
      : undefined;
  // Synthesized the same way useThreadCreationOptions synthesizes a
  // Core-only Pi model the Mac has never listed.
  const synthesize = (
    modelId: string,
    isDefault: boolean,
  ): AvailableModel | undefined => {
    const base = antigravityCloudModels(
      `${modelId}\t${modelId}\t${levels}\tnone`,
      "medium",
    )[0];
    if (!base) return undefined;
    return {
      ...base,
      isDefault,
      displayName: modelId.startsWith("openrouter/")
        ? openRouterModelDisplayName(modelId, openRouterCatalogNames)
        : modelId,
    };
  };
  if (openRouterModelSelection.length > 0) {
    let models = openRouterModelSelection.flatMap((bareModelId) => {
      const modelId = openRouterPiModelId(bareModelId);
      const model = synthesize(modelId, modelId === coreModel);
      return model ? [model] : [];
    });
    // The Core's model is the default only when it is ticked; otherwise
    // the first ticked model takes that role (tweak #5).
    if (!models.some((model) => model.isDefault)) {
      models = models.map((model, index) => ({
        ...model,
        isDefault: index === 0,
      }));
    }
    return models;
  }
  const own = coreModel ? synthesize(coreModel, true) : undefined;
  return own ? [own] : [];
}

/**
 * A per-provider preview-catalogue lookup for a Cloud thread's picker,
 * or undefined when disabled (local threads keep the local preview).
 * While the connection status is still loading, cloud-runnable harnesses
 * resolve to a loading catalogue rather than falling back to a probe of
 * this machine; once the status is in, a harness the Core doesn't run
 * resolves to undefined and the local preview stands.
 */
export function useCloudPickerCatalogLookup(
  enabled: boolean,
): ModelPreviewCatalogLookup | undefined {
  const cloudStatus = useCloudroomConnection(enabled);
  const openRouterModelSelection = useOpenRouterModelSelectionValue();
  const openRouterCatalogNames = useOpenRouterCatalogNamesValue();
  const status = cloudStatus.data;
  const statusFailed = cloudStatus.isError;
  return useMemo(() => {
    if (!enabled) return undefined;
    const lookup: ModelPreviewCatalogLookup = (providerId) => {
      if (status === undefined) {
        return cloudCanRunHarness(providerId)
          ? {
              models: [],
              modelOptions: [],
              moreModelOptions: [],
              activeModel: undefined,
              isLoading: !statusFailed,
              loadFailed: statusFailed,
            }
          : undefined;
      }
      const models = buildCloudPickerModels({
        providerId,
        profile: cloudHarness(status, providerId),
        selfHosted: status.selfHosted === true,
        openRouterModelSelection,
        openRouterCatalogNames,
      });
      if (models === undefined) return undefined;
      const selection = resolveModelCatalogSelection({
        models,
        selectedOnlyModels: [],
        selectedModel: "",
        provider: undefined,
        catalogIsVerified: true,
        formatModelLabel,
      });
      // Tweak #5's hover titles, as on the selected-provider Pi list.
      const withTitles = (options: typeof selection.modelOptions) =>
        providerId === "pi"
          ? options.map((option) =>
              option.value.startsWith("openrouter/")
                ? { ...option, title: option.value }
                : option,
            )
          : options;
      return {
        models,
        modelOptions: withTitles(selection.modelOptions),
        moreModelOptions: withTitles(selection.moreModelOptions),
        activeModel: selection.activeModel,
        isLoading: false,
        loadFailed: false,
      };
    };
    return lookup;
  }, [enabled, status, statusFailed, openRouterModelSelection, openRouterCatalogNames]);
}
