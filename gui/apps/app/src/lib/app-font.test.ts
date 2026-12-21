// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { appFontIdSchema } from "@cloudroom/domain";
import {
  APP_FONT_OPTIONS,
  APP_FONT_STORAGE_KEY,
  appFontOption,
  applyAppFont,
  applyCachedAppFont,
} from "./app-font";

describe("app font options", () => {
  it("covers every AppFontId exactly once, grouped Sans then Serif", () => {
    expect(APP_FONT_OPTIONS.map((option) => option.id)).toEqual(
      appFontIdSchema.options,
    );
    expect(APP_FONT_OPTIONS.map((option) => option.group)).toEqual([
      "Sans",
      "Sans",
      "Sans",
      "Sans",
      "Sans",
      "Serif",
      "Serif",
      "Serif",
      "Serif",
    ]);
  });

  it("keeps the default option override-free so it restores the shipped look", () => {
    expect(appFontOption("default").stack).toBeNull();
    expect(appFontOption("default").label).toBe("IBM Plex Sans");
  });

  it("points every bundled option at a family the app actually loads", () => {
    expect(appFontOption("inter").stack).toContain('"Inter Variable"');
    expect(appFontOption("source-sans-3").stack).toContain(
      '"Source Sans 3 Variable"',
    );
    expect(appFontOption("noto-sans").stack).toContain('"Noto Sans Variable"');
    expect(appFontOption("source-serif-4").stack).toContain(
      '"Source Serif 4 Variable"',
    );
    expect(appFontOption("ibm-plex-serif").stack).toContain('"IBM Plex Serif"');
  });
});

describe("applyAppFont", () => {
  afterEach(() => {
    document.documentElement.style.removeProperty("--font-sans");
    document.documentElement.style.removeProperty("--font-serif");
    window.localStorage.clear();
  });

  it("sets --font-sans inline for a chosen font and caches the choice", () => {
    applyAppFont("georgia");
    expect(document.documentElement.style.getPropertyValue("--font-sans")).toBe(
      appFontOption("georgia").stack,
    );
    expect(window.localStorage.getItem(APP_FONT_STORAGE_KEY)).toBe("georgia");
  });

  it("carries one choice into the replies as well as the interface", () => {
    // Build 58: Paul asked for one font for everything. Assistant answers
    // read --font-serif, so a sans choice has to land there too or the
    // replies stay in Source Serif while everything else moves.
    applyAppFont("inter");
    expect(
      document.documentElement.style.getPropertyValue("--font-serif"),
    ).toBe(appFontOption("inter").stack);
    expect(
      document.documentElement.style.getPropertyValue("--font-serif"),
    ).not.toContain("Serif");
    // Code is out of reach: mono and terminal tokens are never written.
    expect(document.documentElement.style.getPropertyValue("--font-mono")).toBe(
      "",
    );
    expect(
      document.documentElement.style.getPropertyValue("--font-terminal"),
    ).toBe("");
  });

  it("hands the family back to the palette on default, replies included", () => {
    applyAppFont("inter");
    applyAppFont("default");
    expect(document.documentElement.style.getPropertyValue("--font-sans")).toBe(
      "",
    );
    // Not the old split look: reading text follows whatever family the
    // palette gives the interface, so the beige set stays serif throughout
    // and the rest read in IBM Plex Sans throughout.
    expect(
      document.documentElement.style.getPropertyValue("--font-serif"),
    ).toBe("var(--font-sans)");
    expect(window.localStorage.getItem(APP_FONT_STORAGE_KEY)).toBeNull();
  });

  it("reapplies the cached choice before the config loads", () => {
    window.localStorage.setItem(APP_FONT_STORAGE_KEY, "noto-sans");
    applyCachedAppFont();
    expect(document.documentElement.style.getPropertyValue("--font-sans")).toBe(
      appFontOption("noto-sans").stack,
    );
  });

  it("ignores an unknown cached value", () => {
    window.localStorage.setItem(APP_FONT_STORAGE_KEY, "comic-sans");
    applyCachedAppFont();
    expect(document.documentElement.style.getPropertyValue("--font-sans")).toBe(
      "",
    );
  });

  it("applies the default before the config loads when nothing is cached", () => {
    applyCachedAppFont();
    expect(
      document.documentElement.style.getPropertyValue("--font-serif"),
    ).toBe("var(--font-sans)");
  });
});
