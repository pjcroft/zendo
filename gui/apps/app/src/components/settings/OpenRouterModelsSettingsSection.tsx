import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@cloudroom/shared-ui/button";
import { Checkbox } from "@cloudroom/shared-ui/checkbox";
import { Icon } from "@cloudroom/shared-ui/icon";
import { Input } from "@cloudroom/shared-ui/input";
import { cn } from "@cloudroom/shared-ui/lib/utils";
import { Textarea } from "@cloudroom/shared-ui/textarea";
import { SETTINGS_CARD_ROW_CLASS } from "@/components/ui/settings-section.js";
import { copyToClipboardWithToast } from "@/lib/clipboard";
import {
  fetchOpenRouterCatalog,
  openRouterCatalogEmptyText,
  readLastGoodOpenRouterCatalog,
  parseOpenRouterModelSelectionJson,
  serializeOpenRouterModelSelection,
  useOpenRouterCatalogNames,
  useOpenRouterModelSelection,
  type OpenRouterCatalogModel,
} from "@/lib/openrouter-models";
import { errorText } from "./CloudEnvironmentSettingsSection";

const CATALOG_QUERY_KEY = ["openrouter-models-catalog"];

interface ModelGroup {
  provider: string;
  models: OpenRouterCatalogModel[];
}

function groupModels(models: readonly OpenRouterCatalogModel[]): ModelGroup[] {
  const groups = new Map<string, OpenRouterCatalogModel[]>();
  for (const model of models) {
    const provider = model.id.split("/")[0] ?? model.id;
    const group = groups.get(provider);
    if (group) group.push(model);
    else groups.set(provider, [model]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([provider, groupModels]) => ({ provider, models: groupModels }));
}

function formatContextLength(tokens: number): string {
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000;
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M ctx`;
  }
  return `${Math.round(tokens / 1000)}K ctx`;
}

function formatPerMillion(value: number): string {
  return `$${Number.parseFloat(value.toFixed(2))}`;
}

/** Catalogue facts for one row: context window and per-1M-token pricing. */
function modelMeta(model: OpenRouterCatalogModel): string | null {
  const parts: string[] = [];
  if (model.contextLength !== undefined) {
    parts.push(formatContextLength(model.contextLength));
  }
  if (
    model.promptPerMillion !== undefined &&
    model.completionPerMillion !== undefined
  ) {
    parts.push(
      model.promptPerMillion === 0 && model.completionPerMillion === 0
        ? "Free"
        : `${formatPerMillion(model.promptPerMillion)} in · ${formatPerMillion(model.completionPerMillion)} out / 1M tokens`,
    );
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

// War Room tweak #1: Paul curates which OpenRouter models the Pi picker
// offers on his Core. The catalogue is public (no key); the selection is
// a local app preference (see lib/openrouter-models.ts for why it is not
// core-synced yet, and the Copy/Import list controls below).
export function OpenRouterModelsSettingsSection() {
  const [selection, setSelection] = useOpenRouterModelSelection();
  const [search, setSearch] = useState("");
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const catalog = useQuery({
    queryKey: CATALOG_QUERY_KEY,
    queryFn: ({ signal }) => fetchOpenRouterCatalog(signal),
    retry: false,
    // Last good first, marked old so it still refetches.
    initialData: readLastGoodOpenRouterCatalog,
    initialDataUpdatedAt: 0,
  });

  // War Room tweak #5: cache the catalogue's display names so the Pi
  // picker can label models with them without fetching on open.
  const [, setCatalogNames] = useOpenRouterCatalogNames();
  useEffect(() => {
    if (!catalog.data) return;
    setCatalogNames((current) => {
      const next = { ...current };
      let changed = false;
      for (const model of catalog.data.models) {
        if (model.name !== model.id && next[model.id] !== model.name) {
          next[model.id] = model.name;
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [catalog.data, setCatalogNames]);

  const selected = useMemo(() => new Set(selection), [selection]);

  // Selected models stay listed (and un-checkable) even if OpenRouter
  // later drops them from the public catalogue.
  const rows = useMemo<OpenRouterCatalogModel[]>(() => {
    const models = catalog.data?.models ?? [];
    const known = new Set(models.map((model) => model.id));
    const extras = selection
      .filter((id) => !known.has(id))
      .map((id) => ({ id, name: id }));
    return [...models, ...extras];
  }, [catalog.data, selection]);

  const visibleGroups = useMemo(() => {
    const query = search.trim().toLowerCase();
    const visible = query
      ? rows.filter(
          (model) =>
            model.id.toLowerCase().includes(query) ||
            model.name.toLowerCase().includes(query),
        )
      : rows;
    return groupModels(visible);
  }, [rows, search]);

  const toggle = (id: string, checked: boolean) => {
    setSelection((current) =>
      checked
        ? current.includes(id)
          ? current
          : [...current, id]
        : current.filter((modelId) => modelId !== id),
    );
  };

  const applyImport = () => {
    const parsed = parseOpenRouterModelSelectionJson(importText);
    if (parsed === null) {
      setImportError(
        "That is not a copied model list. Paste the text from “Copy list” on the other Mac.",
      );
      return;
    }
    setSelection(parsed);
    setImportError(null);
    setImportText("");
    setImportOpen(false);
  };

  const problem = errorText(catalog.error);

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h2 className="text-base font-semibold text-foreground">
          OpenRouter models
        </h2>
        <p className="text-sm text-muted-foreground">
          Choose which OpenRouter models appear in the Pi model picker.{" "}
          {selection.length} selected. Changes apply to new Pi threads on
          your Core right away; the full catalogue stays here.
        </p>
        <p className="text-sm text-muted-foreground">
          The list is stored in this app install. To keep your other Mac in
          sync, copy the list here and import it there.
        </p>
        <div className="flex gap-2 pt-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              void copyToClipboardWithToast(
                serializeOpenRouterModelSelection(selection),
                {
                  successMessage: "Model list copied",
                  errorMessage: "Couldn't copy the model list",
                },
              )
            }
          >
            Copy list
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setImportOpen((open) => !open)}
          >
            Import list…
          </Button>
        </div>
        {importOpen && (
          <div className="space-y-2 pt-1">
            <Textarea
              value={importText}
              onChange={(event) => setImportText(event.target.value)}
              placeholder="Paste a copied model list…"
              aria-label="Paste a copied model list"
              rows={3}
            />
            {importError && (
              <p role="alert" className="text-xs text-destructive-text">
                {importError}
              </p>
            )}
            <div className="flex gap-2">
              <Button type="button" size="sm" onClick={applyImport}>
                Replace my list
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setImportOpen(false);
                  setImportError(null);
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}
      </div>

      <div className="relative">
        <Icon
          name="Search"
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search models…"
          aria-label="Search OpenRouter models"
          className="pl-9"
        />
      </div>

      {catalog.isPending ? (
        <p className="text-sm text-muted-foreground">
          Loading the OpenRouter catalogue…
        </p>
      ) : (
        <div className="max-h-[560px] divide-y divide-border overflow-y-auto rounded-xl bg-surface-recessed">
          {visibleGroups.flatMap((group) => [
            <div
              key={`provider-${group.provider}`}
              className="px-4 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
            >
              {group.provider}
            </div>,
            ...group.models.map((model) => (
              <label
                key={model.id}
                className={cn(SETTINGS_CARD_ROW_CLASS, "cursor-pointer")}
              >
                <Checkbox
                  checked={selected.has(model.id)}
                  onCheckedChange={(checked) =>
                    toggle(model.id, checked === true)
                  }
                  aria-label={model.id}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-[13px] text-foreground">
                    {model.id}
                  </span>
                  {model.name !== model.id && (
                    <span className="block truncate text-xs text-muted-foreground">
                      {model.name}
                    </span>
                  )}
                  {modelMeta(model) !== null && (
                    <span className="block truncate text-xs text-muted-foreground">
                      {modelMeta(model)}
                    </span>
                  )}
                </span>
              </label>
            )),
          ])}
          {visibleGroups.length === 0 && (
            <p className="px-4 py-3 text-sm text-muted-foreground">
              {openRouterCatalogEmptyText({
                loaded: (catalog.data?.models.length ?? 0) > 0,
                failed: Boolean(problem),
              })}
            </p>
          )}
        </div>
      )}

      {catalog.data?.stale && !problem && (
        <p className="text-xs text-muted-foreground">
          Showing the catalogue from{" "}
          {new Date(catalog.data.fetchedAt).toLocaleString()} — a fresh one
          couldn't be fetched just now.
        </p>
      )}
      {problem && (
        <div role="alert" className="space-y-2">
          <p className="text-xs text-destructive-text">
            Could not load the OpenRouter catalogue ({problem}). Your current
            selection still applies.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={catalog.isFetching}
            onClick={() =>
              void fetchOpenRouterCatalog(undefined, true)
                .then((fresh) => queryClient.setQueryData(CATALOG_QUERY_KEY, fresh))
                .catch(() => catalog.refetch())
            }
          >
            Retry
          </Button>
        </div>
      )}
    </div>
  );
}
