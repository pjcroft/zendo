import { fetchWithAppSurface } from "./app-surface";

// Build 77: "Refresh model lists" in the model picker's footer.
//
// Paul (2026-12-21): "definitely need an update button or something",
// "and antigravity" — one button that makes the Core re-probe every
// harness's model list and then says, per harness, what it found.
//
// The Core route is `POST /v1/catalog/refresh`. The GUI reaches it the
// way it reaches every Core route: renderer → this app's server
// (`POST /api/v1/cloudroom/warroom/catalog-refresh` in the server's
// cloudroom routes, which forwards to the Core) — and, in cloud-only
// mode, the cloud server in `cloud/cloud-server.ts` intercepts that
// same path and bypasses its two catalogue caches (the 60-second
// catalogue cache and the 30-second saved-response reuse) before
// answering, so a refresh can never be served the old list.
//
// CORE RESPONSE SHAPE (confirmed against the Core half of build 77,
// core commit 99f42930 — `Manager::refresh_catalog`; the route answers
// 202 with this body):
//
//   {
//     "version": 1,
//     "refreshed_at": 1766445600000,
//     "claude_version": { "state": "waiting", "installed": "2.0.0",
//                         "target": "2.1.0", "error": null },
//     "harnesses": {
//       "claude":      { "models": 17, "at": 1766445600000,
//                        "version": { …same snapshot… } },
//       "codex":       { "models": 9,  "at": 1766445600000 },
//       "opencode":    { "models": 42, "at": 1766445600000 },
//       "pi":          { "models": 321, "at": 1766445600000,
//                        "source": "openrouter" },
//       "openrouter":  { …the pi entry again, under its other name… },
//       "antigravity": { "models": 12, "at": 1766445600000,
//                        "saved_models_at": 1765927200000,
//                        "saved_models_age_ms": 518400000 }
//     }
//   }
//
// A failed harness carries "error": "<message>" (and "stale": true
// when its previous list was kept — the picker keeps showing it).
// Pi's entry carries "stale": true when the OpenRouter fetch failed
// and the Core served its last good catalogue. Claude's version
// "state" is the version sync's own vocabulary — "current",
// "waiting" (an update is held for an idle window), "updating",
// "failed", "unknown". Antigravity's saved-list stamp is
// "saved_models_at" (epoch ms, or null when there is no saved file)
// with "saved_models_age_ms" alongside it.
//
// The parser below is still deliberately tolerant of the spellings
// an older or relayed answer might use (camelCase variants, "models"
// as the array itself, ISO timestamps, the harness map without its
// "harnesses" wrapper), and unknown fields are ignored.

export interface CatalogRefreshHarness {
  /** Picker provider id: "claude-code" | "codex" | "acp-opencode" | "pi" | "acp-antigravity". */
  id: string;
  label: string;
  /** Models the refresh found, or null when the Core didn't say. */
  models: number | null;
  /** When the Core refreshed this harness (epoch ms), or null. */
  at: number | null;
  /** The harness's own failure, when it failed; its old list stays. */
  error: string | null;
  /** The Core kept (or served) the previous list rather than a fresh one. */
  stale: boolean;
  /** Claude only: the version sync's state, when the Core reports it. */
  claudeVersion: {
    state: string | null;
    installed: string | null;
    target: string | null;
    updateAvailable: boolean;
  } | null;
  /** Antigravity only: when the saved sign-in list was last written (epoch ms), or null. */
  antigravitySavedListAt: number | null;
}

export interface CatalogRefreshReport {
  harnesses: CatalogRefreshHarness[];
  /** When the refresh answered (epoch ms), for relative times. */
  receivedAt: number;
}

const HARNESS_KEYS: {
  keys: readonly string[];
  id: string;
  label: string;
}[] = [
  { keys: ["claude", "claude-code", "claude_code"], id: "claude-code", label: "Claude Code" },
  { keys: ["codex"], id: "codex", label: "Codex" },
  { keys: ["opencode", "acp-opencode"], id: "acp-opencode", label: "OpenCode" },
  { keys: ["pi", "openrouter", "pi-openrouter", "pi/openrouter"], id: "pi", label: "Pi" },
  { keys: ["antigravity", "acp-antigravity"], id: "acp-antigravity", label: "Antigravity" },
];

const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

/** Epoch ms from a number (s or ms), an ISO string, or nothing usable. */
function epochMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    // Epoch seconds are ~1.7e9; epoch ms are ~1.7e12.
    return value < 1e11 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) return epochMs(numeric);
  }
  return null;
}

function modelCount(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0)
    return Math.round(value);
  if (Array.isArray(value)) return value.length;
  return null;
}

function parseClaudeVersion(
  entry: Record<string, unknown>,
  topLevel: Record<string, unknown>,
): CatalogRefreshHarness["claudeVersion"] {
  const nested = object(entry.version ?? entry.claudeVersion);
  const top = object(topLevel.claudeVersion ?? topLevel.claude_version);
  const source = Object.keys(nested).length > 0 ? nested : top;
  const flat = Object.keys(source).length > 0 ? source : entry;
  const state =
    text(flat.state) ?? text(flat.versionState) ?? text(entry.versionState);
  const installed =
    text(flat.installed) ??
    text(flat.installedVersion) ??
    text(entry.installedVersion);
  const target =
    text(flat.target) ?? text(flat.latest) ?? text(flat.latestVersion) ??
    text(entry.latestVersion);
  const updateAvailable =
    flat.updateAvailable === true ||
    flat.update_available === true ||
    entry.updateAvailable === true ||
    state === "waiting" ||
    state === "updating";
  if (
    state === null &&
    installed === null &&
    target === null &&
    !updateAvailable &&
    Object.keys(source).length === 0 &&
    entry.versionState === undefined &&
    entry.updateAvailable === undefined
  ) {
    return null;
  }
  return { state, installed, target, updateAvailable };
}

function parseAntigravitySavedListAt(
  entry: Record<string, unknown>,
  now: number,
): number | null {
  const at = epochMs(
    entry.saved_models_at ??
      entry.savedListAt ??
      entry.saved_list_at ??
      entry.savedListModifiedAt ??
      entry.signInListAt ??
      entry.savedAt,
  );
  if (at !== null) return at;
  const age =
    entry.saved_models_age_ms ??
    entry.savedListAgeMs ??
    entry.saved_list_age_ms ??
    entry.savedAgeMs;
  if (typeof age === "number" && Number.isFinite(age) && age >= 0)
    return now - age;
  return null;
}

/** Pure: the Core's refresh answer (any of the tolerated shapes) to the
 *  report the picker footer renders. Harnesses the Core didn't mention
 *  are simply absent — the report only claims what the Core said. */
export function parseCatalogRefreshReport(
  body: unknown,
  now = Date.now(),
): CatalogRefreshReport {
  const root = object(body);
  const map = Object.keys(object(root.harnesses)).length > 0
    ? object(root.harnesses)
    : root;
  const harnesses: CatalogRefreshHarness[] = [];
  for (const spec of HARNESS_KEYS) {
    const raw = spec.keys
      .map((key) => map[key])
      .find((value) => value !== undefined);
    if (raw === undefined) continue;
    const entry = object(raw);
    harnesses.push({
      id: spec.id,
      label: spec.label,
      models: modelCount(entry.models ?? entry.count ?? entry.modelCount),
      at: epochMs(entry.at ?? entry.refreshedAt ?? entry.fetchedAt ?? entry.checkedAt),
      error: text(entry.error),
      stale: entry.stale === true,
      claudeVersion:
        spec.id === "claude-code" ? parseClaudeVersion(entry, root) : null,
      antigravitySavedListAt:
        spec.id === "acp-antigravity"
          ? parseAntigravitySavedListAt(entry, now)
          : null,
    });
  }
  return { harnesses, receivedAt: now };
}

/** "just now", "5 min ago", "2 h ago", or a plain date past a day. */
export function catalogRefreshWhen(at: number | null, now: number): string {
  if (at === null) return "just now";
  const ageMs = Math.max(0, now - at);
  if (ageMs < 60_000) return "just now";
  if (ageMs < 60 * 60_000) return `${Math.floor(ageMs / 60_000)} min ago`;
  if (ageMs < 24 * 60 * 60_000) return `${Math.floor(ageMs / (60 * 60_000))} h ago`;
  return new Date(at).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

/**
 * One report line per harness. Honest by construction:
 * - a failed harness names its error (its old list stays in the picker);
 * - Pi's count is the whole OpenRouter catalogue — the line says the
 *   picker still shows only Paul's ticked models;
 * - Antigravity's line is two-part: the CLI half was checked now, the
 *   saved sign-in half only changes when he signs in again;
 * - Claude's line carries the version state when an update is waiting.
 */
export function catalogRefreshLine(
  harness: CatalogRefreshHarness,
  now: number,
): string {
  const { label } = harness;
  if (harness.error) return `${label} — couldn't refresh: ${harness.error}`;
  const when = catalogRefreshWhen(harness.at, now);
  const count =
    harness.models === null
      ? null
      : `${harness.models} model${harness.models === 1 ? "" : "s"}`;
  if (harness.id === "pi") {
    return [
      // "stale" from the Core means the fetch failed and this is the
      // last good catalogue — the line says so rather than claiming
      // a refresh that didn't happen.
      harness.stale
        ? `${label} — refresh failed, showing the last good catalogue`
        : `${label} — catalogue refreshed`,
      ...(harness.models !== null
        ? [`${harness.models} available`]
        : []),
      when,
      "the picker still shows only your ticked models",
    ].join(" · ");
  }
  if (harness.id === "acp-antigravity") {
    const cli = `CLI checked ${when}`;
    const savedAt = harness.antigravitySavedListAt;
    const saved =
      savedAt === null
        ? "sign-in list date unknown"
        : now - savedAt < 60_000
          ? "sign-in list from just now"
          : `sign-in list from ${new Date(savedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
    return [
      `${label} — ${count ?? "models checked"}`,
      cli,
      `${saved} — sign in again to refresh that half`,
    ].join(" · ");
  }
  const parts = [`${label} — ${count ?? "refreshed"}`, when];
  if (harness.id === "claude-code" && harness.claudeVersion?.updateAvailable) {
    const { installed, target } = harness.claudeVersion;
    parts.push(
      installed && target
        ? `update waiting (${installed} → ${target})`
        : "update waiting",
    );
  }
  return parts.join(" · ");
}

/** The picker's refresh call. Throws on a failed request; a per-harness
 *  failure inside a successful answer is data, not a throw. */
export async function refreshModelCatalogs(
  signal?: AbortSignal,
): Promise<CatalogRefreshReport> {
  const response = await fetchWithAppSurface(
    "/api/v1/cloudroom/warroom/catalog-refresh",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      ...(signal ? { signal } : {}),
    },
  );
  if (!response.ok) {
    throw new Error(`catalogue refresh failed: ${response.status}`);
  }
  return parseCatalogRefreshReport(await response.json().catch(() => null));
}
