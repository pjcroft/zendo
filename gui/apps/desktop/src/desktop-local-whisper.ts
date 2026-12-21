import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { app } from "electron";
import type {
  RoomDesktopLocalWhisperRequest,
  RoomDesktopLocalWhisperResult,
} from "@cloudroom/desktop-contract";

// War Room tweak #10: on-device transcription with the bundled whisper.cpp
// CLI (see scripts/prepare-runtimes.mjs `prepareWhisper`). The renderer has
// already converted the recording to a 16 kHz mono WAV; this module writes
// it to a private temp file, runs whisper-cli on it, and reads the JSON
// transcript back. Failures reject with a short machine-readable reason at
// the start of the message ("engine-missing" | "whisper-failed" |
// "whisper-timeout") which the renderer maps to plain-language copy — the
// recording itself never leaves the renderer, so it stays saved for retry.

const BUNDLED_MODEL_NAME = "ggml-large-v3-turbo-q5_0.bin";
// 16 kHz mono PCM16: 32,000 bytes of audio data per second.
const WAV_BYTES_PER_SECOND = 32_000;
const WAV_HEADER_BYTES = 44;

type LocalWhisperFailureReason =
  | "engine-missing"
  | "whisper-failed"
  | "whisper-timeout";

class LocalWhisperError extends Error {
  readonly reason: LocalWhisperFailureReason;

  constructor(reason: LocalWhisperFailureReason, detail?: string) {
    super(detail ? `${reason}: ${detail}` : reason);
    this.name = "LocalWhisperError";
    this.reason = reason;
  }
}

function resolveBundledWhisperDir(): string {
  return app.isPackaged
    ? join(
        process.resourcesPath,
        "app.asar.unpacked",
        "node_modules",
        "room-runtime",
        "server",
        "dist",
        "assets",
        "whisper",
      )
    : join(app.getAppPath(), ".bundled-runtimes", "whisper");
}

async function resolveWhisperAssets(): Promise<{
  cliPath: string;
  modelPath: string;
}> {
  const dir = resolveBundledWhisperDir();
  const cliPath = join(dir, "whisper-cli");
  if (!existsSync(cliPath)) {
    throw new LocalWhisperError(
      "engine-missing",
      `whisper-cli not found in ${dir}`,
    );
  }
  const bundledModel = join(dir, BUNDLED_MODEL_NAME);
  if (existsSync(bundledModel)) {
    return { cliPath, modelPath: bundledModel };
  }
  // A later model picker may stage a different ggml model beside the CLI.
  const entries = await readdir(dir).catch(() => [] as string[]);
  const alternate = entries.find(
    (name) => name.startsWith("ggml-") && name.endsWith(".bin"),
  );
  if (alternate) {
    return { cliPath, modelPath: join(dir, alternate) };
  }
  throw new LocalWhisperError(
    "engine-missing",
    `no Whisper model found in ${dir}`,
  );
}

function parseWhisperRequest(
  payload: unknown,
): RoomDesktopLocalWhisperRequest {
  if (typeof payload !== "object" || payload === null) {
    throw new LocalWhisperError("whisper-failed", "malformed request");
  }
  const { audio, prompt } = payload as {
    audio?: unknown;
    prompt?: unknown;
  };
  if (
    !(audio instanceof ArrayBuffer) &&
    !ArrayBuffer.isView(audio) &&
    !(audio instanceof Uint8Array)
  ) {
    throw new LocalWhisperError("whisper-failed", "missing audio");
  }
  const buffer = audio as ArrayBuffer;
  if (buffer.byteLength <= WAV_HEADER_BYTES) {
    throw new LocalWhisperError("whisper-failed", "audio too short");
  }
  return {
    audio: buffer,
    ...(typeof prompt === "string" && prompt.trim().length > 0
      ? { prompt }
      : {}),
  };
}

function transcriptionTimeoutMs(audioBytes: number): number {
  const durationSeconds = Math.max(
    0,
    (audioBytes - WAV_HEADER_BYTES) / WAV_BYTES_PER_SECOND,
  );
  return Math.min(300_000, Math.max(60_000, durationSeconds * 4_000 + 45_000));
}

interface WhisperJsonOutput {
  transcription?: unknown;
}

function textFromWhisperJson(parsed: WhisperJsonOutput): string | null {
  const segments = parsed.transcription;
  if (typeof segments === "string") {
    return segments.trim();
  }
  if (!Array.isArray(segments)) {
    return null;
  }
  const parts: string[] = [];
  for (const segment of segments) {
    if (
      typeof segment === "object" &&
      segment !== null &&
      "text" in segment &&
      typeof (segment as { text: unknown }).text === "string"
    ) {
      parts.push((segment as { text: string }).text);
    }
  }
  return parts.length > 0 ? parts.join("").trim() : null;
}

export async function transcribeWithBundledWhisper(
  payload: unknown,
): Promise<RoomDesktopLocalWhisperResult> {
  const request = parseWhisperRequest(payload);
  const { cliPath, modelPath } = await resolveWhisperAssets();
  const base = join(tmpdir(), `warroom-voice-${randomUUID()}`);
  const wavPath = `${base}.wav`;
  const jsonPath = `${base}.json`;
  try {
    await writeFile(wavPath, Buffer.from(request.audio), { mode: 0o600 });
    const args = [
      "-m",
      modelPath,
      "-f",
      wavPath,
      "-l",
      "en",
      "-nt",
      "-of",
      base,
      "-oj",
    ];
    if (request.prompt) {
      args.push("--prompt", request.prompt);
    }
    await new Promise<void>((resolvePromise, rejectPromise) => {
      execFile(
        cliPath,
        args,
        {
          timeout: transcriptionTimeoutMs(request.audio.byteLength),
          maxBuffer: 16 * 1024 * 1024,
          windowsHide: true,
        },
        (error) => {
          if (!error) {
            resolvePromise();
            return;
          }
          const killed =
            (error as { killed?: unknown }).killed === true;
          rejectPromise(
            killed
              ? new LocalWhisperError(
                  "whisper-timeout",
                  "whisper-cli exceeded its time budget",
                )
              : new LocalWhisperError(
                  "whisper-failed",
                  error.message.slice(0, 200),
                ),
          );
        },
      );
    });
    let text: string | null = null;
    try {
      const raw = await readFile(jsonPath, "utf8");
      text = textFromWhisperJson(JSON.parse(raw) as WhisperJsonOutput);
    } catch {
      text = null;
    }
    if (text === null) {
      throw new LocalWhisperError(
        "whisper-failed",
        "whisper-cli produced no readable transcript",
      );
    }
    return { text };
  } finally {
    await rm(wavPath, { force: true }).catch(() => undefined);
    await rm(jsonPath, { force: true }).catch(() => undefined);
  }
}
