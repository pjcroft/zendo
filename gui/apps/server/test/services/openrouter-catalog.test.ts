import { describe, expect, it, vi } from "vitest";
import { openrouterCatalog } from "../../src/services/cloudroom/openrouter-catalog.js";

const direct = vi.fn(async () => new Response(JSON.stringify({ data: [{ id: "a/b" }] })));

describe("OpenRouter catalogue mode selection (build 56)", () => {
  it("uses the core cache when it answers", async () => {
    const fetchImpl = vi.fn();
    const result = await openrouterCatalog({ core: async () => ({ data: [{ id: "c/d" }], fetched_at: 5, stale: true }), fetchImpl: fetchImpl as typeof fetch });
    expect(result).toMatchObject({ source: "core", fetchedAt: 5, stale: true });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("falls back on a 404 from an older core", async () => {
    const result = await openrouterCatalog({ core: async () => { throw Object.assign(new Error("404"), { status: 404 }); }, fetchImpl: direct as typeof fetch });
    expect(result.source).toBe("direct");
  });
  it("fetches directly in local-only mode and passes refresh through", async () => {
    expect((await openrouterCatalog({ core: null, fetchImpl: direct as typeof fetch })).source).toBe("direct");
    const core = vi.fn(async () => ({ data: [{ id: "a/b" }], fetched_at: 1, stale: false }));
    await openrouterCatalog({ core }, true);
    expect(core).toHaveBeenCalledWith(true);
  });
  it("rejects a catalogue with no data array", async () => {
    await expect(openrouterCatalog({ core: null, fetchImpl: (async () => new Response("{}")) as typeof fetch })).rejects.toThrow("no data array");
  });

  it("doesn't serve an empty catalogue from the core, and rejects an empty direct one", async () => {
    // A core that predates the check can still hold a poisoned cache.
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: [{ id: "a/b" }] })));
    const result = await openrouterCatalog({
      core: async () => ({ data: [], fetched_at: 5, stale: false }),
      fetchImpl: fetchImpl as typeof fetch,
    });
    expect(result.source).toBe("direct");
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    for (const data of [[], [{ id: "nope" }], [null, "x"]]) {
      await expect(
        openrouterCatalog({ core: null, fetchImpl: (async () => new Response(JSON.stringify({ data }))) as typeof fetch }),
      ).rejects.toThrow("came back empty");
    }
  });
});
