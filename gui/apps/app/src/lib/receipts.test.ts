import { describe, expect, it } from "vitest";
import {
  DEFAULT_RECEIPTS_SERVICE_URL,
  LEGACY_RECEIPTS_SERVICE_URL,
  parseReceiptsConfig,
  type ReceiptsConfig,
} from "./receipts";

const initial: ReceiptsConfig = { serviceUrl: "http://initial:1", token: "initial-token" };
const stored = (serviceUrl: string, token = "kept-token") =>
  JSON.stringify({ serviceUrl, token });

describe("parseReceiptsConfig", () => {
  it("migrates the exact legacy LAN URL to the tailnet default, keeping the token", () => {
    expect(parseReceiptsConfig(stored(LEGACY_RECEIPTS_SERVICE_URL), initial)).toEqual({
      serviceUrl: DEFAULT_RECEIPTS_SERVICE_URL,
      token: "kept-token",
    });
  });

  it("migrates the legacy LAN URL with a trailing slash or surrounding spaces", () => {
    for (const value of [`${LEGACY_RECEIPTS_SERVICE_URL}/`, `  ${LEGACY_RECEIPTS_SERVICE_URL}  `]) {
      expect(parseReceiptsConfig(stored(value), initial).serviceUrl).toBe(
        DEFAULT_RECEIPTS_SERVICE_URL,
      );
    }
  });

  it("preserves a blank (disabled) URL", () => {
    expect(parseReceiptsConfig(stored(""), initial)).toEqual({ serviceUrl: "", token: "kept-token" });
  });

  it("preserves custom URLs, including other LAN addresses and paths on the old host", () => {
    for (const value of [
      "http://192.168.2.124:9861",
      "http://192.168.2.123:9862",
      "http://192.168.2.123:9861/receipts",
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
