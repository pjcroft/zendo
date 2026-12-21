import { extractErrorMessage, toRecord } from "@cloudroom/core-ui";
import type {
  SystemVoiceTranscriptionJobResponse,
  SystemVoiceTranscriptionJobStartResponse,
  SystemVoiceTranscriptionResponse,
} from "@cloudroom/server-contract";
import { apiClient, toRelativeUrl } from "./api-server";
import { appSurfaceRequestInit } from "./app-surface";
import { retryTransient } from "./retry-transient";
import {
  isPhoneRelay,
  macIsOff,
  tunnelOffline,
  tunnelTimedOut,
} from "@/cloud/cloud-mode";
import {
  buildDirectMediaFilePreview,
  buildFilePreview,
  normalizeFilePreviewMimeType,
  type FilePreview,
  type FilePreviewTarget,
} from "@cloudroom/client-core";
import {
  buildThreadHostFileContentUrl,
  buildThreadStorageContentUrl,
} from "./file-content-urls";
import {
  getSelfHostedTranscriptionConfig,
  getVoiceEngine,
  transcribeWithSelfHostedEndpoint,
  TranscriptionUnreachableError,
} from "./voice-transcription-endpoint";
import { recordingFileToWav16k } from "./voice-wav";
import {
  getLocalWhisperBridge,
  type LocalWhisperBridge,
} from "./room-desktop";
import { appToast } from "@/components/ui/app-toast";
import {
  getGpuBoxWakeConfig,
  wakeGpuBoxAndWaitFor,
} from "./gpu-box-wake";

const HTML_DOCUMENT_PATTERN = /<!doctype html|<html[\s>]/i;

function normalizeErrorText(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

export function requestOptions(signal?: AbortSignal) {
  return signal ? { init: { signal } } : undefined;
}

export class HttpError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly body?: unknown;
  readonly retryable?: boolean;
  readonly tunnelUnavailable?: boolean;

  constructor(args: {
    status: number;
    message: string;
    code?: string;
    body?: unknown;
    retryable?: boolean;
    tunnelUnavailable?: boolean;
  }) {
    super(`HTTP ${args.status}: ${args.message}`);
    this.name = "HttpError";
    this.status = args.status;
    this.code = args.code;
    this.body = args.body;
    this.retryable = args.retryable;
    this.tunnelUnavailable = args.tunnelUnavailable;
  }
}

function parseHttpError(
  status: number,
  statusText: string,
  rawBody: string,
  contentType: string | null,
): { message: string; body: unknown } {
  const normalized = normalizeErrorText(rawBody);
  if (normalized.length === 0) {
    return { message: statusText || "Request failed", body: undefined };
  }
  const shouldParseAsJson =
    (contentType?.includes("application/json") ?? false) ||
    normalized.startsWith("{") ||
    normalized.startsWith("[");
  let body: unknown;
  if (shouldParseAsJson) {
    try {
      body = JSON.parse(normalized);
      const message = extractErrorMessage(body);
      if (message) {
        return { message, body };
      }
    } catch {}
  }
  if (HTML_DOCUMENT_PATTERN.test(normalized)) {
    if (status === 401 || status === 403) {
      return { message: "Authentication failed", body };
    }
    return { message: statusText || "Request failed", body };
  }
  return {
    message:
      (extractErrorMessage(normalized) ?? statusText) || "Request failed",
    body,
  };
}

function extractErrorCode(value: unknown): string | undefined {
  const record = toRecord(value);
  if (!record) {
    return undefined;
  }
  const direct = record.code;
  if (typeof direct === "string" && direct.trim().length > 0) {
    return direct;
  }
  const nested = toRecord(record.error)?.code;
  return typeof nested === "string" && nested.trim().length > 0
    ? nested
    : undefined;
}

async function throwHttpError(res: Response): Promise<never> {
  const rawBody = await res.text().catch(() => "");
  const { message, body } = parseHttpError(
    res.status,
    res.statusText,
    rawBody,
    res.headers.get("content-type"),
  );
  throw new HttpError({
    status: res.status,
    message,
    code: extractErrorCode(body),
    body,
    tunnelUnavailable: tunnelOffline(res) || tunnelTimedOut(res),
  });
}

async function requestResponse(
  responsePromise: Promise<Response>,
): Promise<Response> {
  const res = await responsePromise;
  if (!res.ok) {
    await throwHttpError(res);
  }
  return res;
}

export async function request<T>(
  responsePromise: Promise<Response>,
): Promise<T> {
  const res = await requestResponse(responsePromise);
  const text = await res.text();
  return JSON.parse(text) as T;
}

async function loadFilePreview(
  target: FilePreviewTarget,
  signal?: AbortSignal,
): Promise<FilePreview> {
  const directMedia = buildDirectMediaFilePreview(target);
  if (directMedia !== null) {
    return directMedia;
  }
  const response = await requestResponse(
    fetch(
      target.url,
      appSurfaceRequestInit({
        method: "GET",
        signal,
      }),
    ),
  );
  const contentBytes = new Uint8Array(await response.arrayBuffer());
  return buildFilePreview({
    contentBytes,
    mimeType: normalizeFilePreviewMimeType(
      response.headers.get("content-type"),
    ),
    name: target.name,
    path: target.path,
    url: target.url,
  });
}

async function postMultipart<T>(
  url: URL,
  file: File,
  signal?: AbortSignal,
  fields?: Record<string, string>,
): Promise<T> {
  const formData = new FormData();
  if (fields) {
    for (const [key, value] of Object.entries(fields)) {
      formData.set(key, value);
    }
  }
  formData.set("file", file, file.name);
  return request<T>(
    fetch(
      toRelativeUrl(url),
      appSurfaceRequestInit({
        method: "POST",
        body: formData,
        signal,
      }),
    ),
  );
}

const VOICE_JOB_POLL_INTERVAL_MS = 1_500;
// Covers the server's worst case on >4 MB clips: two 3-min tries plus ~3 min R2 backup.
const VOICE_JOB_MAX_WAIT_MS = 10 * 60_000;
const VOICE_JOB_MAX_CONSECUTIVE_POLL_ERRORS = 5;
const CLOUD_TRANSCRIBE_DIRECT_MAX_BYTES = 4 * 1024 * 1024;
const CLOUD_TRANSCRIBE_CHUNK_BYTES = 3 * 1024 * 1024;

function shouldFallbackToCloudTranscribe(error: unknown): boolean {
  return (
    isPhoneRelay() &&
    error instanceof HttpError &&
    (error.tunnelUnavailable === true ||
      (error.status === 422 && error.code === "needs_mac"))
  );
}

async function transcribeViaCloud(
  file: File,
  signal?: AbortSignal,
): Promise<SystemVoiceTranscriptionResponse> {
  try {
    let result: { text: string };
    if (file.size <= CLOUD_TRANSCRIBE_DIRECT_MAX_BYTES) {
      const formData = new FormData();
      formData.set("file", file, file.name);
      result = await request<{ text: string }>(
        fetch(
          "/__cloud/transcribe",
          appSurfaceRequestInit({ method: "POST", body: formData, signal }),
        ),
      );
    } else {
      const key = crypto.randomUUID();
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parts = Math.ceil(bytes.byteLength / CLOUD_TRANSCRIBE_CHUNK_BYTES);
      for (let part = 0; part < parts; part += 1) {
        const start = part * CLOUD_TRANSCRIBE_CHUNK_BYTES;
        const slice = bytes.subarray(
          start,
          Math.min(start + CLOUD_TRANSCRIBE_CHUNK_BYTES, bytes.byteLength),
        );
        await retryTransient(() =>
          request<{ ok: true }>(
            fetch(
              `/__cloud/transcribe?key=${key}&part=${part}`,
              appSurfaceRequestInit({
                method: "POST",
                headers: { "content-type": "application/octet-stream" },
                body: slice as unknown as BodyInit,
                signal,
              }),
            ),
          ),
        );
      }
      result = await request<{ text: string }>(
        fetch(
          "/__cloud/transcribe",
          appSurfaceRequestInit({
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              action: "transcribe",
              key,
              parts,
              filename: file.name || "recording.webm",
              mimeType: file.type || "audio/webm",
            }),
            signal,
          }),
        ),
      );
    }
    return { text: result.text, source: "backup" };
  } catch (error) {
    throw nonRetryableVoice504(error);
  }
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function isTransientPollError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") return false;
  if (error instanceof HttpError) return error.status >= 502;
  return error instanceof TypeError;
}

function nonRetryableVoice504(error: unknown): unknown {
  if (error instanceof HttpError && error.status === 504) {
    return new HttpError({
      status: error.status,
      message: error.message.replace(/^HTTP 504:\s*/i, ""),
      code: error.code,
      body: error.body,
      retryable: false,
    });
  }
  return error;
}

const VOICE_WAKE_TIMEOUT_MS = 90_000;
const VOICE_WAKE_TOAST_ID = "gpu-box-voice-wake";

/**
 * War Room tweak #7: a transcription that failed at the network level
 * almost always means gpu-box is asleep. Ask the wake service to wake
 * it and wait (bounded) until Speaches answers. The wait is surfaced
 * as a loading toast so it doesn't look like a hang.
 */
async function wakeGpuBoxForVoice(
  signal?: AbortSignal,
): Promise<boolean> {
  const config = getGpuBoxWakeConfig();
  if (config === null) {
    return false;
  }
  appToast.loading("Waking gpu-box for voice…", {
    id: VOICE_WAKE_TOAST_ID,
    duration: Infinity,
  });
  try {
    return await wakeGpuBoxAndWaitFor(config, "speaches", {
      timeoutMs: VOICE_WAKE_TIMEOUT_MS,
      signal,
    });
  } finally {
    appToast.dismiss(VOICE_WAKE_TOAST_ID);
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

/**
 * Races a promise against an AbortSignal. The underlying work (an
 * in-flight whisper-cli run) is not cancelled — the main process bounds
 * it with its own timeout — but the caller stops waiting, matching how
 * the rest of transcribeVoiceInput treats aborts.
 */
function raceWithAbort<T>(
  promise: Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (!signal) {
    return promise;
  }
  if (signal.aborted) {
    return Promise.reject(
      new DOMException("The transcription was aborted.", "AbortError"),
    );
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(new DOMException("The transcription was aborted.", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/**
 * War Room tweak #10: transcribe with the bundled on-device Whisper
 * engine. The recording is converted to a 16 kHz mono WAV here in the
 * renderer; only the WAV crosses to the main process. Failures are
 * surfaced, never silently rerouted to another engine — the recording
 * stays saved for retry either way.
 */
async function transcribeWithLocalWhisper(
  file: File,
  bridge: LocalWhisperBridge,
  prompt?: string,
  signal?: AbortSignal,
): Promise<{ text: string; source: "primary" }> {
  const wav = await recordingFileToWav16k(file);
  const trimmedPrompt = prompt?.trim();
  let result: { text: string };
  try {
    result = await raceWithAbort(
      bridge.transcribe({
        wav,
        ...(trimmedPrompt ? { prompt: trimmedPrompt } : {}),
      }),
      signal,
    );
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("engine-missing")) {
      throw new Error(
        "The built-in transcription engine isn't in this copy of Zendo. Rebuild the app, or pick your transcription server in Settings → General → Voice Input.",
      );
    }
    const reason = message.includes("whisper-timeout")
      ? "the engine timed out"
      : "the engine could not finish";
    throw new Error(
      `On-device transcription failed (${reason}). Your recording is saved — Retry, or switch the engine in Settings → General → Voice Input.`,
    );
  }
  return { text: result.text, source: "primary" };
}

export async function transcribeVoiceInput(
  file: File,
  prompt?: string,
  signal?: AbortSignal,
  clientId?: string,
): Promise<SystemVoiceTranscriptionResponse> {
  // War Room tweak #10: the bundled on-device Whisper engine is the
  // first choice when selected. It runs entirely on this Mac — no
  // network, no wake-up — so it is tried before everything else, and
  // its failures surface instead of falling through to another engine.
  // (On the web build / an older shell the bridge is absent and the
  // selection simply degrades to the paths below.)
  const engine = getVoiceEngine();
  if (engine === "local") {
    const local = getLocalWhisperBridge();
    if (local !== null) {
      return transcribeWithLocalWhisper(file, local, prompt, signal);
    }
  }
  // War Room tweak #4: when a self-hosted transcription endpoint is
  // configured (Paul's Speaches on gpu-box), recordings go straight
  // there and the Core's account-gated transcription (and its
  // "Sign in to Cloudroom" error) is never involved. Tweak #10: this
  // branch runs only for the endpoint engine (or a local selection
  // with no desktop bridge); the "core" engine skips it entirely.
  // Tweak #7's gpu-box wake lives inside this branch only, so the
  // local engine never sends a wake packet.
  const selfHosted =
    engine === "core" ? null : getSelfHostedTranscriptionConfig();
  if (selfHosted !== null) {
    try {
      return await transcribeWithSelfHostedEndpoint(
        file,
        selfHosted,
        prompt,
        signal,
      );
    } catch (error) {
      // War Room tweak #7: network-level failure only (the server
      // answering with an error keeps the existing behaviour). Wake
      // gpu-box once and retry the transcription; if the box doesn't
      // come up, the original error stands.
      if (
        error instanceof TranscriptionUnreachableError &&
        !(signal?.aborted ?? false)
      ) {
        const woke = await wakeGpuBoxForVoice(signal);
        if (woke) {
          return transcribeWithSelfHostedEndpoint(
            file,
            selfHosted,
            prompt,
            signal,
          );
        }
      }
      throw error;
    }
  }
  if (macIsOff() && isPhoneRelay()) {
    return transcribeViaCloud(file, signal);
  }
  const trimmedPrompt = prompt?.trim();
  const trimmedClientId = clientId?.trim();
  const fields: Record<string, string> = {};
  if (trimmedPrompt) fields.prompt = trimmedPrompt;
  if (trimmedClientId) fields.clientId = trimmedClientId;
  const postFields = Object.keys(fields).length > 0 ? fields : undefined;

  let jobId: string;
  try {
    const started = await postMultipart<SystemVoiceTranscriptionJobStartResponse>(
      apiClient.system["voice-transcription"].jobs.$url(),
      file,
      signal,
      postFields,
    );
    jobId = started.id;
  } catch (error) {
    if (shouldFallbackToCloudTranscribe(error)) {
      return transcribeViaCloud(file, signal);
    }
    // Fall back to the legacy synchronous route when talking to an older desktop server.
    if (error instanceof HttpError && error.status === 404) {
      try {
        return await postMultipart<SystemVoiceTranscriptionResponse>(
          apiClient.system["voice-transcription"].$url(),
          file,
          signal,
          trimmedPrompt ? { prompt: trimmedPrompt } : undefined,
        );
      } catch (legacyError) {
        if (shouldFallbackToCloudTranscribe(legacyError)) {
          return transcribeViaCloud(file, signal);
        }
        throw nonRetryableVoice504(legacyError);
      }
    }
    throw nonRetryableVoice504(error);
  }

  const pollUrl = toRelativeUrl(
    apiClient.system["voice-transcription"].jobs[":id"].$url({
      param: { id: jobId },
    }),
  );
  const deadline = Date.now() + VOICE_JOB_MAX_WAIT_MS;
  let consecutivePollErrors = 0;

  while (Date.now() < deadline) {
    await sleepWithAbort(VOICE_JOB_POLL_INTERVAL_MS, signal);
    let job: SystemVoiceTranscriptionJobResponse;
    try {
      job = await request<SystemVoiceTranscriptionJobResponse>(
        fetch(pollUrl, appSurfaceRequestInit({ method: "GET", signal })),
      );
      consecutivePollErrors = 0;
    } catch (error) {
      if (shouldFallbackToCloudTranscribe(error)) {
        return transcribeViaCloud(file, signal);
      }
      if (
        isTransientPollError(error) &&
        ++consecutivePollErrors <= VOICE_JOB_MAX_CONSECUTIVE_POLL_ERRORS
      ) {
        continue;
      }
      throw error;
    }

    if (job.status === "completed") {
      return {
        text: job.text,
        source: job.source,
        ...(job.warn ? { warn: true as const } : {}),
      };
    }
    if (job.status === "failed") {
      throw new HttpError({
        status: job.error.code === "transcription_timeout" ? 504 : 502,
        message: job.error.message,
        code: job.error.code,
        body: job.error,
        // The server already ran its primary retries and backup fallback; avoid auto-re-uploading.
        retryable: false,
      });
    }
  }

  throw new HttpError({
    status: 504,
    message: "Voice transcription timed out",
    code: "transcription_timeout",
    retryable: false,
  });
}

export async function getThreadStorageFilePreview(
  id: string,
  path: string,
  signal?: AbortSignal,
): Promise<FilePreview> {
  return loadFilePreview(
    {
      path,
      url: buildThreadStorageContentUrl(id, path),
    },
    signal,
  );
}

export async function getThreadHostFilePreview(
  id: string,
  path: string,
  signal?: AbortSignal,
): Promise<FilePreview> {
  return loadFilePreview(
    {
      name: path.split("/").at(-1),
      path,
      url: buildThreadHostFileContentUrl(id, path),
    },
    signal,
  );
}
