export const rosePineThemeCss = `
/* Built-in palette (2026-12-17): promoted verbatim from Paul's runtime theme 'rose-pine' so both Macs carry the same list without copied folders. A same-named custom folder is ignored by the custom-theme listing (built-in ids win), so startup stays safe. */
/* Rosé Pine (dark) + Rosé Pine Dawn (light) — published palette */
/* Custom theme for War Room — drop-in preview file, both modes. */
/* Deviation note: Dawn primary: published Iris #907AA9 is 3.5:1 on the Dawn canvas with a light foreground, so it is darkened minimally to #7A678F (blend 0.15 toward black) to pass the 4.5:1 gate. */
/* Deviation note: Dawn ink: published Text #575279 measures 6.6:1 on the Dawn canvas, below the 7:1 body-text bar; darkened minimally to #534F74. */
/* Deviation note: Dark ANSI set is the published Rosé Pine terminal mapping (Pine #31748F in the green slot, Foam as blue, Rose as cyan). Dawn publishes no canonical ANSI set: the light ANSI values are Dawn's own accents in the same role assignments, with Dawn highlight tones in slots 7/15 (the Latte pattern). */
/* Deviation note: Dawn subtle-foreground #B0A9BC is a derived tint (Dawn publishes only two grey tiers); Dawn warning-text #A86A0B is Gold darkened for legibility, mirroring built-in Latte's darkened-yellow precedent. */
/* Surface note (round 3): Light — sidebar = Foam fitted near-white (see fit note), rows stepping toward Rose; composer = rose-kissed white; cards = foam tints; selection = rose wash; user bubble = iris wash. */
/* Surface note (round 3): Dark — sidebar = Pine #31748F blended into the canvas (deep pine-blue), rows stepping toward Foam; composer = iris lift; cards = pine tints; selection = rose wash; user bubble = iris wash. */
/* Surface fit note (round 3, light): Dawn's ink measures only 7.0:1 on its own canvas, so every light surface here is fitted toward white until ink clears 7.3:1 (sidebar 77%, card 39%, composer 4% of the way); the palette colour therefore reads as a cool hint in the sidebar and lives at full strength in the row step, selection and accent fills. */

:root, .light {
  /* Anchors */
  --canvas: #faf4ed;
  --ink: #534f74;
  /* Accent */
  --primary: #7a678f;
  --primary-foreground: #faf4ed;
  --timeline-accent: #56949f;
  --file-accent: var(--timeline-accent);
  /* Text tiers */
  --muted-foreground: #797593;
  --readback-foreground: #9893a5;
  --subtle-foreground: #b0a9bc;
  /* Semantic */
  --destructive: #b4637a;
  --destructive-foreground: #faf4ed;
  --destructive-text: #b4637a;
  --warning: #ea9d34;
  --warning-text: #a86a0b;
  --attention: #d7827e;
  --success: #286983;
  --diff-added: #286983;
  --diff-removed: #b4637a;
  --pr-merged: #907aa9;
  /* Terminal (ANSI) */
  --ansi-0: #797593;
  --ansi-1: #b4637a;
  --ansi-2: #286983;
  --ansi-3: #ea9d34;
  --ansi-4: #56949f;
  --ansi-5: #907aa9;
  --ansi-6: #d7827e;
  --ansi-7: #cecacd;
  --ansi-8: #575279;
  --ansi-9: #b4637a;
  --ansi-10: #286983;
  --ansi-11: #ea9d34;
  --ansi-12: #56949f;
  --ansi-13: #907aa9;
  --ansi-14: #d7827e;
  --ansi-15: #dfdad9;
  /* Terminal bg-fg */
  --ansi-bg-fg-0: #faf4ed;
  --ansi-bg-fg-1: #faf4ed;
  --ansi-bg-fg-2: #faf4ed;
  --ansi-bg-fg-3: #575279;
  --ansi-bg-fg-4: #faf4ed;
  --ansi-bg-fg-5: #faf4ed;
  --ansi-bg-fg-6: #faf4ed;
  --ansi-bg-fg-7: #575279;
  --ansi-bg-fg-8: #faf4ed;
  --ansi-bg-fg-9: #faf4ed;
  --ansi-bg-fg-10: #faf4ed;
  --ansi-bg-fg-11: #575279;
  --ansi-bg-fg-12: #faf4ed;
  --ansi-bg-fg-13: #faf4ed;
  --ansi-bg-fg-14: #faf4ed;
  --ansi-bg-fg-15: #575279;
  /* Surfaces (round 3) — palette colours given surface jobs; see header notes. */
  --sidebar: #fafaf9;
  --sidebar-accent: #f4e4e3;
  --sidebar-border: color-mix(in oklab, #56949f 26%, var(--canvas));
  --composer: #fdf9f9;
  --card: #f8fbfb;
  --popover: #f8fbfb;
  --menu-surface: #fafcfc;
  --menu-border: color-mix(in oklab, #56949f 30%, transparent);
  --secondary: color-mix(in oklab, #56949f 12%, var(--canvas));
  --accent: color-mix(in oklab, #d7827e 12%, var(--canvas));
  --muted: color-mix(in oklab, #56949f 18%, var(--canvas));
  --state-hover: color-mix(in oklab, #56949f 9%, transparent);
  --state-active: color-mix(in oklab, #d7827e 16%, transparent);
  --surface-selected: color-mix(in oklab, #d7827e 20%, transparent);
  --surface-selected-border: color-mix(in oklab, #d7827e 38%, transparent);
  --text-selection: color-mix(in oklab, #d7827e 30%, transparent);
  --surface-recessed: color-mix(in oklab, #7a678f 13%, transparent);
  --surface-recessed-solid: color-mix(in oklab, #7a678f 13%, var(--canvas));
  --surface-recessed-soft-solid: color-mix(in oklab, #7a678f 8%, var(--canvas));
  --surface-raised: color-mix(in oklab, #56949f 5%, transparent);
  --surface-raised-solid: color-mix(in oklab, #56949f 5%, var(--canvas));
  --border: color-mix(in oklab, #56949f 26%, var(--canvas));
  --border-hairline: color-mix(in oklab, #56949f 30%, var(--canvas));
  --border-seam: color-mix(in oklab, #56949f 15%, var(--canvas));
  --input: color-mix(in oklab, #56949f 40%, var(--canvas));
  --pill-surface: linear-gradient(color-mix(in oklab, #56949f 15%, transparent), color-mix(in oklab, #56949f 15%, transparent));
  --pill-surface-selected: linear-gradient(to bottom, color-mix(in oklab, #d7827e 17%, var(--canvas)), color-mix(in oklab, #d7827e 20%, var(--canvas)));
  --pill-surface-selected-border: color-mix(in oklab, #d7827e 32%, var(--canvas));
  --sidebar-search-match: color-mix(in oklab, #ea9d34 26%, var(--canvas));
  --sidebar-search-match-border: color-mix(in oklab, #ea9d34 42%, var(--canvas));
}

.dark {
  /* Anchors */
  --canvas: #191724;
  --ink: #e0def4;
  /* Accent */
  --primary: #c4a7e7;
  --primary-foreground: #191724;
  --timeline-accent: #9ccfd8;
  --file-accent: var(--timeline-accent);
  /* Text tiers */
  --muted-foreground: #908caa;
  --readback-foreground: #6e6a86;
  --subtle-foreground: #524f67;
  /* Semantic */
  --destructive: #eb6f92;
  --destructive-foreground: #191724;
  --destructive-text: #eb6f92;
  --warning: #f6c177;
  --warning-text: #f6c177;
  --attention: #ebbcba;
  --success: #31748f;
  --diff-added: #31748f;
  --diff-removed: #eb6f92;
  --pr-merged: #c4a7e7;
  /* Terminal (ANSI) */
  --ansi-0: #26233a;
  --ansi-1: #eb6f92;
  --ansi-2: #31748f;
  --ansi-3: #f6c177;
  --ansi-4: #9ccfd8;
  --ansi-5: #c4a7e7;
  --ansi-6: #ebbcba;
  --ansi-7: #e0def4;
  --ansi-8: #6e6a86;
  --ansi-9: #eb6f92;
  --ansi-10: #31748f;
  --ansi-11: #f6c177;
  --ansi-12: #9ccfd8;
  --ansi-13: #c4a7e7;
  --ansi-14: #ebbcba;
  --ansi-15: #e0def4;
  /* Terminal bg-fg */
  --ansi-bg-fg-0: #e0def4;
  --ansi-bg-fg-1: #191724;
  --ansi-bg-fg-2: #e0def4;
  --ansi-bg-fg-3: #191724;
  --ansi-bg-fg-4: #191724;
  --ansi-bg-fg-5: #191724;
  --ansi-bg-fg-6: #191724;
  --ansi-bg-fg-7: #191724;
  --ansi-bg-fg-8: #e0def4;
  --ansi-bg-fg-9: #191724;
  --ansi-bg-fg-10: #e0def4;
  --ansi-bg-fg-11: #191724;
  --ansi-bg-fg-12: #191724;
  --ansi-bg-fg-13: #191724;
  --ansi-bg-fg-14: #191724;
  --ansi-bg-fg-15: #191724;
  /* Surfaces (round 3) — palette colours given surface jobs; see header notes. */
  --sidebar: #233c4f;
  --sidebar-accent: #3b596a;
  --sidebar-border: color-mix(in oklab, #31748f 26%, var(--canvas));
  --composer: #2a2538;
  --card: #1b202f;
  --popover: #1b202f;
  --menu-surface: #292d3b;
  --menu-border: color-mix(in oklab, #31748f 30%, transparent);
  --secondary: color-mix(in oklab, #31748f 12%, var(--canvas));
  --accent: color-mix(in oklab, #ebbcba 12%, var(--canvas));
  --muted: color-mix(in oklab, #31748f 18%, var(--canvas));
  --state-hover: color-mix(in oklab, #9ccfd8 9%, transparent);
  --state-active: color-mix(in oklab, #ebbcba 16%, transparent);
  --surface-selected: color-mix(in oklab, #ebbcba 18%, transparent);
  --surface-selected-border: color-mix(in oklab, #ebbcba 38%, transparent);
  --text-selection: color-mix(in oklab, #ebbcba 30%, transparent);
  --surface-recessed: color-mix(in oklab, #c4a7e7 13%, transparent);
  --surface-recessed-solid: color-mix(in oklab, #c4a7e7 13%, var(--canvas));
  --surface-recessed-soft-solid: color-mix(in oklab, #c4a7e7 8%, var(--canvas));
  --surface-raised: color-mix(in oklab, #31748f 5%, transparent);
  --surface-raised-solid: color-mix(in oklab, #31748f 5%, var(--canvas));
  --border: color-mix(in oklab, #31748f 26%, var(--canvas));
  --border-hairline: color-mix(in oklab, #31748f 30%, var(--canvas));
  --border-seam: color-mix(in oklab, #31748f 15%, var(--canvas));
  --input: color-mix(in oklab, #31748f 40%, var(--canvas));
  --pill-surface: linear-gradient(color-mix(in oklab, #31748f 15%, transparent), color-mix(in oklab, #31748f 15%, transparent));
  --pill-surface-selected: linear-gradient(to bottom, color-mix(in oklab, #ebbcba 17%, var(--canvas)), color-mix(in oklab, #ebbcba 20%, var(--canvas)));
  --pill-surface-selected-border: color-mix(in oklab, #ebbcba 32%, var(--canvas));
  --sidebar-search-match: color-mix(in oklab, #f6c177 26%, var(--canvas));
  --sidebar-search-match-border: color-mix(in oklab, #f6c177 42%, var(--canvas));
}
`;
