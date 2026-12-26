import { useAtom, useAtomValue } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { createLocalStorageSyncStorage } from "./browser-storage";
import { fetchWithAppSurface } from "./app-surface";

// War Room tweak #1: Paul's curated OpenRouter model selection.
// Stored as bare OpenRouter ids (no `openrouter/` prefix), mirroring the
// ids in Pi's `enabledModels` on his Core. The Pi picker prefixes them
// with `openrouter/` when offering them (see useThreadCreationOptions).
//
// Storage (amended 2026-12-12): Paul ruled the selection should live
// server-side so his two Macs can never disagree. The app's only generic
// cross-device store — the core's UI-preferences endpoint — validates
// keys against a registry compiled into the server, and the released
// Rust Core drops unknown keys on read and rejects them on write, so a
// GUI-only key cannot sync through it (see PATCH-NOTES, Tweak #1
// amendment). The selection therefore stays app-local for now, but as a
// SINGLE self-contained list value: the exact JSON array below is what a
// future core-backed store would carry unchanged, and the Settings page
// offers Copy/Import so the list can be moved between Macs by hand.

export const OPENROUTER_MODEL_SELECTION_STORAGE_KEY =
  "room.openRouter.selectedModels";

export const OPENROUTER_CATALOG_URL = "https://openrouter.ai/api/v1/models";

/** Pre-seeded to match the allowlist already configured in Pi on the Core. */
export const DEFAULT_OPENROUTER_MODEL_SELECTION: readonly string[] = [
  "anthropic/claude-sonnet-4.5",
  "openai/gpt-5.1",
  "google/gemini-3-pro-preview",
  "deepseek/deepseek-chat",
  "x-ai/grok-4",
];

const OPENROUTER_MODEL_ID_PATTERN = /^[^\s/]+\/[^\s]+$/;

export function isOpenRouterModelId(value: unknown): value is string {
  return typeof value === "string" && OPENROUTER_MODEL_ID_PATTERN.test(value);
}

export function parseOpenRouterModelSelection(
  storedValue: string | null,
  initialValue: string[],
): string[] {
  if (storedValue === null) {
    return initialValue;
  }
  try {
    const parsed: unknown = JSON.parse(storedValue);
    if (!Array.isArray(parsed)) {
      return initialValue;
    }
    const seen = new Set<string>();
    const selection: string[] = [];
    for (const entry of parsed) {
      if (isOpenRouterModelId(entry) && !seen.has(entry)) {
        seen.add(entry);
        selection.push(entry);
      }
    }
    return selection;
  } catch {
    return initialValue;
  }
}

const openRouterModelSelectionStorage = createLocalStorageSyncStorage<
  string[]
>({
  parse: parseOpenRouterModelSelection,
  serialize: (value) => JSON.stringify(value),
});

const openRouterModelSelectionAtom = atomWithStorage<string[]>(
  OPENROUTER_MODEL_SELECTION_STORAGE_KEY,
  [...DEFAULT_OPENROUTER_MODEL_SELECTION],
  openRouterModelSelectionStorage,
  { getOnInit: true },
);

/** The selection as one portable JSON array of bare model ids. */
export function serializeOpenRouterModelSelection(
  selection: readonly string[],
): string {
  return JSON.stringify([...selection]);
}

/**
 * Parses an imported selection (the format `serializeOpenRouterModelSelection`
 * produces). Returns the validated, de-duplicated list, or null when the
 * text is not a JSON array at all. Entries that are not model ids are
 * dropped, matching `parseOpenRouterModelSelection`.
 */
export function parseOpenRouterModelSelectionJson(
  text: string,
): string[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) {
    return null;
  }
  const seen = new Set<string>();
  const selection: string[] = [];
  for (const entry of parsed) {
    if (isOpenRouterModelId(entry) && !seen.has(entry)) {
      seen.add(entry);
      selection.push(entry);
    }
  }
  return selection;
}

export function useOpenRouterModelSelection() {
  return useAtom(openRouterModelSelectionAtom);
}

export function useOpenRouterModelSelectionValue() {
  return useAtomValue(openRouterModelSelectionAtom);
}

// War Room tweak #5: a persisted cache of catalogue display names (bare
// id → name), filled in by the Settings → OpenRouter models page whenever
// it loads the catalogue. The Pi picker reads it to label models with
// their friendly catalogue name instead of the raw `openrouter/…` id,
// without fetching anything when the picker opens; before the Settings
// page has ever loaded, the cache is empty and labels fall back to the
// id's last path segment (see openRouterModelDisplayName).

export const OPENROUTER_CATALOG_NAMES_STORAGE_KEY =
  "room.openRouter.catalogNames";

export function parseOpenRouterCatalogNames(
  storedValue: string | null,
  initialValue: Record<string, string>,
): Record<string, string> {
  if (storedValue === null) {
    return initialValue;
  }
  try {
    const parsed: unknown = JSON.parse(storedValue);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return initialValue;
    }
    const names: Record<string, string> = {};
    for (const [id, name] of Object.entries(parsed)) {
      if (
        isOpenRouterModelId(id) &&
        typeof name === "string" &&
        name.length > 0
      ) {
        names[id] = name;
      }
    }
    return names;
  } catch {
    return initialValue;
  }
}

const openRouterCatalogNamesStorage = createLocalStorageSyncStorage<
  Record<string, string>
>({
  parse: parseOpenRouterCatalogNames,
  serialize: (value) => JSON.stringify(value),
});

const openRouterCatalogNamesAtom = atomWithStorage<Record<string, string>>(
  OPENROUTER_CATALOG_NAMES_STORAGE_KEY,
  {},
  openRouterCatalogNamesStorage,
  { getOnInit: true },
);

export function useOpenRouterCatalogNames() {
  return useAtom(openRouterCatalogNamesAtom);
}

export function useOpenRouterCatalogNamesValue() {
  return useAtomValue(openRouterCatalogNamesAtom);
}

/**
 * The friendly label for a full Pi model id (`openrouter/<bare>`): the
 * cached catalogue name when one is known, else the bare id's last path
 * segment (e.g. `nemotron-3.5-Super-vl:free`).
 */
export function openRouterModelDisplayName(
  fullModelId: string,
  catalogNames: Record<string, string>,
): string {
  const bare = fullModelId.startsWith("openrouter/")
    ? fullModelId.slice("openrouter/".length)
    : fullModelId;
  const catalogName = catalogNames[bare];
  if (catalogName) return catalogName;
  const segments = bare.split("/");
  return segments[segments.length - 1] ?? bare;
}

/** The full model id the Pi picker offers for a bare OpenRouter id. */
export function openRouterPiModelId(bareModelId: string): string {
  return `openrouter/${bareModelId}`;
}

export interface OpenRouterCatalogModel {
  id: string;
  name: string;
  /** Context window in tokens, when the catalogue reports one. */
  contextLength?: number;
  /** USD per 1M input tokens, when the catalogue reports pricing. */
  promptPerMillion?: number;
  /** USD per 1M output tokens, when the catalogue reports pricing. */
  completionPerMillion?: number;
}

function perMillion(perToken: unknown): number | undefined {
  const value = typeof perToken === "string" ? Number(perToken) : perToken;
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value * 1_000_000
    : undefined;
}

export interface OpenRouterCatalog {
  models: OpenRouterCatalogModel[];
  fetchedAt: number;
  stale: boolean;
}

/** Pure: OpenRouter's rows to the models the page shows. */
export function parseOpenRouterCatalog(data: unknown): OpenRouterCatalogModel[] {
  const rows = Array.isArray(data) ? data : [];
  const models: OpenRouterCatalogModel[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue;
    const { id, name, context_length: contextLength, pricing } = row as {
      id?: unknown;
      name?: unknown;
      context_length?: unknown;
      pricing?: { prompt?: unknown; completion?: unknown } | null;
    };
    if (!isOpenRouterModelId(id)) continue;
    models.push({
      id,
      name: typeof name === "string" ? name : id,
      ...(typeof contextLength === "number" && contextLength > 0
        ? { contextLength }
        : {}),
      ...(pricing
        ? {
            promptPerMillion: perMillion(pricing.prompt),
            completionPerMillion: perMillion(pricing.completion),
          }
        : {}),
    });
  }
  models.sort((a, b) => a.id.localeCompare(b.id));
  return models;
}

const LAST_GOOD_KEY = "room.openRouter.lastGoodCatalog";

/** The last catalogue that loaded, so the page opens with models in it
 *  even while a refresh is out — or failing. */
export function readLastGoodOpenRouterCatalog(): OpenRouterCatalog | undefined {
  try {
    const parsed = JSON.parse(localStorage.getItem(LAST_GOOD_KEY) ?? "") as OpenRouterCatalog;
    return Array.isArray(parsed.models) && parsed.models.length > 0
      ? { models: parsed.models, fetchedAt: parsed.fetchedAt ?? 0, stale: true }
      : undefined;
  } catch { return undefined; }
}

/** Build 56: the catalogue comes through the local server (the core's
 *  cache when there is one), never straight from the renderer to
 *  OpenRouter. The request policy gives it twenty seconds. */
export async function fetchOpenRouterCatalog(
  signal?: AbortSignal,
  refresh = false,
): Promise<OpenRouterCatalog> {
  const response = await fetchWithAppSurface(
    `/api/v1/cloudroom/warroom/openrouter-models${refresh ? "?refresh=1" : ""}`,
    { signal },
  );
  if (!response.ok) throw new Error(`catalogue request failed: ${response.status}`);
  const body = (await response.json()) as { data?: unknown; fetchedAt?: unknown; stale?: unknown };
  const catalog: OpenRouterCatalog = {
    models: parseOpenRouterCatalog(body.data),
    fetchedAt: typeof body.fetchedAt === "number" ? body.fetchedAt : Date.now(),
    stale: body.stale === true,
  };
  // An empty catalogue is a failure here too, whatever the servers said.
  // Returning it left the page with no problem to report and no models
  // loaded, which read as "Loading…" forever; throwing gives it the banner
  // and the Retry button, and the last good list stays on screen.
  if (catalog.models.length === 0) throw new Error("the catalogue came back empty");
  try { localStorage.setItem(LAST_GOOD_KEY, JSON.stringify(catalog)); } catch {}
  return catalog;
}

/** What the empty list should say. "No models match" is only true when a
 *  catalogue actually loaded; a failure used to wear that sentence. */
export function openRouterCatalogEmptyText(args: {
  loaded: boolean; failed: boolean;
}): string {
  if (args.loaded) return "No models match your search.";
  return args.failed
    ? "The catalogue didn't load, so there's nothing to search yet."
    : "Loading the OpenRouter catalogue…";
}
