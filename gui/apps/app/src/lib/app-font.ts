import { defaultAppFont, type AppFontId } from "@cloudroom/domain";

// War Room tweak #31: the Settings → Appearance font selector. The choice is
// stored server-side as part of the appearance (AppTheme.font, the same flow
// as the palette and favicon color) and applied here by overriding the font
// tokens on the document root. An inline custom property beats every palette
// stylesheet, so the choice holds across palettes and across light/dark.
//
// Build 58 (Paul, 2026-12-18: "when I change a font it changes all the
// fonts? Text, mine and the LLM's response"): one choice governs everything.
// The picker used to set --font-sans only, while assistant answers were
// locked to --font-serif in app.css, so a font change moved the chrome and
// Paul's own messages and left the replies in Source Serif. An explicit
// choice now sets BOTH text tokens to the same stack, which covers the
// interface, Paul's bubbles, the replies with their markdown headings,
// lists and tables, and the composer (it inherits the body font; its code
// spans are font-mono). "default" removes the --font-sans override, so the
// palette's own family rules again -- IBM Plex Sans on most palettes, IBM
// Plex Serif on the beige set -- and aliases --font-serif to var(--font-sans)
// so the replies join it instead of staying split. Default is therefore no
// longer the old two-font look; picking Source Serif 4 brings that serif
// back, for everything. Stored choices need no migration: the id is the
// same, it just reaches further.
//
// Code is deliberately out of reach. Inline code and code blocks, diff
// cards, file paths and the composer code spans use --font-mono, the
// terminal reads --font-terminal, and the diff/source viewers carry their
// own monospace stack. Nothing here touches any of them.

export const APP_FONT_STORAGE_KEY = "room.appFont";

export type AppFontGroup = "Sans" | "Serif";

export interface AppFontOption {
  id: AppFontId;
  label: string;
  group: AppFontGroup;
  // The stack applied when this option is chosen. null = no override
  // (the "default" option): the theme's own --font-sans rules apply.
  stack: string | null;
  // The stack used to preview the option's label in the menu.
  previewStack: string;
}

const DEFAULT_FONT_STACK =
  '"IBM Plex Sans Variable", "IBM Plex Sans", Inter, sans-serif';

export const APP_FONT_OPTIONS: readonly AppFontOption[] = [
  {
    id: "default",
    label: "IBM Plex Sans",
    group: "Sans",
    stack: null,
    previewStack: DEFAULT_FONT_STACK,
  },
  {
    id: "inter",
    label: "Inter",
    group: "Sans",
    stack:
      '"Inter Variable", Inter, "IBM Plex Sans Variable", "IBM Plex Sans", sans-serif',
    previewStack:
      '"Inter Variable", Inter, "IBM Plex Sans Variable", "IBM Plex Sans", sans-serif',
  },
  {
    id: "source-sans-3",
    label: "Source Sans 3",
    group: "Sans",
    stack: '"Source Sans 3 Variable", "Source Sans 3", sans-serif',
    previewStack: '"Source Sans 3 Variable", "Source Sans 3", sans-serif',
  },
  {
    id: "noto-sans",
    label: "Noto Sans",
    group: "Sans",
    stack: '"Noto Sans Variable", "Noto Sans", sans-serif',
    previewStack: '"Noto Sans Variable", "Noto Sans", sans-serif',
  },
  {
    id: "system",
    label: "System",
    group: "Sans",
    stack:
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    previewStack:
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  },
  {
    id: "source-serif-4",
    label: "Source Serif 4",
    group: "Serif",
    stack:
      '"Source Serif 4 Variable", "Source Serif 4", Charter, Georgia, serif',
    previewStack:
      '"Source Serif 4 Variable", "Source Serif 4", Charter, Georgia, serif',
  },
  {
    id: "ibm-plex-serif",
    label: "IBM Plex Serif",
    group: "Serif",
    stack: '"IBM Plex Serif", Georgia, serif',
    previewStack: '"IBM Plex Serif", Georgia, serif',
  },
  {
    id: "charter",
    label: "Charter",
    group: "Serif",
    stack: 'Charter, "Bitstream Charter", Georgia, serif',
    previewStack: 'Charter, "Bitstream Charter", Georgia, serif',
  },
  {
    id: "georgia",
    label: "Georgia",
    group: "Serif",
    stack: 'Georgia, "Times New Roman", serif',
    previewStack: 'Georgia, "Times New Roman", serif',
  },
];

export function appFontOption(fontId: AppFontId): AppFontOption {
  return (
    APP_FONT_OPTIONS.find((option) => option.id === fontId) ??
    APP_FONT_OPTIONS[0]
  );
}

export function applyAppFont(fontId: AppFontId): void {
  if (typeof document === "undefined") return;
  const { stack } = appFontOption(fontId);
  if (stack === null) {
    document.documentElement.style.removeProperty("--font-sans");
    // The palette picks the family; reading text follows it live, including
    // when the palette changes underneath a default font choice.
    document.documentElement.style.setProperty(
      "--font-serif",
      "var(--font-sans)",
    );
  } else {
    document.documentElement.style.setProperty("--font-sans", stack);
    document.documentElement.style.setProperty("--font-serif", stack);
  }
  try {
    if (fontId === defaultAppFont) {
      localStorage.removeItem(APP_FONT_STORAGE_KEY);
    } else {
      localStorage.setItem(APP_FONT_STORAGE_KEY, fontId);
    }
  } catch {}
}

// Applies the locally cached choice before the system config loads, so a
// non-default font does not flash the default on launch. Called from
// main.tsx next to applyCachedAppThemeCss().
export function applyCachedAppFont(): void {
  if (typeof document === "undefined") return;
  let cached: string | null = null;
  try {
    cached = localStorage.getItem(APP_FONT_STORAGE_KEY);
  } catch {
    cached = null;
  }
  // No cache (or an unknown one) still needs the default applied, or the
  // first paint would show the old split look until the config arrives.
  const option = APP_FONT_OPTIONS.find((entry) => entry.id === cached);
  applyAppFont(option?.id ?? defaultAppFont);
}
