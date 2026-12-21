import { z } from "zod";
import {
  defaultResolvedCodeTheme,
  resolvedCodeThemeSchema,
} from "./code-theme.js";

const builtInThemeIdSchema = z.enum([
  "default",
  "nord",
  "dracula",
  "solarized",
  "gruvbox",
  "catppuccin",
  "tokyo-neon",
  "catppuccin-macchiato",
  "gothic-noir",
  "oxblood",
  "dune",
  "sandbar",
  "parchment",
  "ember-deep",
  "rose-pine",
  "everforest",
  "radar",
  "dusty-mauve",
  "mauve-rose",
]);
export type BuiltInThemeId = z.infer<typeof builtInThemeIdSchema>;

interface BuiltInThemeMeta {
  id: BuiltInThemeId;
  name: string;
  description: string;
}

export const builtInThemes: readonly BuiltInThemeMeta[] = [
  { id: "default", name: "Default", description: "The standard Zendo look" },
  { id: "nord", name: "Nord", description: "Cool, muted arctic blues" },
  {
    id: "dracula",
    name: "Dracula",
    description: "Dark, high-contrast purple and pink",
  },
  {
    id: "solarized",
    name: "Solarized",
    description: "Balanced light and dark (Schoonover palette)",
  },
  { id: "gruvbox", name: "Gruvbox", description: "Warm retro earth tones" },
  {
    id: "catppuccin",
    name: "Catppuccin",
    description: "Soothing pastel — Latte light, Mocha dark",
  },
  {
    id: "tokyo-neon",
    name: "Tokyo Neon",
    description: "Deep purple night, cyan and raspberry (Paul's palette)",
  },
  {
    id: "catppuccin-macchiato",
    name: "Catppuccin Macchiato",
    description: "Official Catppuccin — Latte light, Macchiato dark",
  },
  {
    id: "gothic-noir",
    name: "Gothic Noir",
    description: "Warm cream and taupe on brown-grey (Paul's palette)",
  },
  {
    id: "oxblood",
    name: "Oxblood",
    description: "Dracula with oxblood red instead of purple (Paul's palette)",
  },
  { id: "dune", name: "Dune", description: "Cream canvas, sand sidebar, bronze and espresso, serif (Paul's palette)" },
  { id: "sandbar", name: "Sandbar", description: "Deep warm brown and sand ink, serif (Paul's palette)" },
  { id: "parchment", name: "Parchment", description: "Ivory canvas with a strong sand band, serif (Paul's palette)" },
  { id: "ember-deep", name: "Ember Deep", description: "Deep teal-green with pale teal and ember orange (Paul's palette)" },
  { id: "rose-pine", name: "Rosé Pine", description: "Rosé Pine dark with Dawn light" },
  { id: "everforest", name: "Everforest", description: "Soft forest greens, medium contrast in both modes" },
  { id: "radar", name: "Radar", description: "Graphite, pink and blue from the original icon colourway" },
  { id: "dusty-mauve", name: "Dusty Mauve", description: "A pure mauve ramp with no accent colour (Paul's palette)" },
  { id: "mauve-rose", name: "Mauve Rose", description: "Dark plum, mauve, warm cream and dusty rose (Paul's palette)" },
];

export const BUILTIN_THEME_IDS = builtInThemeIdSchema.options;

export function isBuiltInThemeId(id: string): id is BuiltInThemeId {
  return (BUILTIN_THEME_IDS as readonly string[]).includes(id);
}

export const customThemeNameSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(
    /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/,
    "Custom theme names may use letters, digits, '.', '_', and '-' and cannot start with '.'",
  )
  .refine((name) => name !== "." && name !== "..", "Invalid custom theme name")
  .refine(
    (name) => !isBuiltInThemeId(name),
    "Custom theme name collides with a built-in palette id",
  );

export const CUSTOM_THEME_CSS_MAX_LENGTH = 256_000;

export const FAVICON_COLORS = [
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
] as const;
export type FaviconColor = (typeof FAVICON_COLORS)[number];

export const faviconColorPreferenceSchema = z.enum([
  "default",
  ...FAVICON_COLORS,
]);
export type FaviconColorPreference = z.infer<
  typeof faviconColorPreferenceSchema
>;

export const defaultFaviconColor: FaviconColorPreference = "default";

// War Room tweak #31: the selectable UI font (Settings → Appearance → Font).
// "default" is the shipped look (IBM Plex Sans); the renderer maps each id to
// a font stack in apps/app/src/lib/app-font.ts. Reading text keeps its own
// serif token and is not affected by this choice.
export const appFontIdSchema = z.enum([
  "default",
  "inter",
  "source-sans-3",
  "noto-sans",
  "system",
  "source-serif-4",
  "ibm-plex-serif",
  "charter",
  "georgia",
]);
export type AppFontId = z.infer<typeof appFontIdSchema>;

export const defaultAppFont: AppFontId = "default";

export const appThemeSchema = z.object({
  themeId: z.string().min(1),
  customCss: z.string().max(CUSTOM_THEME_CSS_MAX_LENGTH).nullable(),
  faviconColor: faviconColorPreferenceSchema,
  font: appFontIdSchema.default(defaultAppFont),
  resolvedCodeTheme: resolvedCodeThemeSchema.default(defaultResolvedCodeTheme),
});
export type AppTheme = z.infer<typeof appThemeSchema>;

export const pluginThemeMetaSchema = z.object({
  id: z.string().min(1),
  pluginId: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable(),
});
export type PluginThemeMeta = z.infer<typeof pluginThemeMetaSchema>;

const PLUGIN_THEME_ID_PREFIX = "plugin:";

export function formatPluginThemeId(pluginId: string, themeId: string): string {
  return `${PLUGIN_THEME_ID_PREFIX}${pluginId}:${themeId}`;
}

export const appThemeSelectionSchema = z.object({
  themeId: z.string().min(1),
  faviconColor: faviconColorPreferenceSchema,
  font: appFontIdSchema,
});
export type AppThemeSelection = z.infer<typeof appThemeSelectionSchema>;

export const defaultAppTheme: AppTheme = {
  // War Room: Catppuccin (Latte light / Frappé dark) is the default theme.
  themeId: "catppuccin",
  customCss: null,
  faviconColor: defaultFaviconColor,
  font: defaultAppFont,
  resolvedCodeTheme: defaultResolvedCodeTheme,
};
