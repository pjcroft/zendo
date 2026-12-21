import { describe, expect, it } from "vitest";
import {
  DEFAULT_RECEIPTS_CONFIG,
  parseReceiptsConfig,
  type ReceiptsConfig,
} from "./receipts";

const initial: ReceiptsConfig = { serviceUrl: "http://initial:1", token: "initial-token" };
const stored = (serviceUrl: string, token = "kept-token") =>
  JSON.stringify({ serviceUrl, token });

describe("parseReceiptsConfig", () => {
  it("ships empty, so Receipts is off until a service is configured", () => {
    expect(DEFAULT_RECEIPTS_CONFIG).toEqual({ serviceUrl: "", token: "" });
  });

  it("preserves a blank (disabled) URL", () => {
    expect(parseReceiptsConfig(stored(""), initial)).toEqual({ serviceUrl: "", token: "kept-token" });
  });

  it("preserves custom URLs, including LAN addresses and paths", () => {
    for (const value of [
      "http://192.168.50.11:9861",
      "http://192.168.50.10:9862",
      "http://192.168.50.10:9861/receipts",
      "https://example.com/receipts",
    ]) {
      expect(parseReceiptsConfig(stored(value), initial).serviceUrl).toBe(value);
    }
  });

  it("falls back to the initial value for missing or malformed storage", () => {
    expect(parseReceiptsConfig(null, initial)).toEqual(initial);
    expect(parseReceiptsConfig("not json", initial)).toEqual(initial);
    expect(parseReceiptsConfig("42", initial)).toEqual(initial);
  });
});
