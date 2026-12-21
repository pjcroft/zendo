const NETWORK_ERROR_CODES: ReadonlySet<string> = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ECONNABORTED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EPIPE",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
]);

const TRANSPORT_MESSAGE_PATTERNS: readonly string[] = [
  "failed to fetch",
  "load failed",
  "networkerror",
  // The SDK wraps an ECONNREFUSED fetch failure into this plain Error
  // (gui/packages/sdk/src/http.ts, resolveResponse).
  "cannot connect to cloudroom server",
];

function errorRecord(error: unknown): Record<string, unknown> | null {
  return typeof error === "object" && error !== null
    ? (error as Record<string, unknown>)
    : null;
}

function hasNetworkCauseCode(error: unknown, depth: number): boolean {
  if (depth > 5) return false;
  const record = errorRecord(error);
  if (record === null) return false;
  if (typeof record.code === "string" && NETWORK_ERROR_CODES.has(record.code)) {
    return true;
  }
  const cause = record.cause;
  if (cause !== undefined && cause !== error) {
    return hasNetworkCauseCode(cause, depth + 1);
  }
  return false;
}

/**
 * War Room (Item 0, connection-drop resilience): whether the failure is a
 * transport failure — the request never got an answer from the server —
 * as opposed to an HTTP response the server actually sent. Fetch rejects
 * with a TypeError in browsers and undici, but not every transport
 * failure keeps that shape: the SDK re-wraps ECONNREFUSED into a plain
 * Error, WebKit's message differs from Chromium's, and a request that
 * hits the SDK's own deadline surfaces as RoomRequestTimeoutError. An
 * error carrying an HTTP status is never a transport failure here: the
 * server answered, and the status decides retryability instead.
 */
/** The SDK's own deadline expiring before the server answered. */
export function isRequestTimeoutError(error: unknown): boolean {
  const record = errorRecord(error);
  return (
    record !== null &&
    (record.name === "RoomRequestTimeoutError" || record.name === "TimeoutError")
  );
}

export function isTransportFailure(error: unknown): boolean {
  const record = errorRecord(error);
  if (record !== null && typeof record.status === "number") return false;
  if (error instanceof TypeError) return true;
  if (record === null) return false;
  if (isRequestTimeoutError(error)) return true;
  if (typeof record.message === "string") {
    const message = record.message.toLowerCase();
    if (
      TRANSPORT_MESSAGE_PATTERNS.some((pattern) => message.includes(pattern))
    ) {
      return true;
    }
  }
  return hasNetworkCauseCode(error, 0);
}

export async function retryTransient<T>(
  run: () => Promise<T>,
  attempts = 3,
  isRetryable: (error: unknown) => boolean = isTransientError,
  options?: { transportAttempts?: number; timeoutRetries?: number },
): Promise<T> {
  let timeoutRetriesUsed = 0;
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      // War Room tweak #27: a raw transport failure (a TypeError: the
      // fetch never reached the server) may ride a longer budget than
      // an HTTP error when the caller opts in. The caller's call must
      // be idempotent; riding out a brief local connection blip then
      // beats failing the user's action into "could not reach the
      // server" while the server is in fact up.
      // War Room (Item 0): the transport shape is isTransportFailure,
      // not just TypeError — the SDK's re-wrapped connection errors and
      // timeout errors ride the same budget.
      const budget =
        options?.transportAttempts !== undefined && isTransportFailure(error)
          ? Math.max(attempts, options.transportAttempts)
          : attempts;
      if (attempt >= budget || !isRetryable(error)) throw error;
      // War Room (F4): a request timeout gets at most
      // options.timeoutRetries retries, however large the transport
      // budget is. One timed-out attempt can take the SDK's full
      // deadline, so riding the whole budget on timeouts would hold
      // the caller (the composer, for a create) for minutes; a single
      // retry is enough to find or join the work the first attempt may
      // have landed server-side.
      if (
        options?.timeoutRetries !== undefined &&
        isRequestTimeoutError(error)
      ) {
        if (timeoutRetriesUsed >= options.timeoutRetries) throw error;
        timeoutRetriesUsed += 1;
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    }
  }
}

function isTransientError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") return false;
  const record = error as {
    code?: unknown;
    retryable?: unknown;
    status?: unknown;
  } | null;
  if (record?.retryable === false) return false;
  // The server already tried twice with a long timeout; a repeat would lock the composer for minutes (#1338).
  if (record?.code === "transcription_timeout") return false;
  const status = record?.status;
  // War Room (Item 0): with no HTTP status, a transport failure (see
  // isTransportFailure) is transient; any other status-less error is not.
  return typeof status === "number" ? status >= 502 : isTransportFailure(error);
}
