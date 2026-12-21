import { describe, expect, it } from "vitest";
import {
  BUILTIN_THEME_IDS,
  builtInPaletteCodeThemes,
  builtInThemes,
  customThemeNameSchema,
} from "@cloudroom/domain";
import { builtInThemeCss } from "./index";

const REQUIRED = [
  "--canvas", "--ink", "--primary", "--primary-foreground", "--sidebar",
  "--card", "--popover", "--border", "--destructive", "--success",
  "--ansi-0", "--ansi-15",
];

function modeBlock(css: string, mode: "light" | "dark"): string {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  return rules
    .filter(([, selector]) =>
      mode === "dark"
        ? selector.includes(".dark")
        : selector.includes(".light") || selector.includes(":root:not(.dark)"),
    )
    .map(([, , body]) => body)
    .join("\n");
}

describe("built-in themes", () => {
  it("carries Paul's full list on every Mac, without duplicates", () => {
    expect([...BUILTIN_THEME_IDS]).toEqual([
      "default", "nord", "dracula", "solarized", "gruvbox", "catppuccin",
      "tokyo-neon", "catppuccin-macchiato", "gothic-noir", "oxblood",
      "dune", "sandbar", "parchment", "ember-deep", "rose-pine",
      "everforest", "radar", "dusty-mauve", "mauve-rose",
    ]);
    expect(builtInThemes.map((t) => t.id)).toEqual([...BUILTIN_THEME_IDS]);
    expect(new Set(BUILTIN_THEME_IDS).size).toBe(BUILTIN_THEME_IDS.length);
  });

  it("gives every theme metadata, a code pairing, and required tokens in both modes", () => {
    for (const id of BUILTIN_THEME_IDS) {
      const meta = builtInThemes.find((t) => t.id === id);
      expect(meta?.name, id).toBeTruthy();
      expect(meta?.description, id).toBeTruthy();
      expect(builtInPaletteCodeThemes[id]?.dark, id).toBeTruthy();
      expect(builtInPaletteCodeThemes[id]?.light, id).toBeTruthy();
      // Upstream palettes are sparse overlays on the base theme; Paul's
      // promoted themes carry the full token set in both modes.
      if (!["tokyo-neon","catppuccin-macchiato","gothic-noir","oxblood","dune","sandbar","parchment","ember-deep","rose-pine","everforest","radar","dusty-mauve","mauve-rose"].includes(id)) continue;
      for (const mode of ["light", "dark"] as const) {
        const block = modeBlock(builtInThemeCss[id], mode);
        // Some upstream palettes share ANSI tokens across modes via :root;
        // accept a token defined anywhere only for ansi, require the rest per mode.
        for (const token of REQUIRED) {
          const present = block.includes(`${token}:`) ||
            (token.startsWith("--ansi") && builtInThemeCss[id].includes(`${token}:`));
          expect(present, `${id} ${mode} ${token}`).toBe(true);
        }
      }
    }
  });

  it("lets no theme change the type size: Oxblood reads like every other one", () => {
    // Paul 2026-12-17: Oxblood alone carried :root { font-size: 17px } from
    // 2026-12-14, which stepped the whole rem scale up a notch and knocked
    // the layout about. A palette is colours (and, for the beige set, a
    // family); size belongs to the app.
    for (const id of BUILTIN_THEME_IDS) {
      const css = builtInThemeCss[id].replace(/\/\*[\s\S]*?\*\//g, "");
      expect(css, id).not.toMatch(/(^|[^-\w])font-size\s*:/);
      expect(css, id).not.toMatch(/(^|[^-\w])line-height\s*:/);
      expect(css, id).not.toMatch(/--text-(2xs|xs|sm|base|lg|xl)\b[^:]*:/);
    }
    // The cream that came with the size stays.
    expect(modeBlock(builtInThemeCss.oxblood, "dark")).toContain("--ink: #f4f1e8");
  });

  it("keeps Gothic Noir dark on Paul's Gothic B window with cream text", () => {
    // Paul 2026-12-18 gave #26241E and the cream #F7EFDA, then picked the
    // darker Gothic B #1D1B16 from renderings of his own screenshot for
    // build 58, cream unchanged. Both anchors are his exact hexes; the
    // panels blend into the canvas, so none of them can come back as a
    // near-black hole if the canvas moves again.
    const dark = modeBlock(builtInThemeCss["gothic-noir"], "dark");
    expect(dark).toContain("--canvas: #1d1b16;");
    expect(dark).toContain("--ink: #f7efda;");
    for (const token of ["card", "popover", "menu-surface"]) {
      expect(dark, token).toMatch(
        new RegExp(`--${token}: color-mix\\(in oklab, #5c4e4e \\d+%, var\\(--canvas\\)\\);`),
      );
    }
    for (const token of ["muted", "readback", "subtle"]) {
      expect(dark, token).toMatch(
        new RegExp(`--${token}-foreground: color-mix\\(in oklch, var\\(--ink\\) \\d+%, var\\(--canvas\\)\\);`),
      );
    }
    // Build 60, Paul's own rendering: a cool grey frame around the warm
    // centre, superseding build 58's burgundy bubble. The sidebar is
    // neutral charcoal with neutral steps above it, his bubbles are grey,
    // and the composer is the warm literal from the rendering rather than
    // a mix that would drift. The taupe identity and the light half stay.
    expect(dark).toContain("--primary: #988686;");
    expect(dark).toContain("--sidebar: #1b1b1b;");
    expect(dark).toContain("--sidebar-accent: #2c2c2d;");
    expect(dark).toContain("--sidebar-border: #343434;");
    expect(dark).toContain("--user-bubble: #242425;");
    expect(dark).toContain("--composer: #27251f;");
    expect(dark).not.toContain("#35272a");
    expect(dark).not.toContain("#322929");
    expect(dark).toContain(
      "--state-active: color-mix(in oklab, #988686 16%, transparent);",
    );
    expect(modeBlock(builtInThemeCss["gothic-noir"], "light")).not.toContain(
      "--user-bubble",
    );
    expect(modeBlock(builtInThemeCss["gothic-noir"], "light")).toContain(
      "--canvas: #d1d0d0;",
    );
  });

  it("keeps the beige set serif on Default", () => {
    for (const id of ["dune", "sandbar", "parchment"] as const) {
      expect(builtInThemeCss[id]).toContain('--font-sans: "IBM Plex Serif"');
    }
  });

  it("makes same-named custom folders harmless: built-in ids win the listing", () => {
    // listCustomThemeNames filters through this schema, so a leftover
    // ~/.gui-cloudroom/theme/dune folder is skipped, never an error.
    for (const id of BUILTIN_THEME_IDS) {
      expect(customThemeNameSchema.safeParse(id).success, id).toBe(false);
    }
    expect(customThemeNameSchema.safeParse("my-own-theme").success).toBe(true);
  });
});
