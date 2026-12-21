// Build 56: the OpenRouter catalogue, fetched by a server and never by the
// renderer. A self-hosted core serves its six-hour cache; a core without
// the route (404), an unreachable core, or local-only mode falls back to a
// direct fetch here, so deployment order doesn't matter and the settings
// page works either way.

export interface OpenRouterCatalogResult {
  data: unknown[];
  fetchedAt: number;
  stale: boolean;
  source: "core" | "direct";
}

export interface OpenRouterCatalogDeps {
  /** Null in local-only or managed mode. */
  core: ((refresh: boolean) => Promise<Record<string, unknown>>) | null;
  fetchImpl?: typeof fetch;
}

/** At least one model the page can show, by the renderer's own ID shape.
 *  Every layer used to accept `data: []`, so one empty upstream answer
 *  cached as fresh and the page loaded forever. The core rejects it now;
 *  this layer doesn't trust that it did. */
export function catalogHasModels(data: unknown): data is unknown[] {
  return (
    Array.isArray(data) &&
    data.some(
      (row) =>
        typeof row === "object" &&
        row !== null &&
        typeof (row as { id?: unknown }).id === "string" &&
        /^[^\s/]+\/[^\s]+$/.test((row as { id: string }).id),
    )
  );
}

export async function openrouterCatalog(
  deps: OpenRouterCatalogDeps,
  refresh = false,
): Promise<OpenRouterCatalogResult> {
  if (deps.core) {
    try {
      const value = await deps.core(refresh);
      if (catalogHasModels(value.data)) {
        return {
          data: value.data,
          fetchedAt: typeof value.fetched_at === "number" ? value.fetched_at : Date.now(),
          stale: value.stale === true,
          source: "core",
        };
      }
    } catch {
      // 404 from an older core, unreachable, or the core's own upstream
      // failure with nothing cached: all read the same here. An empty
      // catalogue from a core that predates the check falls through too.
    }
  }
  const fetchImpl = deps.fetchImpl ?? fetch;
  const response = await fetchImpl("https://openrouter.ai/api/v1/models", {
    signal: AbortSignal.timeout(6_000),
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`OpenRouter answered ${response.status}`);
  const body = (await response.json()) as { data?: unknown };
  if (!Array.isArray(body.data)) throw new Error("OpenRouter's catalogue had no data array");
  if (!catalogHasModels(body.data)) throw new Error("OpenRouter's catalogue came back empty");
  return { data: body.data, fetchedAt: Date.now(), stale: false, source: "direct" };
}
