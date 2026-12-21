import { useAtom, useAtomValue } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { getDefaultStore } from "jotai";
import { createLocalStorageSyncStorage } from "./browser-storage";

// War Room tweak #7: wake-on-pick for gpu-box.
//
// A separate GPU box sleeps when idle, but the local models live
// on it: Qwen via llama.cpp (used through OpenCode) and a Speaches
// Whisper server (voice — tweak #4). A tiny wake service on the
// Zendo server sends the box's Wake-on-LAN packet and reports
// whether the model servers answer:
//
//   POST /wake    -> send the packet, start the server-side poll
//   GET  /status  -> { gpu: "up"|"waking"|"down", qwen, speaches }
//
// Both endpoints take a bearer token. The config is an app-local
// preference and it ships EMPTY: the wake service itself isn't part
// of this repository (see the README), so wake-on-pick defaults to
// off. Someone who runs a compatible service fills in its URL and
// token in Settings. A blank service URL disables wake-on-pick (and
// the voice auto-wake) entirely — the composer's gate simply never
// blocks on it.

export const GPU_BOX_WAKE_STORAGE_KEY = "room.gpuBoxWake";

export const DEFAULT_GPU_BOX_WAKE_SERVICE_URL = "";
export const DEFAULT_GPU_BOX_WAKE_TOKEN = "";

export interface GpuBoxWakeConfig {
  serviceUrl: string;
  token: string;
}

export const DEFAULT_GPU_BOX_WAKE_CONFIG: GpuBoxWakeConfig = {
  serviceUrl: DEFAULT_GPU_BOX_WAKE_SERVICE_URL,
  token: DEFAULT_GPU_BOX_WAKE_TOKEN,
};

export function parseGpuBoxWakeConfig(
  storedValue: string | null,
  initialValue: GpuBoxWakeConfig,
): GpuBoxWakeConfig {
  if (storedValue === null) {
    return initialValue;
  }
  try {
    const parsed: unknown = JSON.parse(storedValue);
    if (typeof parsed !== "object" || parsed === null) {
      return initialValue;
    }
    const { serviceUrl, token } = parsed as {
      serviceUrl?: unknown;
      token?: unknown;
    };
    return {
      serviceUrl: typeof serviceUrl === "string" ? serviceUrl : "",
      token: typeof token === "string" ? token : "",
    };
  } catch {
    return initialValue;
  }
}

const gpuBoxWakeStorage = createLocalStorageSyncStorage<GpuBoxWakeConfig>({
  parse: parseGpuBoxWakeConfig,
  serialize: (value) => JSON.stringify(value),
});

const gpuBoxWakeAtom = atomWithStorage<GpuBoxWakeConfig>(
  GPU_BOX_WAKE_STORAGE_KEY,
  DEFAULT_GPU_BOX_WAKE_CONFIG,
  gpuBoxWakeStorage,
  { getOnInit: true },
);

export function useGpuBoxWakeConfig() {
  return useAtom(gpuBoxWakeAtom);
}

export function useGpuBoxWakeConfigValue() {
  return useAtomValue(gpuBoxWakeAtom);
}

/**
 * The active wake config, or null when the service URL is blank
 * (wake-on-pick disabled). Read outside React via the default jotai
 * store, the same pattern the voice config uses.
 */
export function getGpuBoxWakeConfig(): GpuBoxWakeConfig | null {
  const config = getDefaultStore().get(gpuBoxWakeAtom);
  const serviceUrl = config.serviceUrl.trim().replace(/\/+$/, "");
  if (serviceUrl.length === 0) {
    return null;
  }
  return { serviceUrl, token: config.token.trim() };
}

export interface GpuBoxStatus {
  gpu: "up" | "waking" | "down";
  qwen: boolean;
  speaches: boolean;
}

function parseGpuBoxStatus(body: unknown): GpuBoxStatus | null {
  if (typeof body !== "object" || body === null) {
    return null;
  }
  const { gpu, qwen, speaches } = body as {
    gpu?: unknown;
    qwen?: unknown;
    speaches?: unknown;
  };
  if (gpu !== "up" && gpu !== "waking" && gpu !== "down") {
    return null;
  }
  return {
    gpu,
    qwen: qwen === true,
    speaches: speaches === true,
  };
}

const STATUS_FETCH_TIMEOUT_MS = 4_000;

/**
 * One status read. Returns null on any failure (service unreachable,
 * bad answer) — callers treat null as "unknown", never as "up".
 */
export async function fetchGpuBoxStatus(
  config: GpuBoxWakeConfig,
  signal?: AbortSignal,
): Promise<GpuBoxStatus | null> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    STATUS_FETCH_TIMEOUT_MS,
  );
  const onOuterAbort = () => controller.abort();
  signal?.addEventListener("abort", onOuterAbort);
  try {
    const response = await fetch(`${config.serviceUrl}/status`, {
      method: "GET",
      headers: { Authorization: `Bearer ${config.token}` },
      signal: controller.signal,
    });
    if (!response.ok) {
      return null;
    }
    return parseGpuBoxStatus(await response.json().catch(() => null));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onOuterAbort);
  }
}

/**
 * Asks the wake service to send gpu-box's Wake-on-LAN packet. Returns
 * the service's status snapshot, or null when the service itself could
 * not be reached.
 */
export async function requestGpuBoxWake(
  config: GpuBoxWakeConfig,
  signal?: AbortSignal,
): Promise<GpuBoxStatus | null> {
  try {
    const response = await fetch(`${config.serviceUrl}/wake`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.token}` },
      signal,
    });
    if (!response.ok) {
      return null;
    }
    return parseGpuBoxStatus(await response.json().catch(() => null));
  } catch {
    return null;
  }
}

/**
 * Detection rule for "this pick runs on gpu-box": OpenCode model ids
 * are `<provider>/<model>`, and Paul's gpu-box providers in OpenCode
 * are named `gpu-box-*` (`gpu-box-qwen` today). OpenRouter models
 * (`openrouter/…`) and every other harness never match.
 */
export function isGpuBoxModel(
  providerId: string,
  model: string | null | undefined,
): boolean {
  if (providerId !== "acp-opencode" || !model) {
    return false;
  }
  return model.split("/")[0]?.startsWith("gpu-box") ?? false;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done);
  });
}

/**
 * How long a wake gets before Paul is offered a choice instead of a
 * spinner. The composer's gate has used 150 s since tweak #7 — resume
 * plus llama.cpp answering its health check again fits well inside it,
 * and a box that hasn't answered by then isn't merely slow.
 */
export const GPU_BOX_WAKE_TIMEOUT_MS = 150_000;
export const GPU_BOX_WAKE_POLL_MS = 3_000;

/**
 * Where a wait has got to, in the words the status actually supports.
 * "waking" means the box itself hasn't answered; "waiting-model" means
 * it has (the service calls it up) but the model server's health check
 * hasn't. That second one matters: a resumed box whose llama.cpp is
 * still reloading the model looks reachable to anything that only
 * opens a socket, and OpenCode would fail against it just the same.
 */
export type GpuBoxWaitPhase = "checking" | "waking" | "waiting-model";

export type GpuBoxWaitOutcome =
  | { ok: true }
  | { ok: false; reason: "timeout" | "unreachable" | "aborted" };

const phaseOf = (status: GpuBoxStatus): GpuBoxWaitPhase =>
  status.gpu === "up" ? "waiting-model" : "waking";

/**
 * Makes sure the requested server on gpu-box is answering: one status
 * read first (a box that's already awake shouldn't get a wake packet,
 * and the common case shouldn't cost a round trip more than it needs),
 * then the packet, then a bounded poll of /status.
 *
 * The status is the wake service's live probe of llama.cpp's /health
 * on :8081 (or Speaches' on :8000), cached five seconds on the server —
 * the model server answering, not a TCP socket opening. A wake service
 * that can't be reached at all fails fast as "unreachable", which is a
 * different sentence for Paul than a box that wouldn't wake: one is
 * the server or the network, the other is gpu-box.
 */
export async function ensureGpuBoxAwake(
  config: GpuBoxWakeConfig,
  target: "qwen" | "speaches",
  options: {
    timeoutMs: number;
    pollMs?: number;
    signal?: AbortSignal;
    onPhase?: (phase: GpuBoxWaitPhase) => void;
  },
): Promise<GpuBoxWaitOutcome> {
  const pollMs = options.pollMs ?? GPU_BOX_WAKE_POLL_MS;
  const deadline = Date.now() + options.timeoutMs;
  const aborted = () => options.signal?.aborted === true;
  options.onPhase?.("checking");
  const first = await fetchGpuBoxStatus(config, options.signal);
  if (aborted()) return { ok: false, reason: "aborted" };
  if (first?.[target]) return { ok: true };
  const wakeResult = await requestGpuBoxWake(config, options.signal);
  if (aborted()) return { ok: false, reason: "aborted" };
  if (wakeResult?.[target]) return { ok: true };
  if (wakeResult === null && first === null) {
    // Neither call reached the service. Polling a dead endpoint for the
    // full window would only dress a network problem up as a slow box.
    return { ok: false, reason: "unreachable" };
  }
  const known = wakeResult ?? first;
  if (known) options.onPhase?.(phaseOf(known));
  while (Date.now() < deadline) {
    await sleep(Math.min(pollMs, Math.max(0, deadline - Date.now())), options.signal);
    if (aborted()) return { ok: false, reason: "aborted" };
    const status = await fetchGpuBoxStatus(config, options.signal);
    if (aborted()) return { ok: false, reason: "aborted" };
    if (status?.[target]) return { ok: true };
    if (status) options.onPhase?.(phaseOf(status));
    // A status read that fails mid-wait isn't proof of anything — the
    // service answered a moment ago, so the poll simply tries again
    // until the window runs out.
  }
  return { ok: false, reason: "timeout" };
}

/**
 * Sends the wake packet, then polls /status until the requested server
 * answers. Resolves true when it does, false on timeout or abort.
 * A service that cannot be reached at all fails fast instead of
 * polling a dead endpoint for the full window.
 */
export async function wakeGpuBoxAndWaitFor(
  config: GpuBoxWakeConfig,
  target: "qwen" | "speaches",
  options: {
    timeoutMs: number;
    pollMs?: number;
    signal?: AbortSignal;
  },
): Promise<boolean> {
  return (await ensureGpuBoxAwake(config, target, options)).ok;
}
