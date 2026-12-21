export const dustyMauveThemeCss = `
/* Built-in palette (2026-12-17): promoted verbatim from Paul's runtime theme 'dusty-mauve' so both Macs carry the same list without copied folders. A same-named custom folder is ignored by the custom-theme listing (built-in ids win), so startup stays safe. */
/* Dusty Mauve — Paul's palette (hexes printed on his image: a pure mauve ramp, no accent colour) */
/* Custom theme for War Room — drop-in preview file, both modes. */
/* Deviation note: All five ramp colours are used verbatim in identity roles: #F7F2F3 / #2A2023 are the canvas/ink pair in both halves, #6C545A is the light primary and muted-foreground (6.2:1 against the blush foreground), #B5A0A4 is the dark primary and the light subtle-foreground, #E1D4D6 appears as ansi-15 (light) and ansi-7 (dark). */
/* Deviation note: Dark primary is the ramp's mid mauve #B5A0A4 with the near-black #2A2023 as foreground (6.4:1). The deep mauve #6C545A sits too close to the near-black canvas (~1.6:1 against it) to read as an interactive element in dark mode, so the dark half promotes the ramp's mid tone instead of darkening or lightening anything. */
/* Deviation note: The ramp has no second hue and no red/amber/green: the timeline accent is a derived plum-rose (#7D5566 light / #B57E93 dark), and destructive (dusty brick), warning (ochre), success (sage) and the ANSI hues are all derived desaturated in-family — nothing saturated, to keep the dusty character. Remaining text tiers (#8A7379, #CDB9BD, #54444A) are blends of the ramp endpoints. */
/* Surface note (round 3): Light — sidebar = the ramp's own #E1D4D6 verbatim, rows = mid-mauve blend; composer/cards = ramp tints; selection = plum-rose wash; user bubble = mid-mauve wash. */
/* Surface note (round 3): Dark — sidebar = deep mauve #6C545A blended into the near-black canvas; composer/cards = mauve tints; selection = plum-rose wash; user bubble = deep-mauve wash. */

:root, .light {
  /* Anchors */
  --canvas: #f7f2f3;
  --ink: #2a2023;
  /* Accent */
  --primary: #6c545a;
  --primary-foreground: #f7f2f3;
  --timeline-accent: #7d5566;
  --file-accent: var(--timeline-accent);
  /* Text tiers */
  --muted-foreground: #6c545a;
  --readback-foreground: #8a7379;
  --subtle-foreground: #b5a0a4;
  /* Semantic */
  --destructive: #9e4f4c;
  --destructive-foreground: #f7f2f3;
  --destructive-text: #9e4f4c;
  --warning: #a67c3d;
  --warning-text: #7d5a1e;
  --attention: #a05a72;
  --success: #5f7355;
  --diff-added: #5f7355;
  --diff-removed: #9e4f4c;
  --pr-merged: #7d5566;
  /* Terminal (ANSI) */
  --ansi-0: #6c545a;
  --ansi-1: #9e4f4c;
  --ansi-2: #5f7355;
  --ansi-3: #a67c3d;
  --ansi-4: #6e5a72;
  --ansi-5: #96566e;
  --ansi-6: #5f7a76;
  --ansi-7: #b5a0a4;
  --ansi-8: #2a2023;
  --ansi-9: #b5635f;
  --ansi-10: #7c9070;
  --ansi-11: #c09a58;
  --ansi-12: #8a7396;
  --ansi-13: #b57e93;
  --ansi-14: #7fa098;
  --ansi-15: #e1d4d6;
  /* Terminal bg-fg */
  --ansi-bg-fg-0: #f7f2f3;
  --ansi-bg-fg-1: #f7f2f3;
  --ansi-bg-fg-2: #f7f2f3;
  --ansi-bg-fg-3: #2a2023;
  --ansi-bg-fg-4: #f7f2f3;
  --ansi-bg-fg-5: #f7f2f3;
  --ansi-bg-fg-6: #f7f2f3;
  --ansi-bg-fg-7: #2a2023;
  --ansi-bg-fg-8: #f7f2f3;
  --ansi-bg-fg-9: #f7f2f3;
  --ansi-bg-fg-10: #2a2023;
  --ansi-bg-fg-11: #2a2023;
  --ansi-bg-fg-12: #f7f2f3;
  --ansi-bg-fg-13: #2a2023;
  --ansi-bg-fg-14: #2a2023;
  --ansi-bg-fg-15: #2a2023;
  /* Surfaces (round 3) — palette colours given surface jobs; see header notes. */
  --sidebar: #e1d4d6;
  --sidebar-accent: #d9cdcf;
  --sidebar-border: color-mix(in oklab, #6c545a 26%, var(--canvas));
  --composer: #f4f0f1;
  --card: #ede5e6;
  --popover: #ede5e6;
  --menu-surface: #f3eeef;
  --menu-border: color-mix(in oklab, #6c545a 30%, transparent);
  --secondary: color-mix(in oklab, #6c545a 12%, var(--canvas));
  --accent: color-mix(in oklab, #7d5566 12%, var(--canvas));
  --muted: color-mix(in oklab, #6c545a 18%, var(--canvas));
  --state-hover: color-mix(in oklab, #6c545a 9%, transparent);
  --state-active: color-mix(in oklab, #7d5566 16%, transparent);
  --surface-selected: color-mix(in oklab, #7d5566 15%, transparent);
  --surface-selected-border: color-mix(in oklab, #7d5566 38%, transparent);
  --text-selection: color-mix(in oklab, #7d5566 30%, transparent);
  --surface-recessed: color-mix(in oklab, #b5a0a4 13%, transparent);
  --surface-recessed-solid: color-mix(in oklab, #b5a0a4 13%, var(--canvas));
  --surface-recessed-soft-solid: color-mix(in oklab, #b5a0a4 8%, var(--canvas));
  --surface-raised: color-mix(in oklab, #6c545a 5%, transparent);
  --surface-raised-solid: color-mix(in oklab, #6c545a 5%, var(--canvas));
  --border: color-mix(in oklab, #6c545a 26%, var(--canvas));
  --border-hairline: color-mix(in oklab, #6c545a 30%, var(--canvas));
  --border-seam: color-mix(in oklab, #6c545a 15%, var(--canvas));
  --input: color-mix(in oklab, #6c545a 40%, var(--canvas));
  --pill-surface: linear-gradient(color-mix(in oklab, #6c545a 15%, transparent), color-mix(in oklab, #6c545a 15%, transparent));
  --pill-surface-selected: linear-gradient(to bottom, color-mix(in oklab, #7d5566 17%, var(--canvas)), color-mix(in oklab, #7d5566 20%, var(--canvas)));
  --pill-surface-selected-border: color-mix(in oklab, #7d5566 32%, var(--canvas));
  --sidebar-search-match: color-mix(in oklab, #a05a72 26%, var(--canvas));
  --sidebar-search-match-border: color-mix(in oklab, #a05a72 42%, var(--canvas));
}

.dark {
  /* Anchors */
  --canvas: #2a2023;
  --ink: #f7f2f3;
  /* Accent */
  --primary: #b5a0a4;
  --primary-foreground: #2a2023;
  --timeline-accent: #b57e93;
  --file-accent: var(--timeline-accent);
  /* Text tiers */
  --muted-foreground: #cdb9bd;
  --readback-foreground: #b5a0a4;
  --subtle-foreground: #8a7379;
  /* Semantic */
  --destructive: #c47a72;
  --destructive-foreground: #2a2023;
  --destructive-text: #c47a72;
  --warning: #c09a58;
  --warning-text: #c09a58;
  --attention: #c08ca0;
  --success: #93a583;
  --diff-added: #93a583;
  --diff-removed: #c47a72;
  --pr-merged: #b57e93;
  /* Terminal (ANSI) */
  --ansi-0: #54444a;
  --ansi-1: #c47a72;
  --ansi-2: #93a583;
  --ansi-3: #c09a58;
  --ansi-4: #9a86a8;
  --ansi-5: #c08ca0;
  --ansi-6: #8fb3ac;
  --ansi-7: #e1d4d6;
  --ansi-8: #8a7379;
  --ansi-9: #d69a90;
  --ansi-10: #aec29e;
  --ansi-11: #d4b478;
  --ansi-12: #b3a0c2;
  --ansi-13: #d3a3b5;
  --ansi-14: #a9c6bf;
  --ansi-15: #f7f2f3;
  /* Terminal bg-fg */
  --ansi-bg-fg-0: #f7f2f3;
  --ansi-bg-fg-1: #2a2023;
  --ansi-bg-fg-2: #2a2023;
  --ansi-bg-fg-3: #2a2023;
  --ansi-bg-fg-4: #2a2023;
  --ansi-bg-fg-5: #2a2023;
  --ansi-bg-fg-6: #2a2023;
  --ansi-bg-fg-7: #2a2023;
  --ansi-bg-fg-8: #f7f2f3;
  --ansi-bg-fg-9: #2a2023;
  --ansi-bg-fg-10: #2a2023;
  --ansi-bg-fg-11: #2a2023;
  --ansi-bg-fg-12: #2a2023;
  --ansi-bg-fg-13: #2a2023;
  --ansi-bg-fg-14: #2a2023;
  --ansi-bg-fg-15: #2a2023;
  /* Surfaces (round 3) — palette colours given surface jobs; see header notes. */
  --sidebar: #48373c;
  --sidebar-accent: #5c444c;
  --sidebar-border: color-mix(in oklab, #b5a0a4 26%, var(--canvas));
  --composer: #372a2e;
  --card: #32262a;
  --popover: #32262a;
  --menu-surface: #3e3337;
  --menu-border: color-mix(in oklab, #b5a0a4 30%, transparent);
  --secondary: color-mix(in oklab, #b5a0a4 12%, var(--canvas));
  --accent: color-mix(in oklab, #b57e93 12%, var(--canvas));
  --muted: color-mix(in oklab, #b5a0a4 18%, var(--canvas));
  --state-hover: color-mix(in oklab, #b5a0a4 9%, transparent);
  --state-active: color-mix(in oklab, #b57e93 16%, transparent);
  --surface-selected: color-mix(in oklab, #b57e93 20%, transparent);
  --surface-selected-border: color-mix(in oklab, #b57e93 38%, transparent);
  --text-selection: color-mix(in oklab, #b57e93 30%, transparent);
  --surface-recessed: color-mix(in oklab, #6c545a 13%, transparent);
  --surface-recessed-solid: color-mix(in oklab, #6c545a 13%, var(--canvas));
  --surface-recessed-soft-solid: color-mix(in oklab, #6c545a 8%, var(--canvas));
  --surface-raised: color-mix(in oklab, #b5a0a4 5%, transparent);
  --surface-raised-solid: color-mix(in oklab, #b5a0a4 5%, var(--canvas));
  --border: color-mix(in oklab, #b5a0a4 26%, var(--canvas));
  --border-hairline: color-mix(in oklab, #b5a0a4 30%, var(--canvas));
  --border-seam: color-mix(in oklab, #b5a0a4 15%, var(--canvas));
  --input: color-mix(in oklab, #b5a0a4 40%, var(--canvas));
  --pill-surface: linear-gradient(color-mix(in oklab, #b5a0a4 15%, transparent), color-mix(in oklab, #b5a0a4 15%, transparent));
  --pill-surface-selected: linear-gradient(to bottom, color-mix(in oklab, #b57e93 17%, var(--canvas)), color-mix(in oklab, #b57e93 20%, var(--canvas)));
  --pill-surface-selected-border: color-mix(in oklab, #b57e93 32%, var(--canvas));
  --sidebar-search-match: color-mix(in oklab, #c08ca0 26%, var(--canvas));
  --sidebar-search-match-border: color-mix(in oklab, #c08ca0 42%, var(--canvas));
}
`;
