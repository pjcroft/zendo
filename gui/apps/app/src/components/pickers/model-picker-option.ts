import type { AvailableModel, ModelInfo } from "@cloudroom/domain";
import type { PickerOption } from "./OptionPicker";

export interface ModelPickerOption extends PickerOption<string> {
  routeProviderId?: string;
  localOnly?: boolean;
  parameterCount?: string;
  modelInfo?: ModelInfo;
  /** Hover title for the row/chip when it should say more than the label
   * (War Room tweak #5: the full model id, once labels are friendly). */
  title?: string;
}

/**
 * War Room tweak #15: a model catalogue for one provider, supplied by the
 * caller from a source other than this machine's execution options — in a
 * Cloud thread, the connected Core's own harness list (see
 * `useCloudPickerCatalogLookup`). When a picker preview resolves through
 * one of these, this machine is never probed for that provider's models.
 */
export interface ModelPreviewCatalog {
  /** The catalogue's models, behind the options (per-model effort resolution). */
  models: readonly AvailableModel[];
  modelOptions: readonly ModelPickerOption[];
  moreModelOptions: readonly ModelPickerOption[];
  /** The catalogue's default model, when a pick needs an effort fallback. */
  activeModel: AvailableModel | undefined;
  isLoading: boolean;
  loadFailed: boolean;
}

/** Resolves the preview catalogue for a provider, or undefined when the
 * caller has none for it and the picker keeps its local preview. */
export type ModelPreviewCatalogLookup = (
  providerId: string,
) => ModelPreviewCatalog | undefined;
