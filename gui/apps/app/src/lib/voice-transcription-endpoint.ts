import { useAtom, useAtomValue } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { getDefaultStore } from "jotai";
import { createLocalStorageSyncStorage } from "./browser-storage";

// War Room tweak #4: self-hosted voice transcription.
//
// The app's built-in transcription runs on the Core and is gated on a
// Cloudroom account (or a Codex connection) — neither exists in Paul's
// setup by design. War Room instead sends recordings straight from the
// app to his own OpenAI-compatible transcription server (Speaches on
// gpu-box) and inserts the returned text; the Core never sees the audio.
//
// The engine + endpoint + model are an app-local preference (same
// pattern as audio-input-device-preference.ts): they describe this Mac,
// so unlike the OpenRouter selection they don't need to sync. Tweak #10
// adds the engine choice (see VoiceTranscriptionEngine): fresh installs
// default to the bundled on-device Whisper engine; installs that stored
// a config under tweak #4 keep the endpoint engine they already had.
// The endpoint ships EMPTY — there's no transcription server in this
// repository to point at, and the bundled on-device engine is the
// default anyway. A blank endpoint simply means the endpoint engine
// has nothing to call, so transcription falls through as it did when
// the field was cleared.

export const VOICE_TRANSCRIPTION_ENDPOINT_STORAGE_KEY =
  "room.voiceInput.selfHostedTranscription";

export const DEFAULT_VOICE_TRANSCRIPTION_ENDPOINT = "";
export const DEFAULT_VOICE_TRANSCRIPTION_MODEL =
  "Systran/faster-whisper-small";

// War Room tweak #10: which engine turns recordings into text.
// - "local": the bundled on-device Whisper engine (default on fresh
//   installs; instant, offline, gpu-box can stay asleep).
// - "endpoint": Paul's own OpenAI-compatible server (tweak #4's Speaches).
// - "core": the upstream built-in path (account-gated; kept as the
//   explicit last resort that used to be reached by blanking the endpoint).
export type VoiceTranscriptionEngine = "local" | "endpoint" | "core";

const VOICE_TRANSCRIPTION_ENGINES: readonly VoiceTranscriptionEngine[] = [
  "local",
  "endpoint",
  "core",
];

export interface VoiceTranscriptionEndpointConfig {
  engine: VoiceTranscriptionEngine;
  endpoint: string;
  model: string;
}

export const DEFAULT_VOICE_TRANSCRIPTION_CONFIG: VoiceTranscriptionEndpointConfig =
  {
    engine: "local",
    endpoint: DEFAULT_VOICE_TRANSCRIPTION_ENDPOINT,
    model: DEFAULT_VOICE_TRANSCRIPTION_MODEL,
  };

export function parseVoiceTranscriptionEndpointConfig(
  storedValue: string | null,
  initialValue: VoiceTranscriptionEndpointConfig,
): VoiceTranscriptionEndpointConfig {
  if (storedValue === null) {
    return initialValue;
  }
  try {
    const parsed: unknown = JSON.parse(storedValue);
    if (typeof parsed !== "object" || parsed === null) {
      return initialValue;
    }
    const { engine, endpoint, model } = parsed as {
      engine?: unknown;
      endpoint?: unknown;
      model?: unknown;
    };
    return {
      // A stored config from before tweak #10 has no engine field: it was
      // written by the endpoint-only build, so keep that exact behaviour
      // ("endpoint") instead of silently switching engines on upgrade.
      engine:
        typeof engine === "string" &&
        (VOICE_TRANSCRIPTION_ENGINES as readonly string[]).includes(engine)
          ? (engine as VoiceTranscriptionEngine)
          : "endpoint",
      endpoint: typeof endpoint === "string" ? endpoint : "",
      model:
        typeof model === "string" && model.trim().length > 0
          ? model
          : DEFAULT_VOICE_TRANSCRIPTION_MODEL,
    };
  } catch {
    return initialValue;
  }
}

const voiceTranscriptionEndpointStorage =
  createLocalStorageSyncStorage<VoiceTranscriptionEndpointConfig>({
    parse: parseVoiceTranscriptionEndpointConfig,
    serialize: (value) => JSON.stringify(value),
  });

const voiceTranscriptionEndpointAtom =
  atomWithStorage<VoiceTranscriptionEndpointConfig>(
    VOICE_TRANSCRIPTION_ENDPOINT_STORAGE_KEY,
    DEFAULT_VOICE_TRANSCRIPTION_CONFIG,
    voiceTranscriptionEndpointStorage,
    { getOnInit: true },
  );

export function useVoiceTranscriptionEndpoint() {
  return useAtom(voiceTranscriptionEndpointAtom);
}

export function useVoiceTranscriptionEndpointValue() {
  return useAtomValue(voiceTranscriptionEndpointAtom);
}

/**
 * The active self-hosted config, or null when the endpoint is blank
 * (upstream Core transcription). Read outside React (lib/api) via the
 * default jotai store, the same pattern ui-preferences-sync uses.
 */
export function getSelfHostedTranscriptionConfig(): VoiceTranscriptionEndpointConfig | null {
  const config = getDefaultStore().get(voiceTranscriptionEndpointAtom);
  const endpoint = config.endpoint.trim();
  if (endpoint.length === 0) {
    return null;
  }
  return {
    engine: config.engine,
    endpoint,
    model: config.model.trim() || DEFAULT_VOICE_TRANSCRIPTION_MODEL,
  };
}

/** War Room tweak #10: the selected transcription engine (lib/api). */
export function getVoiceEngine(): VoiceTranscriptionEngine {
  return getDefaultStore().get(voiceTranscriptionEndpointAtom).engine;
}

/**
 * War Room tweak #7: the fetch itself failed (no answer at all), as
 * opposed to the server answering with an error status. In Paul's
 * setup that almost always means gpu-box is asleep, so lib/api can
 * tell this case apart and offer the wake-and-retry path.
 */
export class TranscriptionUnreachableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TranscriptionUnreachableError";
  }
}

/**
 * POSTs one recording to an OpenAI-compatible /audio/transcriptions
 * endpoint (Speaches) and returns the transcript in the same shape the
 * Core transcription path returns.
 */
export async function transcribeWithSelfHostedEndpoint(
  file: File,
  config: VoiceTranscriptionEndpointConfig,
  prompt?: string,
  signal?: AbortSignal,
): Promise<{ text: string; source: "primary" }> {
  const base = config.endpoint.replace(/\/+$/, "");
  const form = new FormData();
  form.append("file", file);
  form.append("model", config.model);
  form.append("response_format", "json");
  const trimmedPrompt = prompt?.trim();
  if (trimmedPrompt) {
    form.append("prompt", trimmedPrompt);
  }
  let response: Response;
  try {
    response = await fetch(`${base}/audio/transcriptions`, {
      method: "POST",
      body: form,
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw new TranscriptionUnreachableError(
      `Could not reach your transcription server at ${base}. Is gpu-box awake? (${error instanceof Error ? error.message : String(error)})`,
    );
  }
  if (!response.ok) {
    throw new Error(
      `Your transcription server at ${base} answered ${response.status}. Check the endpoint and model in Settings → General → Voice input.`,
    );
  }
  const body = (await response.json().catch(() => null)) as {
    text?: unknown;
  } | null;
  if (typeof body?.text !== "string") {
    throw new Error(
      `Your transcription server at ${base} did not return any text.`,
    );
  }
  return { text: body.text, source: "primary" };
}
