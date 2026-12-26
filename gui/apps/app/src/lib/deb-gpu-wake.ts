import { useAtom, useAtomValue } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { getDefaultStore } from "jotai";
import { createLocalStorageSyncStorage } from "./browser-storage";

// War Room tweak #7: wake-on-pick for deb-gpu.
//
// deb-gpu (192.168.2.121) sleeps when idle, but Paul's local models live
// on it: Qwen via llama.cpp (:8081, used through OpenCode) and Speaches
// Whisper (:8000, voice — tweak #4). A tiny wake service on the War Room
// server (warroom, :9860) sends the box's Wake-on-LAN packet and reports
// whether the model servers answer:
//
//   POST /wake    -> send the packet, start the server-side poll
//   GET  /status  -> { gpu: "up"|"waking"|"down", qwen, speaches }
//
// Both endpoints take the bearer token below. The config follows the
// tweak #4 pattern (app-local preference, defaults prefilled): the
// service URL + token describe this Mac's view of a LAN service. The
// token is Paul's own LAN secret, shipped as the default so both his
// Macs work out of the box; it also lives root-only on warroom at
// /etc/warroom/wake-token. Clearing the service URL disables
// wake-on-pick (and the voice auto-wake) entirely.

export const DEB_GPU_WAKE_STORAGE_KEY = "room.debGpuWake";

export const DEFAULT_DEB_GPU_WAKE_SERVICE_URL = "http://100.88.255.90:9860";
export const DEFAULT_DEB_GPU_WAKE_TOKEN =
  "a324b210b65db4e376b0f86d2c4df5b7d28e4ff224407991";

export interface DebGpuWakeConfig {
  serviceUrl: string;
  token: string;
}

export const DEFAULT_DEB_GPU_WAKE_CONFIG: DebGpuWakeConfig = {
  serviceUrl: DEFAULT_DEB_GPU_WAKE_SERVICE_URL,
  token: DEFAULT_DEB_GPU_WAKE_TOKEN,
};

export function parseDebGpuWakeConfig(
  storedValue: string | null,
  initialValue: DebGpuWakeConfig,
): DebGpuWakeConfig {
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

const debGpuWakeStorage = createLocalStorageSyncStorage<DebGpuWakeConfig>({
  parse: parseDebGpuWakeConfig,
  serialize: (value) => JSON.stringify(value),
});

const debGpuWakeAtom = atomWithStorage<DebGpuWakeConfig>(
  DEB_GPU_WAKE_STORAGE_KEY,
  DEFAULT_DEB_GPU_WAKE_CONFIG,
  debGpuWakeStorage,
  { getOnInit: true },
);

export function useDebGpuWakeConfig() {
  return useAtom(debGpuWakeAtom);
}

export function useDebGpuWakeConfigValue() {
  return useAtomValue(debGpuWakeAtom);
}

/**
 * The active wake config, or null when the service URL is blank
 * (wake-on-pick disabled). Read outside React via the default jotai
 * store, the same pattern the voice config uses.
 */
export function getDebGpuWakeConfig(): DebGpuWakeConfig | null {
  const config = getDefaultStore().get(debGpuWakeAtom);
  const serviceUrl = config.serviceUrl.trim().replace(/\/+$/, "");
  if (serviceUrl.length === 0) {
    return null;
  }
  return { serviceUrl, token: config.token.trim() };
}

export interface DebGpuStatus {
  gpu: "up" | "waking" | "down";
  qwen: boolean;
  speaches: boolean;
}

function parseDebGpuStatus(body: unknown): DebGpuStatus | null {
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
export async function fetchDebGpuStatus(
  config: DebGpuWakeConfig,
  signal?: AbortSignal,
): Promise<DebGpuStatus | null> {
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
    return parseDebGpuStatus(await response.json().catch(() => null));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onOuterAbort);
  }
}

/**
 * Asks the wake service to send deb-gpu's Wake-on-LAN packet. Returns
 * the service's status snapshot, or null when the service itself could
 * not be reached.
 */
export async function requestDebGpuWake(
  config: DebGpuWakeConfig,
  signal?: AbortSignal,
): Promise<DebGpuStatus | null> {
  try {
    const response = await fetch(`${config.serviceUrl}/wake`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.token}` },
      signal,
    });
    if (!response.ok) {
      return null;
    }
    return parseDebGpuStatus(await response.json().catch(() => null));
  } catch {
    return null;
  }
}

/**
 * Detection rule for "this pick runs on deb-gpu": OpenCode model ids
 * are `<provider>/<model>`, and Paul's deb-gpu providers in OpenCode
 * are named `deb-gpu-*` (`deb-gpu-qwen` today). OpenRouter models
 * (`openrouter/…`) and every other harness never match.
 */
export function isDebGpuModel(
  providerId: string,
  model: string | null | undefined,
): boolean {
  if (providerId !== "acp-opencode" || !model) {
    return false;
  }
  return model.split("/")[0]?.startsWith("deb-gpu") ?? false;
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
export const DEB_GPU_WAKE_TIMEOUT_MS = 150_000;
export const DEB_GPU_WAKE_POLL_MS = 3_000;

/**
 * Where a wait has got to, in the words the status actually supports.
 * "waking" means the box itself hasn't answered; "waiting-model" means
 * it has (the service calls it up) but the model server's health check
 * hasn't. That second one matters: a resumed box whose llama.cpp is
 * still reloading the model looks reachable to anything that only
 * opens a socket, and OpenCode would fail against it just the same.
 */
export type DebGpuWaitPhase = "checking" | "waking" | "waiting-model";

export type DebGpuWaitOutcome =
  | { ok: true }
  | { ok: false; reason: "timeout" | "unreachable" | "aborted" };

const phaseOf = (status: DebGpuStatus): DebGpuWaitPhase =>
  status.gpu === "up" ? "waiting-model" : "waking";

/**
 * Makes sure the requested server on deb-gpu is answering: one status
 * read first (a box that's already awake shouldn't get a wake packet,
 * and the common case shouldn't cost a round trip more than it needs),
 * then the packet, then a bounded poll of /status.
 *
 * The status is the wake service's live probe of llama.cpp's /health
 * on :8081 (or Speaches' on :8000), cached five seconds on warroom —
 * the model server answering, not a TCP socket opening. A wake service
 * that can't be reached at all fails fast as "unreachable", which is a
 * different sentence for Paul than a box that wouldn't wake: one is
 * warroom or the network, the other is deb-gpu.
 */
export async function ensureDebGpuAwake(
  config: DebGpuWakeConfig,
  target: "qwen" | "speaches",
  options: {
    timeoutMs: number;
    pollMs?: number;
    signal?: AbortSignal;
    onPhase?: (phase: DebGpuWaitPhase) => void;
  },
): Promise<DebGpuWaitOutcome> {
  const pollMs = options.pollMs ?? DEB_GPU_WAKE_POLL_MS;
  const deadline = Date.now() + options.timeoutMs;
  const aborted = () => options.signal?.aborted === true;
  options.onPhase?.("checking");
  const first = await fetchDebGpuStatus(config, options.signal);
  if (aborted()) return { ok: false, reason: "aborted" };
  if (first?.[target]) return { ok: true };
  const wakeResult = await requestDebGpuWake(config, options.signal);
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
    const status = await fetchDebGpuStatus(config, options.signal);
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
export async function wakeDebGpuAndWaitFor(
  config: DebGpuWakeConfig,
  target: "qwen" | "speaches",
  options: {
    timeoutMs: number;
    pollMs?: number;
    signal?: AbortSignal;
  },
): Promise<boolean> {
  return (await ensureDebGpuAwake(config, target, options)).ok;
}
