import { memo } from "react";
import type {
  PermissionMode,
  ReasoningLevel,
  ServiceTier,
} from "@cloudroom/domain";
import type {
  SystemExecutionOptionsModelLoadError,
  SystemExecutionOptionsQuery,
} from "@cloudroom/server-contract";
import { formatModelLabel } from "@/hooks/useThreadCreationOptions";
import {
  ModelReasoningPicker,
  type ModelReasoningPickerSelection,
  type ThreadModesConfig,
} from "@/components/pickers/ModelReasoningPicker";
import { type PickerOption } from "@/components/pickers/OptionPicker";
import type {
  ModelPickerOption,
  ModelPreviewCatalogLookup,
} from "@/components/pickers/model-picker-option";
import type { ProviderPickerOption } from "@/components/pickers/model-brand-prefix";
import { macIsOff } from "@/cloud/cloud-mode";

interface ExecutionProviderConfig {
  options?: readonly ProviderPickerOption[];
  selectedId?: string;
  onChange?: (value: string) => void;
  hasMultiple?: boolean;
}

interface ExecutionModelConfig {
  active?: { model: string } | null;
  selected: string;
  options: readonly ModelPickerOption[];
  moreOptions: readonly ModelPickerOption[];
  isLoading: boolean;
  loadFailed: boolean;
  loadError?: SystemExecutionOptionsModelLoadError | null;
  onChange: (value: string) => void;
}

interface ExecutionServiceTierConfig {
  value?: ServiceTier;
  onChange: (value: ServiceTier | undefined) => void;
  supported: boolean;
  supportByProvider?: Record<string, boolean>;
  fastLabel?: string;
  /** The selected model also offers Ultra Fast where this thread runs. */
  ultraFast?: boolean;
}

interface ExecutionReasoningConfig {
  value: ReasoningLevel;
  options: readonly PickerOption<ReasoningLevel>[];
  onChange: (value: ReasoningLevel) => void;
}

export interface ExecutionPermissionConfig {
  value?: PermissionMode;
  options: readonly PickerOption<PermissionMode>[];
  onChange: (value: PermissionMode) => void;
  supported: boolean;
  /** Shown instead of the value while the user must still choose a mode. */
  displayOverride?: { label: string; compactLabel?: string; title?: string };
}

export interface ExecutionControlsProps {
  providerRouting?: SystemExecutionOptionsQuery;
  /** War Room tweak #15: forwarded to the picker — caller-supplied
   * preview catalogues (a Cloud thread's Core models per harness). */
  previewCatalogForProvider?: ModelPreviewCatalogLookup;
  provider: ExecutionProviderConfig;
  model: ExecutionModelConfig;
  serviceTier?: ExecutionServiceTierConfig;
  reasoning: ExecutionReasoningConfig;
  // An existing thread's picker reports every pick with its provider (ADR 0211).
  onSelectModel?: (selection: ModelReasoningPickerSelection) => void;
  // Switches provider and model in one step; used by /opus and /astra.
  selectModel?: (selection: {
    providerId: string;
    model: string;
  }) => void | Promise<void>;
  disabled?: boolean;
  switching?: boolean;
  lockModelSelection?: boolean;
  hideLocalOnly?: boolean;
  /** Short / Lean for the thread this composer sends to, when it has one. */
  modes?: ThreadModesConfig;
}

export type { ThreadModesConfig };

export const ExecutionControls = memo(function ExecutionControls({
  provider,
  providerRouting,
  previewCatalogForProvider,
  model,
  serviceTier,
  reasoning,
  onSelectModel,
  disabled,
  switching,
  lockModelSelection,
  hideLocalOnly,
  modes,
}: ExecutionControlsProps) {
  // Mac-off mode can't save a thread or project update and starts threads straight on the website, so a
  // switch there would look like it worked and change nothing. Hide both until a Mac is back.
  const shownModes = macIsOff() ? undefined : modes;
  const handleServiceTierChange = serviceTier?.onChange ?? (() => {});
  const selectedProviderId = provider.selectedId ?? "";

  const canSwitchProviders = Boolean(
    provider.hasMultiple &&
    provider.onChange &&
    provider.options &&
    provider.options.length > 1,
  );
  const showModelPicker =
    model.isLoading ||
    model.loadFailed ||
    model.options.length > 0 ||
    canSwitchProviders ||
    selectedProviderId.length > 0 ||
    onSelectModel !== undefined;

  return (
    <>
      {showModelPicker ? (
        <ModelReasoningPicker
          providerOptions={provider.options ?? []}
          providerRouting={providerRouting}
          previewCatalogForProvider={previewCatalogForProvider}
          selectedProviderId={selectedProviderId}
          onSelectedProviderChange={provider.onChange}
          hasMultipleProviders={provider.hasMultiple ?? false}
          modelValue={model.active?.model ?? model.selected}
          modelOptions={model.options}
          moreModelOptions={model.moreOptions}
          modelIsLoading={model.isLoading}
          modelLoadFailed={model.loadFailed}
          modelLoadError={model.loadError}
          onModelChange={model.onChange}
          formatModelLabel={formatModelLabel}
          reasoningValue={reasoning.value}
          reasoningOptions={reasoning.options}
          onReasoningChange={reasoning.onChange}
          serviceTier={serviceTier?.value}
          onServiceTierChange={handleServiceTierChange}
          showServiceTiers={serviceTier?.supported ?? false}
          showUltraFast={serviceTier?.ultraFast}
          serviceTierSupportByProvider={serviceTier?.supportByProvider}
          fastModeLabel={serviceTier?.fastLabel}
          muted
          disabled={disabled}
          switching={switching}
          lockModelSelection={lockModelSelection}
          hideLocalOnly={hideLocalOnly}
          onSelectModel={onSelectModel}
          modes={shownModes}
        />
      ) : null}
      {/* What's on, without opening the picker to find out. Nothing shows when both are off, which is
          also every thread from before the toggles. */}
      {shownModes && (shownModes.short || shownModes.lean) ? (
        <span
          className="shrink-0 select-none rounded-full bg-foreground/5 px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground"
          title={`This thread is ${[shownModes.short ? "Short" : null, shownModes.lean ? "Lean" : null].filter(Boolean).join(" and ")}. Change it in the model picker.`}
        >
          {[shownModes.short ? "Short" : null, shownModes.lean ? "Lean" : null]
            .filter(Boolean)
            .join(" · ")}
        </span>
      ) : null}
    </>
  );
});
