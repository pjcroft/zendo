import { extractErrorMessage, toRecord } from "@cloudroom/core-ui";
import { RoomHttpError } from "@cloudroom/sdk/browser";
import { appToast } from "@/components/ui/app-toast";
import { HttpError } from "./api";
import { plainErrorMessage } from "./plain-error";
import {
  describeLifecycleError,
  formatLifecycleErrorDescription,
  type LifecycleErrorOperation,
} from "./lifecycle-errors";

const HTTP_STATUS_PREFIX_PATTERN = /^HTTP \d{3}:\s*/u;
const NETWORK_TRANSPORT_ERROR_MESSAGE =
  "Could not reach the server. Check that it is running and try again.";
const UPLOAD_INTERRUPTED_MESSAGE = "Upload interrupted. Try again.";
const GENERIC_REQUEST_FAILED_MESSAGE = "Request failed";
const TRAILING_PERIOD_PATTERN = /\.$/u;

interface MutationErrorMessageOptions {
  error: unknown;
  fallbackMessage: string;
  lifecycleOperation?: LifecycleErrorOperation | undefined;
}

interface MutationErrorMeta {
  errorMessage?: string;
  lifecycleOperation?: LifecycleErrorOperation;
  showErrorToast?: boolean;
}

type MutationErrorMetaInput = Readonly<Record<string, unknown>> | undefined;

function normalizeMessage(message: string): string {
  return message.replace(/\s+/g, " ").trim();
}

function stripHttpStatusPrefix(message: string): string {
  return message.replace(HTTP_STATUS_PREFIX_PATTERN, "");
}

export function isAbortLikeError(error: unknown): boolean {
  return toRecord(error)?.name === "AbortError";
}

// Refusals that come before anything is saved. 408, 409 and 429 can follow a save
// (409 `cloudroom_command_failed`), so they are not here.
const PRE_SAVE_REJECTION_STATUSES = new Set([400, 401, 403, 404, 413, 415, 422]);

/** The server answered and refused before saving, so the request did not land. */
export function isDefiniteRejection(error: unknown): boolean {
  return (
    (error instanceof HttpError || error instanceof RoomHttpError) &&
    PRE_SAVE_REJECTION_STATUSES.has(error.status)
  );
}

export interface CloudReceiptFailure {
  state: "failed" | "unknown" | "unknown_after_restart";
  error?: string;
}

const CLOUD_RECEIPT_FAILURE_STATES: ReadonlySet<string> = new Set([
  "failed",
  "unknown",
  "unknown_after_restart",
]);

/**
 * A Cloud prompt the core took but whose turn then failed or was lost mid-flight: the receipt's
 * settled state and the core's own error text, when the server sent them in the error details.
 * Anything else (a refusal, a network drop, an older server) is not a receipt failure.
 */
export function cloudReceiptFailure(error: unknown): CloudReceiptFailure | undefined {
  if (!(error instanceof HttpError || error instanceof RoomHttpError)) return undefined;
  if (error.code !== "cloudroom_command_failed") return undefined;
  const details = toRecord(toRecord(error.body)?.details);
  const state = details?.state;
  if (typeof state !== "string" || !CLOUD_RECEIPT_FAILURE_STATES.has(state)) return undefined;
  const text =
    typeof details?.error === "string" && details.error.trim()
      ? details.error.trim()
      : undefined;
  return {
    state: state as CloudReceiptFailure["state"],
    ...(text ? { error: text } : {}),
  };
}

export function isNetworkTransportError(error: unknown): boolean {
  if (
    error instanceof HttpError ||
    error instanceof RoomHttpError ||
    isAbortLikeError(error)
  ) {
    return false;
  }

  const record = toRecord(error);
  if (!record || typeof record.message !== "string") {
    return false;
  }

  const normalizedMessage = normalizeMessage(record.message).toLowerCase();
  return (
    normalizedMessage.includes("failed to fetch") ||
    normalizedMessage.includes("load failed") ||
    normalizedMessage.includes("networkerror")
  );
}

function toLifecycleErrorOperation(
  value: unknown,
): LifecycleErrorOperation | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  switch (value) {
    case "archive_thread":
    case "commit":
    case "create_thread":
    case "edit_message":
    case "load_diff":
    case "load_git_status":
    case "load_thread_storage":
    case "open_terminal":
    case "queue_message":
    case "reorder_queued_message":
    case "resolve_interaction":
    case "send_message":
    case "send_queued_message":
    case "stop_thread":
    case "update_queued_message":
    case "update_merge_base":
      return value;
    default:
      return undefined;
  }
}

function getHttpErrorMessage(error: HttpError | RoomHttpError): string | null {
  const bodyMessage = extractErrorMessage(error.body);
  if (bodyMessage) {
    return normalizeMessage(bodyMessage);
  }

  const strippedMessage = stripHttpStatusPrefix(
    normalizeMessage(error.message),
  );
  return strippedMessage.length > 0 ? strippedMessage : null;
}

/**
 * Sign-in failures, in plain words. A provider behind the server answering
 * 401 reaches the app as a 502 `ai_service_auth_required` carrying the
 * provider's raw text ("Codex auth file not found at …"), and a bare 401
 * says only "Unauthorized" — neither tells the user the one thing to do.
 * Keyed off the error code, not the status alone: plenty of 403s aren't
 * sign-in at all (thread access, a human-click requirement), and calling
 * those a sign-in problem would be its own mislabel. The server names the
 * service in `details.serviceId` when it knows it; guidance the server
 * already wrote well (the voice-transcription sign-in message) stays.
 */
const AUTH_ERROR_CODES = new Set([
  "ai_service_auth_required",
  "auth_required",
  "authentication_failed",
  "desktop_signed_out",
  "inactive_session",
  "unauthorized",
]);
const AUTH_SERVICE_NAMES: Record<string, string> = {
  codex: "Codex",
  "claude-code": "Claude Code",
};
const ACTIONABLE_AUTH_MESSAGE = /\bsign in\b|\blog in\b|\bconnect\b[^.]*\bsettings\b/iu;
/** A 401 that says nothing else. One with a real message (a plugin token, say) keeps it. */
const BARE_AUTH_MESSAGE =
  /^(?:unauthorized|authentication failed|not authenticated|session is not active|request failed)\.?$/iu;

function getAuthErrorMessage(
  error: HttpError | RoomHttpError,
): string | null {
  const body = toRecord(error.body);
  const code =
    error.code ?? (typeof body?.code === "string" ? body.code : null);
  const message = getHttpErrorMessage(error);
  if (
    !AUTH_ERROR_CODES.has(code ?? "") &&
    !(
      error.status === 401 &&
      (message === null || BARE_AUTH_MESSAGE.test(message))
    )
  ) {
    return null;
  }
  const details = toRecord(body?.details);
  const serviceId =
    typeof details?.serviceId === "string" ? details.serviceId : null;
  if (serviceId) {
    const name = AUTH_SERVICE_NAMES[serviceId] ?? serviceId;
    return `${name} needs sign-in. Connect it in Settings → Agents, then try again.`;
  }
  return message && ACTIONABLE_AUTH_MESSAGE.test(message)
    ? message
    : "Sign-in is needed. Sign in again, then try again.";
}

export function getMutationErrorMeta(
  value: MutationErrorMetaInput,
): MutationErrorMeta {
  if (!value) {
    return {};
  }

  const errorMessage =
    typeof value.errorMessage === "string"
      ? normalizeMessage(value.errorMessage)
      : undefined;
  const showErrorToast =
    typeof value.showErrorToast === "boolean"
      ? value.showErrorToast
      : undefined;
  const lifecycleOperation = toLifecycleErrorOperation(
    value.lifecycleOperation,
  );

  return {
    ...(errorMessage ? { errorMessage } : {}),
    ...(lifecycleOperation ? { lifecycleOperation } : {}),
    ...(showErrorToast === undefined ? {} : { showErrorToast }),
  };
}

// War Room tweak #22 (Fix 5): the generic "Could not reach the server"
// toast hides the one fact that matters — what actually failed. Whenever
// a failure is mapped to that text, log the original error (name,
// message, cause, status/code when the error carries them) so the next
// report can be diagnosed from the log instead of guessed at. Fetch-level
// failures carry no URL or elapsed time by the time they reach this
// mapper; what is logged is everything the error itself knows. Logging
// only: the mapped message and all retry behaviour are unchanged.
function logGenericNetworkError(
  error: unknown,
  fallbackMessage: string,
): void {
  const record = toRecord(error);
  const cause = record?.cause;
  const causeRecord = toRecord(cause);
  console.error("[warroom] mutation failed with a network transport error", {
    fallbackMessage,
    name:
      typeof record?.name === "string" ? record.name : typeof error,
    message:
      typeof record?.message === "string" ? record.message : String(error),
    cause: causeRecord
      ? {
          name: causeRecord.name,
          message: causeRecord.message,
          code: causeRecord.code,
        }
      : (cause ?? null),
    status: record?.status ?? null,
    code: record?.code ?? null,
  });
}

export function getMutationErrorMessage({
  error,
  fallbackMessage,
  lifecycleOperation,
}: MutationErrorMessageOptions): string {
  const lifecycleErrorDescription = describeLifecycleError({
    error,
    operation: lifecycleOperation,
  });
  if (lifecycleErrorDescription) {
    return formatLifecycleErrorDescription(lifecycleErrorDescription);
  }

  // The server answered, so this is never "could not reach the server" —
  // that text stays reserved for a fetch that didn't land at all, below.
  if (error instanceof HttpError || error instanceof RoomHttpError) {
    return getAuthErrorMessage(error) ?? getHttpErrorMessage(error) ?? fallbackMessage;
  }

  if (isNetworkTransportError(error)) {
    logGenericNetworkError(error, fallbackMessage);
    return NETWORK_TRANSPORT_ERROR_MESSAGE;
  }

  const extractedMessage = extractErrorMessage(error);
  if (!extractedMessage) {
    return fallbackMessage;
  }

  const normalizedMessage = stripHttpStatusPrefix(
    normalizeMessage(extractedMessage),
  );
  return normalizedMessage.length > 0 ? normalizedMessage : fallbackMessage;
}

/** An upload's own connection can drop while the server stays up, so it names the upload, not the server (#4015). */
export function getUploadErrorMessage(
  error: unknown,
  fallbackMessage: string,
): string {
  return isNetworkTransportError(error)
    ? UPLOAD_INTERRUPTED_MESSAGE
    : getMutationErrorMessage({ error, fallbackMessage });
}

export function shouldShowMutationErrorToast(error: unknown): boolean {
  return !isAbortLikeError(error);
}

export function showMutationErrorToast({
  error,
  fallbackMessage,
  lifecycleOperation,
}: MutationErrorMessageOptions): void {
  if (!shouldShowMutationErrorToast(error)) {
    return;
  }

  const lifecycleDescription = describeLifecycleError({
    error,
    operation: lifecycleOperation,
  });
  if (lifecycleDescription) {
    appToast.error(lifecycleDescription.title, {
      description: lifecycleDescription.body,
    });
    return;
  }

  // A toast is the last place a raw spawn failure should surface.
  const message = plainErrorMessage(
    getMutationErrorMessage({ error, fallbackMessage, lifecycleOperation }),
    fallbackMessage,
  ).replace(TRAILING_PERIOD_PATTERN, "");
  if (message === GENERIC_REQUEST_FAILED_MESSAGE) {
    appToast.error("Request failed", {
      description: "Please try again",
    });
    return;
  }

  const title = normalizeMessage(fallbackMessage).replace(
    TRAILING_PERIOD_PATTERN,
    "",
  );
  appToast.error(
    title,
    message === title ? undefined : { description: message },
  );
}
