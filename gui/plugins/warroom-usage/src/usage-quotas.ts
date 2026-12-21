import type {
  UsageMeasurement,
  UsageResourceList,
} from "./usage-contract.js";

// War Room tweak #17: the data half of the War Room usage source.
//
// The Provider Usage popover (bundled provider-usage plugin) aggregates
// quota windows from any plugin implementing the provider-usage.v1
// contract. Upstream's sources are host-scoped: they measure logins on
// an enrolled desktop host. Paul's Claude Pro and Antigravity logins
// live on the War Room server (warroom), which is not an enrolled host
// and whose Rust core speaks no provider.usage command — so on his Mac
// the card only ever showed the Mac's (nonexistent) logins and failed.
//
// This module is a SHARED source instead: it fetches the quotas the
// warroom-receipts service already collects server-side
// (GET <service>/usage-quotas, same bearer token) and maps them into
// the contract. Every number is provider-reported by the server
// endpoint; nothing is estimated here.
//
// Connection config: the receipts client config lives in a renderer
// jotai atom (localStorage `room.receiptsService`, @cloudroom/app's
// lib/receipts.ts). Plugin servers run in the app-server process and
// cannot read renderer storage, and the usage contract has no config
// channel — so this plugin carries its own settings. Like Receipts,
// they ship EMPTY, because the service that collects the quotas isn't
// part of this repository (see the README); until someone points them
// at a compatible service, this source reports plainly that it isn't
// configured instead of fetching anything.

export interface WarRoomUsageConfig {
  serviceUrl: string;
  token: string;
}

// Empty on purpose, matching DEFAULT_RECEIPTS_SERVICE_URL /
// DEFAULT_RECEIPTS_TOKEN in gui/apps/app/src/lib/receipts.ts.
export const DEFAULT_WARROOM_USAGE_SERVICE_URL = "";
export const DEFAULT_WARROOM_USAGE_TOKEN = "";

/** The shared group label: becomes the popover's machine-selector entry. */
export const WARROOM_USAGE_GROUP_LABEL = "Zendo server";

const FETCH_TIMEOUT_MS = 15_000;
// The server endpoint caches its own provider polls (Anthropic
// throttles hard); a short client cache keeps the popover's refresh
// cadence from re-hitting it on every open.
const PAYLOAD_CACHE_MS = 60_000;

interface ProviderDef {
  /** `id` in the /usage-quotas payload. */
  payloadId: string;
  /** Stable resource ID within this source plugin. */
  resourceId: string;
  /** GUI provider ID, so the popover resolves the real name and icon. */
  providerId: string;
  /** Static resource label (listResources never fetches). */
  label: string;
}

const PROVIDERS: readonly ProviderDef[] = [
  {
    payloadId: "claude-code",
    resourceId: "claude-code",
    providerId: "claude-code",
    label: "Claude Pro",
  },
  {
    payloadId: "antigravity",
    resourceId: "antigravity",
    providerId: "acp-antigravity",
    label: "Antigravity",
  },
  {
    payloadId: "openrouter",
    resourceId: "openrouter",
    providerId: "openrouter",
    label: "OpenRouter",
  },
  {
    payloadId: "codex",
    resourceId: "codex",
    providerId: "codex",
    label: "Codex",
  },
];

export function listWarRoomUsageResources(): UsageResourceList {
  return {
    label: WARROOM_USAGE_GROUP_LABEL,
    resources: PROVIDERS.map((provider) => ({
      // No provider-issued account identity is available to this
      // source; null means "unknown" and is never merged (contract).
      accountKey: null,
      id: provider.resourceId,
      providerId: provider.providerId,
      label: provider.label,
      scope: { kind: "shared" as const },
    })),
  };
}

export interface QuotaWindowCost {
  usedUsdCents: number;
  limitUsdCents: number;
}

export interface QuotaWindow {
  id: string;
  label: string;
  usedPercent: number;
  resetsAt: string | null;
  cost: QuotaWindowCost | null;
}

export interface QuotaProvider {
  payloadId: string;
  label: string;
  windows: QuotaWindow[];
  creditsDetail: string | null;
}

export interface QuotaPayload {
  generatedAtMs: number | null;
  providers: QuotaProvider[];
  errors: string[];
}

function errorText(entry: unknown): string | null {
  if (typeof entry === "string" && entry.length > 0) return entry;
  if (typeof entry === "object" && entry !== null) {
    const record = entry as { message?: unknown; error?: unknown };
    if (typeof record.message === "string" && record.message.length > 0)
      return record.message;
    if (typeof record.error === "string" && record.error.length > 0)
      return record.error;
  }
  return null;
}

/**
 * Tolerantly parses the /usage-quotas body. Returns null only when the
 * body is structurally unusable (not an object, or providers missing);
 * individual malformed windows/providers are dropped, not fatal.
 */
export function parseUsageQuotasPayload(body: unknown): QuotaPayload | null {
  if (typeof body !== "object" || body === null) return null;
  const record = body as {
    generated_at?: unknown;
    providers?: unknown;
    errors?: unknown;
  };
  if (!Array.isArray(record.providers)) return null;
  const generatedAtMs =
    typeof record.generated_at === "string"
      ? Date.parse(record.generated_at)
      : Number.NaN;
  const providers: QuotaProvider[] = [];
  for (const entry of record.providers) {
    if (typeof entry !== "object" || entry === null) continue;
    const provider = entry as {
      id?: unknown;
      label?: unknown;
      windows?: unknown;
      credits_detail?: unknown;
    };
    if (typeof provider.id !== "string" || provider.id.length === 0) continue;
    const windows: QuotaWindow[] = [];
    if (Array.isArray(provider.windows)) {
      provider.windows.forEach((raw, index) => {
        if (typeof raw !== "object" || raw === null) return;
        const window = raw as {
          id?: unknown;
          label?: unknown;
          used_percent?: unknown;
          resets_at?: unknown;
          cost_usd?: unknown;
        };
        if (
          typeof window.used_percent !== "number" ||
          !Number.isFinite(window.used_percent)
        )
          return;
        const label =
          typeof window.label === "string" && window.label.length > 0
            ? window.label
            : `Window ${index + 1}`;
        // A malformed cost block is dropped, never fatal: the window
        // still renders as a plain percentage bar.
        let cost: QuotaWindowCost | null = null;
        if (typeof window.cost_usd === "object" && window.cost_usd !== null) {
          const rawCost = window.cost_usd as {
            used_cents?: unknown;
            limit_cents?: unknown;
          };
          if (
            typeof rawCost.used_cents === "number" &&
            Number.isFinite(rawCost.used_cents) &&
            rawCost.used_cents >= 0 &&
            typeof rawCost.limit_cents === "number" &&
            Number.isFinite(rawCost.limit_cents) &&
            rawCost.limit_cents > 0
          ) {
            cost = {
              usedUsdCents: rawCost.used_cents,
              limitUsdCents: rawCost.limit_cents,
            };
          }
        }
        windows.push({
          id:
            typeof window.id === "string" && window.id.length > 0
              ? window.id
              : `${provider.id as string}:${index}:${label}`,
          label,
          usedPercent: window.used_percent,
          resetsAt:
            typeof window.resets_at === "string" &&
            window.resets_at.length > 0
              ? window.resets_at
              : null,
          cost,
        });
      });
    }
    providers.push({
      payloadId: provider.id,
      label:
        typeof provider.label === "string" && provider.label.length > 0
          ? provider.label
          : provider.id,
      windows,
      creditsDetail:
        typeof provider.credits_detail === "string" &&
        provider.credits_detail.length > 0
          ? provider.credits_detail
          : null,
    });
  }
  const errors: string[] = [];
  if (Array.isArray(record.errors)) {
    for (const entry of record.errors) {
      const text = errorText(entry);
      if (text !== null) errors.push(text);
    }
  }
  return {
    generatedAtMs: Number.isFinite(generatedAtMs) ? generatedAtMs : null,
    providers,
    errors,
  };
}

type WindowKind = "five-hour" | "daily" | "weekly" | "custom";

function windowKind(id: string, label: string): WindowKind {
  if (id === "five-hour" || id === "daily" || id === "weekly") return id;
  const text = `${id} ${label}`.toLowerCase();
  if (/five|5\s*-?\s*hour|\b5h\b/.test(text)) return "five-hour";
  if (/week/.test(text)) return "weekly";
  if (/daily|\bday\b/.test(text)) return "daily";
  return "custom";
}

const PLAN_IDS = new Set([
  "free",
  "go",
  "plus",
  "pro",
  "max",
  "team",
  "business",
  "enterprise",
  "education",
  "edu",
]);

/**
 * The payload label is the plan label ("Claude Pro"). When its last
 * word is a plan the popover's normalizer knows, hand it over as a
 * plan so the card renders the plan chip; otherwise no plan is claimed.
 */
/**
 * Model-scoped windows arrive labelled in upstream's own convention
 * ("Weekly · Fable"). Recovering the model lets the popover's
 * normalizer re-render that exact label instead of a second,
 * indistinguishable "Weekly limit" bar.
 */
function modelFromLabel(kind: WindowKind, label: string): string | null {
  if (kind === "custom") return null;
  const separator = label.indexOf(" · ");
  if (separator < 0) return null;
  const suffix = label.slice(separator + 3).trim();
  return suffix.length > 0 ? suffix.toLowerCase() : null;
}

function planFor(
  def: ProviderDef,
  payloadLabel: string,
): { id: string; multiplier: null } | null {
  if (def.payloadId !== "claude-code") return null;
  const lastWord = payloadLabel.trim().split(/\s+/).pop()?.toLowerCase();
  return lastWord !== undefined && PLAN_IDS.has(lastWord)
    ? { id: lastWord, multiplier: null }
    : null;
}

function errorMeasurement(message: string): UsageMeasurement {
  return {
    accountKey: null,
    observedAt: null,
    usage: {
      status: "error",
      plan: null,
      accountEmail: null,
      planLabel: null,
      message,
    },
  };
}

/** Maps one provider of a parsed payload to a contract measurement. */
export function measurementForProvider(
  payload: QuotaPayload,
  resourceId: string,
): UsageMeasurement {
  const def = PROVIDERS.find((provider) => provider.resourceId === resourceId);
  if (def === undefined) throw new Error("Usage resource no longer exists.");
  const provider = payload.providers.find(
    (entry) => entry.payloadId === def.payloadId,
  );
  if (provider === undefined) {
    return errorMeasurement(
      payload.errors[0] ??
        "The Zendo server did not report this quota. It may still be collecting it.",
    );
  }
  return {
    accountKey: null,
    observedAt: payload.generatedAtMs,
    usage: {
      status: "ok",
      plan: planFor(def, provider.label),
      accountEmail: null,
      planLabel: null,
      windows: provider.windows.map((window) => {
        const kind = windowKind(window.id, window.label);
        return {
          kind,
          id: window.id,
          label: window.label,
          usedPercent: window.usedPercent,
          resetsAt: window.resetsAt,
          model: modelFromLabel(kind, window.label),
          cost: window.cost,
        };
      }),
      credits:
        provider.creditsDetail !== null
          ? { detail: provider.creditsDetail }
          : null,
    },
  };
}

export type FetchLike = (
  input: string,
  init?: {
    headers?: Record<string, string>;
    signal?: AbortSignal;
  },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const defaultFetch: FetchLike = (input, init) => fetch(input, init);

/**
 * The shared usage source. One aggregate endpoint serves all
 * resources, so a single payload fetch (cached briefly) backs all of
 * them; getResource only ever returns the resource asked for.
 */
export class WarRoomUsageSource {
  private cached: { payload: QuotaPayload; fetchedAt: number } | null = null;
  private pending: Promise<QuotaPayload> | null = null;
  private readonly lastGood = new Map<string, UsageMeasurement>();

  constructor(
    private readonly getConfig: () => WarRoomUsageConfig,
    private readonly fetchImpl: FetchLike = defaultFetch,
  ) {}

  listResources(): UsageResourceList {
    return listWarRoomUsageResources();
  }

  async getResource(input: {
    resourceId: string;
    refresh: boolean;
  }): Promise<UsageMeasurement> {
    const def = PROVIDERS.find(
      (provider) => provider.resourceId === input.resourceId,
    );
    if (def === undefined) throw new Error("Usage resource no longer exists.");
    if (this.getConfig().serviceUrl.trim().length === 0) {
      return {
        accountKey: null,
        observedAt: null,
        usage: {
          status: "error",
          plan: null,
          accountEmail: null,
          planLabel: null,
          message:
            "The usage service isn't configured. It isn't part of this repository, so this source stays off until you point it at a compatible service in the plugin's settings.",
        },
      };
    }
    let payload: QuotaPayload;
    try {
      payload = await this.load(input.refresh);
    } catch {
      const previous = this.lastGood.get(input.resourceId);
      return {
        accountKey: null,
        observedAt: previous?.observedAt ?? null,
        usage: {
          status: "error",
          plan: null,
          accountEmail: null,
          planLabel: null,
          message:
            "Could not reach the usage service on the Zendo server.",
        },
      };
    }
    const measurement = measurementForProvider(payload, input.resourceId);
    if (measurement.usage.status === "ok") {
      this.lastGood.set(input.resourceId, measurement);
    }
    return measurement;
  }

  private async load(refresh: boolean): Promise<QuotaPayload> {
    if (
      !refresh &&
      this.cached !== null &&
      Date.now() - this.cached.fetchedAt < PAYLOAD_CACHE_MS
    ) {
      return this.cached.payload;
    }
    if (this.pending !== null) return this.pending;
    const promise = (async (): Promise<QuotaPayload> => {
      const config = this.getConfig();
      const base = config.serviceUrl.trim().replace(/\/+$/, "");
      if (base.length === 0) throw new Error("Usage service URL is blank.");
      const response = await this.fetchImpl(`${base}/usage-quotas`, {
        headers: { Authorization: `Bearer ${config.token.trim()}` },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`Usage service answered HTTP ${response.status}.`);
      }
      const payload = parseUsageQuotasPayload(
        await response.json().catch(() => null),
      );
      if (payload === null) {
        throw new Error("Usage service sent back something unreadable.");
      }
      this.cached = { payload, fetchedAt: Date.now() };
      return payload;
    })();
    this.pending = promise;
    try {
      return await promise;
    } finally {
      if (this.pending === promise) this.pending = null;
    }
  }
}
