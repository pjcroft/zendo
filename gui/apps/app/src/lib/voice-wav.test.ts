// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { encodeWavPcm16Mono } from "./voice-wav";

function ascii(view: DataView, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

describe("encodeWavPcm16Mono", () => {
  it("writes a valid 44-byte PCM16 RIFF header for 16 kHz mono", () => {
    const samples = new Float32Array(16_000); // one second of silence
    const wav = encodeWavPcm16Mono(samples, 16_000);
    const view = new DataView(wav);

    expect(wav.byteLength).toBe(44 + 32_000);
    expect(ascii(view, 0, 4)).toBe("RIFF");
    expect(view.getUint32(4, true)).toBe(36 + 32_000);
    expect(ascii(view, 8, 4)).toBe("WAVE");
    expect(ascii(view, 12, 4)).toBe("fmt ");
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint32(28, true)).toBe(32_000); // byte rate
    expect(view.getUint16(32, true)).toBe(2); // block align
    expect(view.getUint16(34, true)).toBe(16); // bits per sample
    expect(ascii(view, 36, 4)).toBe("data");
    expect(view.getUint32(40, true)).toBe(32_000);
    expect(view.getInt16(44, true)).toBe(0);
  });

  it("encodes samples with the standard asymmetric PCM16 scaling and clamps", () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1, 2, -2]);
    const wav = encodeWavPcm16Mono(samples, 16_000);
    const view = new DataView(wav);
    const read = (index: number) => view.getInt16(44 + index * 2, true);

    expect(read(0)).toBe(0);
    expect(read(1)).toBe(16_383); // 0.5 * 0x7fff, floored
    expect(read(2)).toBe(-16_384); // -0.5 * 0x8000
    expect(read(3)).toBe(32_767);
    expect(read(4)).toBe(-32_768);
    expect(read(5)).toBe(32_767); // clamped
    expect(read(6)).toBe(-32_768); // clamped
  });
});
