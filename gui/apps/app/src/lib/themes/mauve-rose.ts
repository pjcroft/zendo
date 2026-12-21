export const mauveRoseThemeCss = `
/* Built-in palette (2026-12-17): promoted verbatim from Paul's runtime theme 'mauve-rose' so both Macs carry the same list without copied folders. A same-named custom folder is ignored by the custom-theme listing (built-in ids win), so startup stays safe. */
/* Mauve Rose — Paul's palette (sampled from his image bars: dark plum, mauve, neutral grey, warm cream, dusty rose) */
/* Custom theme for War Room — drop-in preview file, both modes. */
/* Deviation note: All five sampled colours are used verbatim in identity roles: #3E2A33 / #F4E8D8 are the canvas/ink pair in both halves, #80656D is the light timeline-accent and muted-foreground, #B0ACAC carries the neutral text tiers (dark readback-foreground, light subtle-foreground, light ansi-7). */
/* Deviation note: The dusty rose #DC9191 is the PRIMARY in both halves, used raw: paired with the plum #3E2A33 as primary-foreground it passes the gate at 5.4:1 in both modes, so no darkening was needed. Attention is a rose tint in dark (#E8B4B4) and a deepened rose in light (#C47474) so the accent family stays visible beyond the primary buttons. */
/* Deviation note: The palette has no true red/amber/green/blue/cyan: destructive (brick), warning (warm amber echoing the cream), success (sage), ANSI blue (dusty violet) and ANSI cyan (dusty teal) are derived muted in-family. Light ansi-15 #EFE3D2 is a tint of the cream canvas (the raw cream is the canvas itself); dark ansi-0 #57404C is a plum surface blend. */
/* Surface note (round 3): Light — sidebar = dusty rose at 30% over the cream canvas, rows deepening the rose; composer = rose-kissed white; cards = grey-cream; selection = rose wash; user bubble = rose wash. */
/* Surface note (round 3): Dark — sidebar = mauve #80656D blended into the plum canvas, rows stepping toward the rose; composer/cards = mauve tints; selection = rose wash; user bubble = mauve wash. */

:root, .light {
  /* Anchors */
  --canvas: #f4e8d8;
  --ink: #3e2a33;
  /* Accent */
  --primary: #dc9191;
  --primary-foreground: #3e2a33;
  --timeline-accent: #80656d;
  --file-accent: var(--timeline-accent);
  /* Text tiers */
  --muted-foreground: #80656d;
  --readback-foreground: #97858a;
  --subtle-foreground: #b0acac;
  /* Semantic */
  --destructive: #a84a48;
  --destructive-foreground: #f4e8d8;
  --destructive-text: #a84a48;
  --warning: #b07e2e;
  --warning-text: #7d5a1e;
  --attention: #c47474;
  --success: #67784f;
  --diff-added: #67784f;
  --diff-removed: #a84a48;
  --pr-merged: #80656d;
  /* Terminal (ANSI) */
  --ansi-0: #80656d;
  --ansi-1: #a84a48;
  --ansi-2: #67784f;
  --ansi-3: #b07e2e;
  --ansi-4: #7a6a86;
  --ansi-5: #a86a7e;
  --ansi-6: #5f7a76;
  --ansi-7: #b0acac;
  --ansi-8: #3e2a33;
  --ansi-9: #c47474;
  --ansi-10: #84976b;
  --ansi-11: #c09a58;
  --ansi-12: #9787ac;
  --ansi-13: #c08ca0;
  --ansi-14: #7fa098;
  --ansi-15: #efe3d2;
  /* Terminal bg-fg */
  --ansi-bg-fg-0: #f4e8d8;
  --ansi-bg-fg-1: #f4e8d8;
  --ansi-bg-fg-2: #f4e8d8;
  --ansi-bg-fg-3: #3e2a33;
  --ansi-bg-fg-4: #f4e8d8;
  --ansi-bg-fg-5: #f4e8d8;
  --ansi-bg-fg-6: #f4e8d8;
  --ansi-bg-fg-7: #3e2a33;
  --ansi-bg-fg-8: #f4e8d8;
  --ansi-bg-fg-9: #3e2a33;
  --ansi-bg-fg-10: #3e2a33;
  --ansi-bg-fg-11: #3e2a33;
  --ansi-bg-fg-12: #3e2a33;
  --ansi-bg-fg-13: #3e2a33;
  --ansi-bg-fg-14: #3e2a33;
  --ansi-bg-fg-15: #3e2a33;
  /* Surfaces (round 3) — palette colours given surface jobs; see header notes. */
  --sidebar: #edcec3;
  --sidebar-accent: #e8bdb5;
  --sidebar-border: color-mix(in oklab, #80656d 26%, var(--canvas));
  --composer: #fcf6f6;
  --card: #e6dccf;
  --popover: #e6dccf;
  --menu-surface: #efe8e0;
  --menu-border: color-mix(in oklab, #80656d 30%, transparent);
  --secondary: color-mix(in oklab, #80656d 12%, var(--canvas));
  --accent: color-mix(in oklab, #dc9191 12%, var(--canvas));
  --muted: color-mix(in oklab, #80656d 18%, var(--canvas));
  --state-hover: color-mix(in oklab, #80656d 9%, transparent);
  --state-active: color-mix(in oklab, #dc9191 16%, transparent);
  --surface-selected: color-mix(in oklab, #dc9191 24%, transparent);
  --surface-selected-border: color-mix(in oklab, #dc9191 38%, transparent);
  --text-selection: color-mix(in oklab, #dc9191 30%, transparent);
  --surface-recessed: color-mix(in oklab, #dc9191 13%, transparent);
  --surface-recessed-solid: color-mix(in oklab, #dc9191 13%, var(--canvas));
  --surface-recessed-soft-solid: color-mix(in oklab, #dc9191 8%, var(--canvas));
  --surface-raised: color-mix(in oklab, #80656d 5%, transparent);
  --surface-raised-solid: color-mix(in oklab, #80656d 5%, var(--canvas));
  --border: color-mix(in oklab, #80656d 26%, var(--canvas));
  --border-hairline: color-mix(in oklab, #80656d 30%, var(--canvas));
  --border-seam: color-mix(in oklab, #80656d 15%, var(--canvas));
  --input: color-mix(in oklab, #80656d 40%, var(--canvas));
  --pill-surface: linear-gradient(color-mix(in oklab, #80656d 15%, transparent), color-mix(in oklab, #80656d 15%, transparent));
  --pill-surface-selected: linear-gradient(to bottom, color-mix(in oklab, #dc9191 17%, var(--canvas)), color-mix(in oklab, #dc9191 20%, var(--canvas)));
  --pill-surface-selected-border: color-mix(in oklab, #dc9191 32%, var(--canvas));
  --sidebar-search-match: color-mix(in oklab, #c47474 26%, var(--canvas));
  --sidebar-search-match-border: color-mix(in oklab, #c47474 42%, var(--canvas));
}

.dark {
  /* Anchors */
  --canvas: #3e2a33;
  --ink: #f4e8d8;
  /* Accent */
  --primary: #dc9191;
  --primary-foreground: #3e2a33;
  --timeline-accent: #a98b93;
  --file-accent: var(--timeline-accent);
  /* Text tiers */
  --muted-foreground: #d8c9b8;
  --readback-foreground: #b0acac;
  --subtle-foreground: #97858a;
  /* Semantic */
  --destructive: #ce7b74;
  --destructive-foreground: #3e2a33;
  --destructive-text: #ce7b74;
  --warning: #c99a4a;
  --warning-text: #c99a4a;
  --attention: #e8b4b4;
  --success: #9dae86;
  --diff-added: #9dae86;
  --diff-removed: #ce7b74;
  --pr-merged: #a98b93;
  /* Terminal (ANSI) */
  --ansi-0: #57404c;
  --ansi-1: #ce7b74;
  --ansi-2: #9dae86;
  --ansi-3: #c99a4a;
  --ansi-4: #9a8ca8;
  --ansi-5: #c99bb0;
  --ansi-6: #87a8a0;
  --ansi-7: #d8cfc4;
  --ansi-8: #80656d;
  --ansi-9: #e0a198;
  --ansi-10: #b4c49e;
  --ansi-11: #d9b878;
  --ansi-12: #b3a3c4;
  --ansi-13: #dcb3c4;
  --ansi-14: #a9c6bf;
  --ansi-15: #f4e8d8;
  /* Terminal bg-fg */
  --ansi-bg-fg-0: #f4e8d8;
  --ansi-bg-fg-1: #3e2a33;
  --ansi-bg-fg-2: #3e2a33;
  --ansi-bg-fg-3: #3e2a33;
  --ansi-bg-fg-4: #3e2a33;
  --ansi-bg-fg-5: #3e2a33;
  --ansi-bg-fg-6: #3e2a33;
  --ansi-bg-fg-7: #3e2a33;
  --ansi-bg-fg-8: #f4e8d8;
  --ansi-bg-fg-9: #3e2a33;
  --ansi-bg-fg-10: #3e2a33;
  --ansi-bg-fg-11: #3e2a33;
  --ansi-bg-fg-12: #3e2a33;
  --ansi-bg-fg-13: #3e2a33;
  --ansi-bg-fg-14: #3e2a33;
  --ansi-bg-fg-15: #3e2a33;
  /* Surfaces (round 3) — palette colours given surface jobs; see header notes. */
  --sidebar: #563f48;
  --sidebar-accent: #6b4c54;
  --sidebar-border: color-mix(in oklab, #80656d 26%, var(--canvas));
  --composer: #4d3740;
  --card: #47323b;
  --popover: #47323b;
  --menu-surface: #523e47;
  --menu-border: color-mix(in oklab, #80656d 30%, transparent);
  --secondary: color-mix(in oklab, #80656d 12%, var(--canvas));
  --accent: color-mix(in oklab, #dc9191 12%, var(--canvas));
  --muted: color-mix(in oklab, #80656d 18%, var(--canvas));
  --state-hover: color-mix(in oklab, #80656d 9%, transparent);
  --state-active: color-mix(in oklab, #dc9191 16%, transparent);
  --surface-selected: color-mix(in oklab, #dc9191 20%, transparent);
  --surface-selected-border: color-mix(in oklab, #dc9191 38%, transparent);
  --text-selection: color-mix(in oklab, #dc9191 30%, transparent);
  --surface-recessed: color-mix(in oklab, #80656d 13%, transparent);
  --surface-recessed-solid: color-mix(in oklab, #80656d 13%, var(--canvas));
  --surface-recessed-soft-solid: color-mix(in oklab, #80656d 8%, var(--canvas));
  --surface-raised: color-mix(in oklab, #80656d 5%, transparent);
  --surface-raised-solid: color-mix(in oklab, #80656d 5%, var(--canvas));
  --border: color-mix(in oklab, #80656d 26%, var(--canvas));
  --border-hairline: color-mix(in oklab, #80656d 30%, var(--canvas));
  --border-seam: color-mix(in oklab, #80656d 15%, var(--canvas));
  --input: color-mix(in oklab, #80656d 40%, var(--canvas));
  --pill-surface: linear-gradient(color-mix(in oklab, #80656d 15%, transparent), color-mix(in oklab, #80656d 15%, transparent));
  --pill-surface-selected: linear-gradient(to bottom, color-mix(in oklab, #dc9191 17%, var(--canvas)), color-mix(in oklab, #dc9191 20%, var(--canvas)));
  --pill-surface-selected-border: color-mix(in oklab, #dc9191 32%, var(--canvas));
  --sidebar-search-match: color-mix(in oklab, #e8b4b4 26%, var(--canvas));
  --sidebar-search-match-border: color-mix(in oklab, #e8b4b4 42%, var(--canvas));
}
`;
