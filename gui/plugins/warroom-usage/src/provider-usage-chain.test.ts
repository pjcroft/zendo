import { describe, expect, it } from "vitest";
import {
  listWarRoomUsageResources,
  measurementForProvider,
  parseUsageQuotasPayload,
} from "./usage-quotas.js";
import { usageMeasurementSchema as ownMeasurementSchema } from "./usage-contract.js";
// The consumer side of the popover, imported cross-package on purpose:
// these are the exact schemas and normalization the bundled
// provider-usage plugin runs on this source's output. Tweak #30 added
// two providers (OpenRouter, Codex) whose shapes — a cost block on a
// window, a credits detail with no windows — no provider had emitted
// before; this suite pins the whole chain against the consumer so a
// future shape change fails here instead of in Paul's sidebar.
import {
  usageMeasurementSchema as consumerMeasurementSchema,
  usageResourceListSchema as consumerResourceListSchema,
} from "../../provider-usage/usage-source-contract.js";
import { normalizeUsageMeasurement } from "../../provider-usage/usage-normalization.js";
import {
  providerUsageSchema,
  usageRpcSuccessSchema,
  type UsageProvider,
} from "../../provider-usage/usage-schema.js";

// A /usage-quotas payload in the shape the service really sends, with
// all four providers and errors: []. The numbers are invented; the
// shape is the point.
const LIVE_FIXTURE = {
  generated_at: "2026-12-14T17:12:27.520725+00:00",
  providers: [
    {
      id: "claude-code",
      label: "Claude Pro",
      windows: [
        {
          id: "five_hour",
          label: "5 hour",
          used_percent: 10.0,
          resets_at: "2026-12-14T19:10:00.340824+00:00",
        },
        {
          id: "seven_day",
          label: "7 day",
          used_percent: 13.0,
          resets_at: "2026-12-18T13:00:00.340843+00:00",
        },
      ],
      credits_detail: null,
    },
    {
      id: "antigravity",
      label: "Antigravity",
      windows: [
        {
          id: "gemini-5h",
          label: "5 hour · Gemini",
          used_percent: 0.0,
          resets_at: "2026-12-14T22:12:24Z",
        },
        {
          id: "gemini-weekly",
          label: "Weekly · Gemini",
          used_percent: 0.8,
          resets_at: "2026-12-19T15:34:45Z",
        },
        {
          id: "3p-5h",
          label: "5 hour · Third-party",
          used_percent: 0.0,
          resets_at: null,
        },
        {
          id: "3p-weekly",
          label: "Weekly · Third-party",
          used_percent: 3.6,
          resets_at: "2026-12-20T19:48:30Z",
        },
      ],
      credits_detail: null,
    },
    {
      id: "openrouter",
      label: "OpenRouter",
      windows: [
        {
          id: "credits",
          label: "Credits",
          used_percent: 25.0,
          resets_at: null,
          cost_usd: { used_cents: 1250, limit_cents: 5000 },
        },
      ],
      credits_detail: "$37.50 left of $50.00",
    },
    {
      id: "codex",
      label: "Codex",
      windows: [],
      credits_detail: "$0.00 today · $1.20 this month",
    },
  ],
  errors: [],
};

const RESOURCE_IDS = ["claude-code", "antigravity", "openrouter", "codex"];

describe("provider-usage consumer chain (four-provider payload)", () => {
  it("parses with all four providers", () => {
    const payload = parseUsageQuotasPayload(LIVE_FIXTURE);
    expect(payload).not.toBeNull();
    expect(payload!.providers.map((p) => p.payloadId)).toEqual(RESOURCE_IDS);
    expect(payload!.errors).toEqual([]);
  });

  it("resource list validates against the consumer contract", () => {
    const result = consumerResourceListSchema.safeParse(
      listWarRoomUsageResources(),
    );
    expect(result.success).toBe(true);
  });

  for (const resourceId of RESOURCE_IDS) {
    it(`measurement for ${resourceId} validates against both contracts`, () => {
      const payload = parseUsageQuotasPayload(LIVE_FIXTURE)!;
      const measurement = measurementForProvider(payload, resourceId);
      expect(ownMeasurementSchema.safeParse(measurement).success).toBe(true);
      expect(consumerMeasurementSchema.safeParse(measurement).success).toBe(
        true,
      );
    });
  }

  it("a snapshot built the way provider-usage/server.ts builds it validates for the renderer", () => {
    const payload = parseUsageQuotasPayload(LIVE_FIXTURE)!;
    const list = listWarRoomUsageResources();
    const providers: UsageProvider[] = list.resources.map((resource) => {
      const measurement = normalizeUsageMeasurement(
        measurementForProvider(payload, resource.id),
      );
      const usage = measurement.usage;
      // Replicates normalizedUsage() in provider-usage/server.ts.
      const normalized =
        usage.status === "ok"
          ? {
              status: "ok" as const,
              accountEmail: usage.accountEmail || null,
              planLabel: usage.planLabel || null,
              windows: usage.windows.map((window) => ({
                label: window.label,
                usedPercent: window.usedPercent,
                resetsAt: window.resetsAt || null,
                cost: window.cost ?? null,
              })),
              credits: usage.credits ?? null,
            }
          : usage.status === "error"
            ? {
                status: "error" as const,
                message: usage.message || "Usage could not be collected.",
              }
            : { status: usage.status };
      const parsedUsage = providerUsageSchema.safeParse(normalized);
      expect(parsedUsage.success).toBe(true);
      return {
        id: `room-plugin-warroom-usage:${resource.id}`,
        providerId: resource.providerId,
        accountLabel: resource.label,
        displayName: resource.providerId,
        logoUrl: null,
        icon: null,
        strings: { iconTint: null },
        signInHint:
          "Sign in to this account in the source plugin’s settings, then reload usage.",
        expiredHint:
          "This account’s session expired. Sign in again in the source plugin’s settings, then reload usage.",
        usage: parsedUsage.success ? parsedUsage.data : null,
      };
    });
    const result = usageRpcSuccessSchema.safeParse({
      ok: true,
      result: {
        machines: [
          {
            id: "source:room-plugin-warroom-usage",
            displayName: "Zendo server",
            status: "connected",
            providers,
            error: null,
          },
        ],
      },
    });
    expect(result.success).toBe(true);
  });
});
