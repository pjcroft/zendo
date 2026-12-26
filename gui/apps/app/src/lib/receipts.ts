import { useAtom, useAtomValue } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { getDefaultStore } from "jotai";
import { createLocalStorageSyncStorage } from "./browser-storage";

// War Room Receipts: a plain-language receipt per thread — harness +
// actual model per turn, duration, folders touched (NAS grants
// named), every file changed with a diff summary, commands run, and
// provider-reported cost where the provider reported one.
//
// Receipts are generated on the War Room server by the
// warroom-receipts service (it polls the Core, writes the receipt
// markdown into the thread's workspace under .warroom/receipts/, and
// mirrors it to ~/receipts on the server, which the nightly backup
// covers). This lib is only the client: config + fetch/generate.
//
// The config follows the tweak #4/#7 pattern (app-local preference,
// defaults prefilled): the service URL + token describe this Mac's
// view of a LAN service. The token is Paul's own LAN secret, shipped
// as the default so both his Macs work out of the box; it also lives
// root-only on warroom at /etc/warroom/receipts-token. Clearing the
// service URL disables the Receipt button's service calls.

export const RECEIPTS_STORAGE_KEY = "room.receiptsService";

export const DEFAULT_RECEIPTS_SERVICE_URL = "http://100.88.255.90:9861";
// The pre-#16 default. A saved copy of this exact LAN URL made Receipts
// fail away from home (2026-12-16 hotel), so parsing migrates it to the
// tailnet default. Blank (disabled) and custom URLs are preserved.
export const LEGACY_RECEIPTS_SERVICE_URL = "http://192.168.2.123:9861";
export const DEFAULT_RECEIPTS_TOKEN =
  "d960d0544a58a350e23c45e2a493b7d6fed39b58a8197b81";

export interface ReceiptsConfig {
  serviceUrl: string;
  token: string;
}

export const DEFAULT_RECEIPTS_CONFIG: ReceiptsConfig = {
  serviceUrl: DEFAULT_RECEIPTS_SERVICE_URL,
  token: DEFAULT_RECEIPTS_TOKEN,
};

export function parseReceiptsConfig(
  storedValue: string | null,
  initialValue: ReceiptsConfig,
): ReceiptsConfig {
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
    const storedUrl = typeof serviceUrl === "string" ? serviceUrl : "";
    return {
      serviceUrl:
        storedUrl.trim().replace(/\/+$/, "") === LEGACY_RECEIPTS_SERVICE_URL
          ? DEFAULT_RECEIPTS_SERVICE_URL
          : storedUrl,
      token: typeof token === "string" ? token : "",
    };
  } catch {
    return initialValue;
  }
}

const receiptsStorage = createLocalStorageSyncStorage<ReceiptsConfig>({
  parse: parseReceiptsConfig,
  serialize: (value) => JSON.stringify(value),
});

const receiptsAtom = atomWithStorage<ReceiptsConfig>(
  RECEIPTS_STORAGE_KEY,
  DEFAULT_RECEIPTS_CONFIG,
  receiptsStorage,
  { getOnInit: true },
);

export function useReceiptsConfig() {
  return useAtom(receiptsAtom);
}

export function useReceiptsConfigValue() {
  return useAtomValue(receiptsAtom);
}

/**
 * The active receipts config, or null when the service URL is blank
 * (Receipts service calls disabled). Read outside React via the
 * default jotai store, the same pattern the wake config uses.
 */
export function getReceiptsConfig(): ReceiptsConfig | null {
  const config = getDefaultStore().get(receiptsAtom);
  const serviceUrl = config.serviceUrl.trim().replace(/\/+$/, "");
  if (serviceUrl.length === 0) {
    return null;
  }
  return { serviceUrl, token: config.token.trim() };
}

export interface ThreadReceipt {
  markdown: string;
  path: string | null;
  mirrorPath: string | null;
  generatedAtMs: number | null;
  hasFileChanges: boolean;
}

function parseReceiptBody(body: unknown): ThreadReceipt | null {
  if (typeof body !== "object" || body === null) {
    return null;
  }
  const b = body as {
    markdown?: unknown;
    path?: unknown;
    mirror_path?: unknown;
    generated_at_ms?: unknown;
    has_file_changes?: unknown;
  };
  if (typeof b.markdown !== "string") {
    return null;
  }
  return {
    markdown: b.markdown,
    path: typeof b.path === "string" ? b.path : null,
    mirrorPath: typeof b.mirror_path === "string" ? b.mirror_path : null,
    generatedAtMs:
      typeof b.generated_at_ms === "number" ? b.generated_at_ms : null,
    hasFileChanges: b.has_file_changes === true,
  };
}

export type FetchReceiptResult =
  | { status: "ok"; receipt: ThreadReceipt }
  | { status: "none" }
  | { status: "error"; message: string };

const FETCH_TIMEOUT_MS = 15_000;

async function receiptsFetch(
  config: ReceiptsConfig,
  path: string,
  method: "GET" | "POST",
  signal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const onOuterAbort = () => controller.abort();
  signal?.addEventListener("abort", onOuterAbort);
  try {
    return await fetch(`${config.serviceUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${config.token}` },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onOuterAbort);
  }
}

/**
 * Reads the thread's receipt from the service. `none` means the
 * service answered that no receipt exists yet (the thread changed no
 * files and nobody asked for one) — distinct from a fetch failure.
 */
export async function fetchThreadReceipt(
  config: ReceiptsConfig,
  sessionId: string,
  signal?: AbortSignal,
): Promise<FetchReceiptResult> {
  let response: Response;
  try {
    response = await receiptsFetch(
      config,
      `/receipts/${encodeURIComponent(sessionId)}`,
      "GET",
      signal,
    );
  } catch {
    return {
      status: "error",
      message:
        "Couldn't reach the receipts service on your server. Check it's running (warroom-receipts on the Zendo server) and that the service URL in Settings is right.",
    };
  }
  if (response.status === 404) {
    return { status: "none" };
  }
  if (!response.ok) {
    return {
      status: "error",
      message: `The receipts service answered with an error (HTTP ${response.status}).`,
    };
  }
  const receipt = parseReceiptBody(await response.json().catch(() => null));
  if (!receipt) {
    return {
      status: "error",
      message: "The receipts service sent back something unreadable.",
    };
  }
  return { status: "ok", receipt };
}

/** Forces the service to (re)generate the thread's receipt now. */
export async function generateThreadReceipt(
  config: ReceiptsConfig,
  sessionId: string,
  signal?: AbortSignal,
): Promise<FetchReceiptResult> {
  let response: Response;
  try {
    response = await receiptsFetch(
      config,
      `/receipts/${encodeURIComponent(sessionId)}/generate`,
      "POST",
      signal,
    );
  } catch {
    return {
      status: "error",
      message:
        "Couldn't reach the receipts service on your server. Check it's running (warroom-receipts on the Zendo server) and that the service URL in Settings is right.",
    };
  }
  if (response.status === 404) {
    return {
      status: "error",
      message: "The receipts service doesn't know this thread's server session.",
    };
  }
  if (!response.ok) {
    return {
      status: "error",
      message: `The receipts service answered with an error (HTTP ${response.status}).`,
    };
  }
  const receipt = parseReceiptBody(await response.json().catch(() => null));
  if (!receipt) {
    return {
      status: "error",
      message: "The receipts service sent back something unreadable.",
    };
  }
  return { status: "ok", receipt };
}
