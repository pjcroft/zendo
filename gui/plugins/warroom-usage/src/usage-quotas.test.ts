import { describe, expect, it, vi } from "vitest";
import {
  listWarRoomUsageResources,
  measurementForProvider,
  parseUsageQuotasPayload,
  WarRoomUsageSource,
  type FetchLike,
} from "./usage-quotas.js";

const FIXTURE = {
  generated_at: "2026-12-13T17:00:00.000Z",
  providers: [
    {
      id: "claude-code",
      label: "Claude Pro",
      windows: [
        {
          id: "five-hour",
          label: "Five-hour limit",
          used_percent: 23,
          resets_at: "2026-12-13T19:30:00.000Z",
        },
        {
          id: "weekly",
          label: "Weekly limit",
          used_percent: 41.5,
          resets_at: "2026-12-19T17:00:00.000Z",
        },
      ],
    },
    {
      id: "antigravity",
      label: "Antigravity",
      windows: [
        {
          id: "gemini-5h",
          label: "Gemini 5-hour",
          used_percent: 10,
          resets_at: "2026-12-13T21:00:00.000Z",
        },
        {
          id: "gemini-weekly",
          label: "Gemini weekly",
          used_percent: 55,
          resets_at: null,
        },
      ],
    },
  ],
  errors: [],
};

describe("listWarRoomUsageResources", () => {
  it("declares the shared Zendo server group with all four providers", () => {
    const list = listWarRoomUsageResources();
    expect(list.label).toBe("Zendo server");
    expect(list.resources).toEqual([
      {
        accountKey: null,
        id: "claude-code",
        providerId: "claude-code",
        label: "Claude Pro",
        scope: { kind: "shared" },
      },
      {
        accountKey: null,
        id: "antigravity",
        providerId: "acp-antigravity",
        label: "Antigravity",
        scope: { kind: "shared" },
      },
      {
        accountKey: null,
        id: "openrouter",
        providerId: "openrouter",
        label: "OpenRouter",
        scope: { kind: "shared" },
      },
      {
        accountKey: null,
        id: "codex",
        providerId: "codex",
        label: "Codex",
        scope: { kind: "shared" },
      },
    ]);
  });
});

describe("measurementForProvider", () => {
  it("maps the Claude windows with plan, kinds and reset times", () => {
    const payload = parseUsageQuotasPayload(FIXTURE);
    expect(payload).not.toBeNull();
    const measurement = measurementForProvider(payload!, "claude-code");
    expect(measurement.observedAt).toBe(Date.parse(FIXTURE.generated_at));
    expect(measurement.usage).toEqual({
      status: "ok",
      plan: { id: "pro", multiplier: null },
      accountEmail: null,
      planLabel: null,
      credits: null,
      windows: [
        {
          kind: "five-hour",
          id: "five-hour",
          label: "Five-hour limit",
          usedPercent: 23,
          resetsAt: "2026-12-13T19:30:00.000Z",
          model: null,
          cost: null,
        },
        {
          kind: "weekly",
          id: "weekly",
          label: "Weekly limit",
          usedPercent: 41.5,
          resetsAt: "2026-12-19T17:00:00.000Z",
          model: null,
          cost: null,
        },
      ],
    });
  });

  it("derives Antigravity window kinds from the payload ids", () => {
    const payload = parseUsageQuotasPayload(FIXTURE)!;
    const measurement = measurementForProvider(payload, "antigravity");
    if (measurement.usage.status !== "ok") throw new Error("expected ok");
    expect(measurement.usage.plan).toBeNull();
    expect(measurement.usage.windows.map((window) => window.kind)).toEqual([
      "five-hour",
      "weekly",
    ]);
    expect(measurement.usage.windows[1]!.resetsAt).toBeNull();
  });

  it("recovers the model of a model-scoped window from its label", () => {
    const payload = parseUsageQuotasPayload({
      generated_at: FIXTURE.generated_at,
      providers: [
        {
          id: "claude-code",
          label: "Claude Pro",
          windows: [
            {
              id: "weekly-fable",
              label: "Weekly · Fable",
              used_percent: 12,
              resets_at: "2026-12-19T17:00:00.000Z",
            },
          ],
        },
      ],
      errors: [],
    })!;
    const measurement = measurementForProvider(payload, "claude-code");
    if (measurement.usage.status !== "ok") throw new Error("expected ok");
    expect(measurement.usage.windows[0]).toMatchObject({
      kind: "weekly",
      model: "fable",
    });
  });

  it("maps the OpenRouter cost window and credits detail", () => {
    const payload = parseUsageQuotasPayload({
      generated_at: FIXTURE.generated_at,
      providers: [
        {
          id: "openrouter",
          label: "OpenRouter",
          windows: [
            {
              id: "credits",
              label: "Credits",
              used_percent: 29,
              resets_at: null,
              cost_usd: { used_cents: 2606, limit_cents: 9000 },
            },
          ],
          credits_detail: "$63.94 left of $90.00",
        },
      ],
      errors: [],
    })!;
    const measurement = measurementForProvider(payload, "openrouter");
    expect(measurement.usage).toEqual({
      status: "ok",
      plan: null,
      accountEmail: null,
      planLabel: null,
      windows: [
        {
          kind: "custom",
          id: "credits",
          label: "Credits",
          usedPercent: 29,
          resetsAt: null,
          model: null,
          cost: { usedUsdCents: 2606, limitUsdCents: 9000 },
        },
      ],
      credits: { detail: "$63.94 left of $90.00" },
    });
  });

  it("maps the Codex spend detail with no windows", () => {
    const payload = parseUsageQuotasPayload({
      generated_at: FIXTURE.generated_at,
      providers: [
        {
          id: "codex",
          label: "Codex",
          windows: [],
          credits_detail: "$1.23 today · $45.67 this month",
        },
      ],
      errors: [],
    })!;
    const measurement = measurementForProvider(payload, "codex");
    expect(measurement.usage).toEqual({
      status: "ok",
      plan: null,
      accountEmail: null,
      planLabel: null,
      windows: [],
      credits: { detail: "$1.23 today · $45.67 this month" },
    });
  });

  it("reports Codex missing from the payload as an error state", () => {
    const payload = parseUsageQuotasPayload({
      generated_at: FIXTURE.generated_at,
      providers: [FIXTURE.providers[0]],
      errors: ["OpenAI admin key rejected (HTTP 403)"],
    })!;
    const measurement = measurementForProvider(payload, "codex");
    expect(measurement.usage).toEqual({
      status: "error",
      plan: null,
      accountEmail: null,
      planLabel: null,
      message: "OpenAI admin key rejected (HTTP 403)",
    });
  });

  it("drops a malformed cost block but keeps the window", () => {
    const payload = parseUsageQuotasPayload({
      generated_at: FIXTURE.generated_at,
      providers: [
        {
          id: "openrouter",
          label: "OpenRouter",
          windows: [
            {
              id: "credits",
              label: "Credits",
              used_percent: 29,
              resets_at: null,
              cost_usd: { used_cents: "lots", limit_cents: -5 },
            },
          ],
          credits_detail: "$63.94 left of $90.00",
        },
      ],
      errors: [],
    })!;
    const measurement = measurementForProvider(payload, "openrouter");
    if (measurement.usage.status !== "ok") throw new Error("expected ok");
    expect(measurement.usage.windows[0]).toMatchObject({
      id: "credits",
      usedPercent: 29,
      cost: null,
    });
    expect(measurement.usage.credits).toEqual({
      detail: "$63.94 left of $90.00",
    });
  });

  it("reports a provider missing from the payload as an error state", () => {
    const payload = parseUsageQuotasPayload({
      generated_at: FIXTURE.generated_at,
      providers: [FIXTURE.providers[0]],
      errors: ["antigravity probe failed"],
    })!;
    const measurement = measurementForProvider(payload, "antigravity");
    expect(measurement.usage).toEqual({
      status: "error",
      plan: null,
      accountEmail: null,
      planLabel: null,
      message: "antigravity probe failed",
    });
  });

  it("rejects structurally unusable bodies", () => {
    expect(parseUsageQuotasPayload(null)).toBeNull();
    expect(parseUsageQuotasPayload("nope")).toBeNull();
    expect(parseUsageQuotasPayload({ providers: "nope" })).toBeNull();
  });
});

describe("WarRoomUsageSource", () => {
  it("fetches the app route once for both resources without any credential headers", async () => {
    const fetchImpl = vi.fn<FetchLike>(async () => ({
      ok: true,
      status: 200,
      json: async () => FIXTURE,
    }));
    const source = new WarRoomUsageSource(fetchImpl);
    const claude = await source.getResource({ resourceId: "claude-code", refresh: false });
    const antigravity = await source.getResource({ resourceId: "antigravity", refresh: false });
    expect(claude.usage.status).toBe("ok");
    expect(antigravity.usage.status).toBe("ok");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]![0]).toBe("/usage-quotas");
    expect(fetchImpl.mock.calls[0]![1]?.headers).toBeUndefined();
  });

  it("keeps the last good observation when the service becomes unreachable", async () => {
    let down = false;
    const fetchImpl = vi.fn<FetchLike>(async () => {
      if (down) throw new Error("connect ECONNREFUSED");
      return { ok: true, status: 200, json: async () => FIXTURE };
    });
    const source = new WarRoomUsageSource(fetchImpl);
    const good = await source.getResource({ resourceId: "claude-code", refresh: false });
    down = true;
    const bad = await source.getResource({ resourceId: "claude-code", refresh: true });
    expect(bad.usage.status).toBe("error");
    expect(bad.observedAt).toBe(good.observedAt);
  });

  it("fails the RPC for a resource it does not own", async () => {
    const source = new WarRoomUsageSource(async () => { throw new Error("should not fetch"); });
    await expect(source.getResource({ resourceId: "not-a-provider", refresh: false }))
      .rejects.toThrow("no longer exists");
  });
});

describe("Codex login in use (build 85)", () => {
  const measure = (codex: Record<string, unknown>) => {
    const payload = parseUsageQuotasPayload({
      generated_at: "2026-12-30T00:00:00Z",
      providers: [{ id: "codex", label: "Codex", windows: [], ...codex }],
    });
    return measurementForProvider(payload!, "codex");
  };

  it("shows subscription windows like the Claude ones, read now", () => {
    const value = measure({
      observed_at: "2026-12-30T01:00:00Z",
      windows: [
        { id: "five-hour", label: "5 hour", used_percent: 12, resets_at: "2026-12-30T05:00:00Z" },
        { id: "weekly", label: "Weekly", used_percent: 34, resets_at: null },
      ],
    });
    expect(value.observedAt).toBe(Date.parse("2026-12-30T01:00:00Z"));
    expect(value.usage).toMatchObject({
      status: "ok",
      credits: null,
      windows: [
        { kind: "five-hour", usedPercent: 12 },
        { kind: "weekly", usedPercent: 34 },
      ],
    });
  });

  it("marks API-key mode without windows", () => {
    expect(measure({ credits_detail: "API-key mode · no quota windows" }).usage).toMatchObject({
      status: "ok",
      windows: [],
      credits: { detail: "API-key mode · no quota windows" },
    });
  });

  it("gives no numbers when signed out or unreadable", () => {
    expect(measure({ status: "signed_out" }).usage.status).toBe("unauthenticated");
    expect(measure({ status: "error", message: "No reading." }).usage).toMatchObject({
      status: "error",
      message: "No reading.",
    });
  });
});
