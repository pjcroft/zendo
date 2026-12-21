// War Room tweak #10: convert a MediaRecorder capture to the 16 kHz mono
// WAV the bundled whisper-cli eats.
//
// The recorder produces WebM/Opus (Electron) or MP4/AAC — neither is a
// format whisper-cli decodes. Chromium decodes both natively, so the local
// engine path converts in the renderer with WebAudio: decode, resample/mix
// to 16 kHz mono through an OfflineAudioContext, encode PCM16 WAV. Only
// the WAV bytes cross IPC to the main process; the original recording
// still goes to the IndexedDB backup untouched, and the endpoint engine
// still receives the original file.

export const WAV_SAMPLE_RATE = 16_000;

/** Encodes mono Float32 samples as a 16-bit PCM WAV file (44-byte header). */
export function encodeWavPcm16Mono(
  samples: Float32Array,
  sampleRate: number,
): ArrayBuffer {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(
      44 + i * 2,
      clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff,
      true,
    );
  }
  return buffer;
}

/**
 * Decodes a recording file and renders it as a 16 kHz mono WAV.
 * Throws a plain-language Error when the browser can't decode the audio.
 */
export async function recordingFileToWav16k(file: File): Promise<ArrayBuffer> {
  const encoded = await file.arrayBuffer();
  const decodeContext = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await decodeContext.decodeAudioData(encoded);
  } catch {
    throw new Error(
      "Zendo could not read that recording's audio. Your recording is saved — Retry, or switch the engine in Settings → General → Voice Input.",
    );
  } finally {
    void decodeContext.close().catch(() => undefined);
  }
  const frameCount = Math.max(1, Math.ceil(decoded.duration * WAV_SAMPLE_RATE));
  const offline = new OfflineAudioContext(1, frameCount, WAV_SAMPLE_RATE);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();
  return encodeWavPcm16Mono(rendered.getChannelData(0), WAV_SAMPLE_RATE);
}
