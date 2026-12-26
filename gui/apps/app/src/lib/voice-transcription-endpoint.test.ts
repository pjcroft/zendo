// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import {
  DEFAULT_VOICE_TRANSCRIPTION_CONFIG,
  parseVoiceTranscriptionEndpointConfig,
} from "./voice-transcription-endpoint";

describe("parseVoiceTranscriptionEndpointConfig (tweak #10 engine)", () => {
  it("defaults a fresh install to the local engine", () => {
    const parsed = parseVoiceTranscriptionEndpointConfig(
      null,
      DEFAULT_VOICE_TRANSCRIPTION_CONFIG,
    );
    expect(parsed.engine).toBe("local");
  });

  it("keeps a pre-tweak-#10 stored config on the endpoint engine", () => {
    const stored = JSON.stringify({
      endpoint: "http://192.168.2.121:8000/v1",
      model: "Systran/faster-whisper-small",
    });
    const parsed = parseVoiceTranscriptionEndpointConfig(
      stored,
      DEFAULT_VOICE_TRANSCRIPTION_CONFIG,
    );
    expect(parsed.engine).toBe("endpoint");
    expect(parsed.endpoint).toBe("http://192.168.2.121:8000/v1");
    expect(parsed.model).toBe("Systran/faster-whisper-small");
  });

  it("preserves a stored engine choice", () => {
    for (const engine of ["local", "endpoint", "core"] as const) {
      const parsed = parseVoiceTranscriptionEndpointConfig(
        JSON.stringify({ engine, endpoint: "", model: "m" }),
        DEFAULT_VOICE_TRANSCRIPTION_CONFIG,
      );
      expect(parsed.engine).toBe(engine);
    }
  });

  it("treats an unknown stored engine as a legacy endpoint config", () => {
    const parsed = parseVoiceTranscriptionEndpointConfig(
      JSON.stringify({ engine: "satellite", endpoint: "http://x", model: "m" }),
      DEFAULT_VOICE_TRANSCRIPTION_CONFIG,
    );
    expect(parsed.engine).toBe("endpoint");
  });
});
