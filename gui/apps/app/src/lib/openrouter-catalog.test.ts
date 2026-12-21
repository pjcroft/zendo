// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchOpenRouterCatalog, openRouterCatalogEmptyText, parseOpenRouterCatalog } from "./openrouter-models";

describe("OpenRouter catalogue copy (build 56)", () => {
  it("only says no models match when a catalogue loaded", () => {
    expect(openRouterCatalogEmptyText({ loaded: true, failed: false })).toBe("No models match your search.");
    expect(openRouterCatalogEmptyText({ loaded: false, failed: true })).toContain("didn't load");
    expect(openRouterCatalogEmptyText({ loaded: false, failed: false })).toContain("Loading");
  });
  it("parses rows and drops malformed ones", () => {
    expect(parseOpenRouterCatalog([
      { id: "a/b", name: "B", context_length: 1000, pricing: { prompt: "0.000001", completion: "0.000002" } },
      { id: "nope" }, null, "x",
    ])).toEqual([{ id: "a/b", name: "B", contextLength: 1000, promptPerMillion: 1, completionPerMillion: 2 }]);
    expect(parseOpenRouterCatalog(undefined)).toEqual([]);
  });

  it("fails on an empty catalogue, so the page shows its banner and Retry", async () => {
    // Returning it was the bug: no problem to report and no models loaded
    // reads as "Loading…" forever.
    for (const data of [[], [{ id: "nope" }], undefined]) {
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data, fetchedAt: 1, stale: false }))));
      await expect(fetchOpenRouterCatalog()).rejects.toThrow("came back empty");
    }
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: [{ id: "a/b" }], fetchedAt: 1, stale: false }))));
    await expect(fetchOpenRouterCatalog()).resolves.toMatchObject({ models: [{ id: "a/b" }] });
  });
});

afterEach(() => vi.unstubAllGlobals());
