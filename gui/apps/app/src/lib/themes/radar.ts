export const radarThemeCss = `
/* Built-in palette (2026-12-17): promoted verbatim from Paul's runtime theme 'radar' so both Macs carry the same list without copied folders. A same-named custom folder is ignored by the custom-theme listing (built-in ids win), so startup stays safe. */
/* Radar — original War Room theme from the icon colourway (Pink #F4B8E4 / Graphite #45475A / Blue #1E66F5) */
/* Custom theme for War Room — drop-in preview file, both modes. */
/* Deviation note: Dark timeline-accent / ANSI blue: identity Blue #1E66F5 measures 3.2:1 on the dark graphite canvas; lightened minimally to #3E7CF6 for accent legibility. The light half keeps #1E66F5 verbatim (4.7:1 on its canvas). */
/* Deviation note: Light primary: raw icon Pink #F4B8E4 cannot pass with any foreground (1.9:1 vs white); deepened to #8D6A84 (blend 0.42 toward black) so it passes at 4.6:1 with a white foreground. The dark half uses the raw #F4B8E4 with the identity Graphite #45475A as primary-foreground (5.6:1). */
/* Deviation note: Original theme: only the three icon colours are given. Canvas #232330 and ink #F2E9F0 are graphite-family derivations (darkened Graphite / pink-tinted near-white); supporting hues (rose #FB7185, amber #FBBF24, mint #34D399, cyan #22D3EE) and all ANSI values are derived in-family and documented here as originals, not sampled values. */
/* Surface note (round 3): Light — sidebar = icon Pink at 26% over the canvas (a blush band), rows deepening the pink; composer/cards = pink tints; selection = deepened-pink wash; user bubble = raw pink wash. */
/* Surface note (round 3): Dark — sidebar = graphite band (identity Graphite blended into the canvas), rows stepping toward the Pink; composer/cards = graphite lifts; selection = pink wash; user bubble = pink wash. */

:root, .light {
  /* Anchors */
  --canvas: #fdf8fc;
  --ink: #45475a;
  /* Accent */
  --primary: #8d6a84;
  --primary-foreground: #ffffff;
  --timeline-accent: #1e66f5;
  --file-accent: var(--timeline-accent);
  /* Text tiers */
  --muted-foreground: #6e6a80;
  --readback-foreground: #8a8698;
  --subtle-foreground: #a5a1b3;
  /* Semantic */
  --destructive: #d6336c;
  --destructive-foreground: #ffffff;
  --destructive-text: #d6336c;
  --warning: #f59e0b;
  --warning-text: #b45309;
  --attention: #e85d9e;
  --success: #0e9f6e;
  --diff-added: #0e9f6e;
  --diff-removed: #d6336c;
  --pr-merged: #8d6a84;
  /* Terminal (ANSI) */
  --ansi-0: #45475a;
  --ansi-1: #d6336c;
  --ansi-2: #0e9f6e;
  --ansi-3: #b45309;
  --ansi-4: #1e66f5;
  --ansi-5: #c2437f;
  --ansi-6: #0e7490;
  --ansi-7: #a5a1b3;
  --ansi-8: #2e2e3a;
  --ansi-9: #e85d9e;
  --ansi-10: #10b981;
  --ansi-11: #d97706;
  --ansi-12: #3b82f6;
  --ansi-13: #e87fb8;
  --ansi-14: #06b6d4;
  --ansi-15: #74708a;
  /* Terminal bg-fg */
  --ansi-bg-fg-0: #fdf8fc;
  --ansi-bg-fg-1: #fdf8fc;
  --ansi-bg-fg-2: #fdf8fc;
  --ansi-bg-fg-3: #fdf8fc;
  --ansi-bg-fg-4: #fdf8fc;
  --ansi-bg-fg-5: #fdf8fc;
  --ansi-bg-fg-6: #fdf8fc;
  --ansi-bg-fg-7: #45475a;
  --ansi-bg-fg-8: #fdf8fc;
  --ansi-bg-fg-9: #fdf8fc;
  --ansi-bg-fg-10: #45475a;
  --ansi-bg-fg-11: #fdf8fc;
  --ansi-bg-fg-12: #fdf8fc;
  --ansi-bg-fg-13: #45475a;
  --ansi-bg-fg-14: #45475a;
  --ansi-bg-fg-15: #fdf8fc;
  /* Surfaces (round 3) — palette colours given surface jobs; see header notes. */
  --sidebar: #fbe7f6;
  --sidebar-accent: #f9d9f1;
  --sidebar-border: color-mix(in oklab, #1e66f5 26%, var(--canvas));
  --composer: #fefafd;
  --card: #fcf3fa;
  --popover: #fcf3fa;
  --menu-surface: #fdf7fc;
  --menu-border: color-mix(in oklab, #1e66f5 30%, transparent);
  --secondary: color-mix(in oklab, #1e66f5 12%, var(--canvas));
  --accent: color-mix(in oklab, #8d6a84 12%, var(--canvas));
  --muted: color-mix(in oklab, #1e66f5 18%, var(--canvas));
  --state-hover: color-mix(in oklab, #1e66f5 9%, transparent);
  --state-active: color-mix(in oklab, #8d6a84 16%, transparent);
  --surface-selected: color-mix(in oklab, #8d6a84 16%, transparent);
  --surface-selected-border: color-mix(in oklab, #8d6a84 38%, transparent);
  --text-selection: color-mix(in oklab, #8d6a84 30%, transparent);
  --surface-recessed: color-mix(in oklab, #f4b8e4 13%, transparent);
  --surface-recessed-solid: color-mix(in oklab, #f4b8e4 13%, var(--canvas));
  --surface-recessed-soft-solid: color-mix(in oklab, #f4b8e4 8%, var(--canvas));
  --surface-raised: color-mix(in oklab, #1e66f5 5%, transparent);
  --surface-raised-solid: color-mix(in oklab, #1e66f5 5%, var(--canvas));
  --border: color-mix(in oklab, #1e66f5 26%, var(--canvas));
  --border-hairline: color-mix(in oklab, #1e66f5 30%, var(--canvas));
  --border-seam: color-mix(in oklab, #1e66f5 15%, var(--canvas));
  --input: color-mix(in oklab, #1e66f5 40%, var(--canvas));
  --pill-surface: linear-gradient(color-mix(in oklab, #1e66f5 15%, transparent), color-mix(in oklab, #1e66f5 15%, transparent));
  --pill-surface-selected: linear-gradient(to bottom, color-mix(in oklab, #8d6a84 17%, var(--canvas)), color-mix(in oklab, #8d6a84 20%, var(--canvas)));
  --pill-surface-selected-border: color-mix(in oklab, #8d6a84 32%, var(--canvas));
  --sidebar-search-match: color-mix(in oklab, #e85d9e 26%, var(--canvas));
  --sidebar-search-match-border: color-mix(in oklab, #e85d9e 42%, var(--canvas));
}

.dark {
  /* Anchors */
  --canvas: #232330;
  --ink: #f2e9f0;
  /* Accent */
  --primary: #f4b8e4;
  --primary-foreground: #45475a;
  --timeline-accent: #3e7cf6;
  --file-accent: var(--timeline-accent);
  /* Text tiers */
  --muted-foreground: #b9b4c7;
  --readback-foreground: #9a94ab;
  --subtle-foreground: #74708a;
  /* Semantic */
  --destructive: #fb7185;
  --destructive-foreground: #232330;
  --destructive-text: #fb7185;
  --warning: #fbbf24;
  --warning-text: #fbbf24;
  --attention: #f28bb4;
  --success: #34d399;
  --diff-added: #34d399;
  --diff-removed: #fb7185;
  --pr-merged: #f4b8e4;
  /* Terminal (ANSI) */
  --ansi-0: #45475a;
  --ansi-1: #fb7185;
  --ansi-2: #34d399;
  --ansi-3: #fbbf24;
  --ansi-4: #3e7cf6;
  --ansi-5: #f4b8e4;
  --ansi-6: #22d3ee;
  --ansi-7: #e8e3ec;
  --ansi-8: #6e6a80;
  --ansi-9: #fda4af;
  --ansi-10: #6ee7b7;
  --ansi-11: #fcd34d;
  --ansi-12: #a8c3fa;
  --ansi-13: #f9cfec;
  --ansi-14: #67e8f9;
  --ansi-15: #c9c2d4;
  /* Terminal bg-fg */
  --ansi-bg-fg-0: #f2e9f0;
  --ansi-bg-fg-1: #232330;
  --ansi-bg-fg-2: #232330;
  --ansi-bg-fg-3: #232330;
  --ansi-bg-fg-4: #232330;
  --ansi-bg-fg-5: #232330;
  --ansi-bg-fg-6: #232330;
  --ansi-bg-fg-7: #232330;
  --ansi-bg-fg-8: #f2e9f0;
  --ansi-bg-fg-9: #232330;
  --ansi-bg-fg-10: #232330;
  --ansi-bg-fg-11: #232330;
  --ansi-bg-fg-12: #232330;
  --ansi-bg-fg-13: #232330;
  --ansi-bg-fg-14: #232330;
  --ansi-bg-fg-15: #232330;
  /* Surfaces (round 3) — palette colours given surface jobs; see header notes. */
  --sidebar: #363747;
  --sidebar-accent: #544c60;
  --sidebar-border: color-mix(in oklab, #3e7cf6 26%, var(--canvas));
  --composer: #2d2e3d;
  --card: #292938;
  --popover: #292938;
  --menu-surface: #363644;
  --menu-border: color-mix(in oklab, #3e7cf6 30%, transparent);
  --secondary: color-mix(in oklab, #3e7cf6 12%, var(--canvas));
  --accent: color-mix(in oklab, #f4b8e4 12%, var(--canvas));
  --muted: color-mix(in oklab, #3e7cf6 18%, var(--canvas));
  --state-hover: color-mix(in oklab, #3e7cf6 9%, transparent);
  --state-active: color-mix(in oklab, #f4b8e4 16%, transparent);
  --surface-selected: color-mix(in oklab, #f4b8e4 18%, transparent);
  --surface-selected-border: color-mix(in oklab, #f4b8e4 38%, transparent);
  --text-selection: color-mix(in oklab, #f4b8e4 30%, transparent);
  --surface-recessed: color-mix(in oklab, #f4b8e4 13%, transparent);
  --surface-recessed-solid: color-mix(in oklab, #f4b8e4 13%, var(--canvas));
  --surface-recessed-soft-solid: color-mix(in oklab, #f4b8e4 8%, var(--canvas));
  --surface-raised: color-mix(in oklab, #3e7cf6 5%, transparent);
  --surface-raised-solid: color-mix(in oklab, #3e7cf6 5%, var(--canvas));
  --border: color-mix(in oklab, #3e7cf6 26%, var(--canvas));
  --border-hairline: color-mix(in oklab, #3e7cf6 30%, var(--canvas));
  --border-seam: color-mix(in oklab, #3e7cf6 15%, var(--canvas));
  --input: color-mix(in oklab, #3e7cf6 40%, var(--canvas));
  --pill-surface: linear-gradient(color-mix(in oklab, #3e7cf6 15%, transparent), color-mix(in oklab, #3e7cf6 15%, transparent));
  --pill-surface-selected: linear-gradient(to bottom, color-mix(in oklab, #f4b8e4 17%, var(--canvas)), color-mix(in oklab, #f4b8e4 20%, var(--canvas)));
  --pill-surface-selected-border: color-mix(in oklab, #f4b8e4 32%, var(--canvas));
  --sidebar-search-match: color-mix(in oklab, #f28bb4 26%, var(--canvas));
  --sidebar-search-match-border: color-mix(in oklab, #f28bb4 42%, var(--canvas));
}
`;
