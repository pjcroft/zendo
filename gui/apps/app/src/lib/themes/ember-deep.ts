export const emberDeepThemeCss = `
/* Built-in palette (2026-12-17): promoted verbatim from Paul's runtime theme 'ember-deep' so both Macs carry the same list without copied folders. A same-named custom folder is ignored by the custom-theme listing (built-in ids win), so startup stays safe. */
/* Ember Deep — Paul's Colormind palette (#172723 / #308383 / #91BEBC / #E1DBD1 / #FC4B19) */
/* Custom theme for War Room — drop-in preview file, both modes. */
/* Deviation note: Dark primary: sampled Teal #308383 measures 3.5:1 against a #172723 foreground; lightened toward the sampled Pale Teal #91BEBC to #519796 (blend 0.34), the smallest step that passes the gate. Foreground is the sampled near-black green itself. */
/* Deviation note: Light primary: #308383 measures 4.5:1 against white — on the gate line — so it is darkened minimally to #2F8080 (blend 0.02) for margin. */
/* Deviation note: Sampled colours used verbatim: dark canvas / light ink #172723, light canvas / dark ink #E1DBD1, Pale Teal #91BEBC (timeline accent + ANSI bright cyan), and the Ember Orange #FC4B19 kept raw as --attention in both halves (selection/highlight accent only, never the primary, per Paul's direction). */
/* Deviation note: Supporting hues are derived in-family: ember-red destructive #F2553A (dark) / #C7331D (light), sage success, amber warning tones, plum ANSI magenta, and the sage/bone text tiers. Light timeline-accent #267373 is the sampled teal darkened one step for legibility on bone (raw #308383 is 3.2:1 there). */
/* Surface note (round 3): Light — sidebar = sampled Pale Teal #91BEBC at 55% over the bone canvas, rows stepping toward the deep teal; composer/cards = teal tints; selection = ember wash; user bubble = teal wash. */
/* Surface note (round 3): Dark — sidebar = sampled Teal #308383 blended into the canvas (a deep teal band, distinct from the near-black green page); composer = teal lift; cards = teal tints; selection AND the active state = ember wash, so the Ember Orange actually shows on selected rows; user bubble = teal wash. */

:root, .light {
  /* Anchors */
  --canvas: #e1dbd1;
  --ink: #172723;
  /* Accent */
  --primary: #2f8080;
  --primary-foreground: #ffffff;
  --timeline-accent: #267373;
  --file-accent: var(--timeline-accent);
  /* Text tiers */
  --muted-foreground: #4a5a52;
  --readback-foreground: #66766c;
  --subtle-foreground: #8a968c;
  /* Semantic */
  --destructive: #c7331d;
  --destructive-foreground: #e1dbd1;
  --destructive-text: #c7331d;
  --warning: #d9480f;
  --warning-text: #b03208;
  --attention: #fc4b19;
  --success: #3e7c4f;
  --diff-added: #3e7c4f;
  --diff-removed: #c7331d;
  --pr-merged: #267373;
  /* Terminal (ANSI) */
  --ansi-0: #47635a;
  --ansi-1: #c7331d;
  --ansi-2: #3e7c4f;
  --ansi-3: #a86e0a;
  --ansi-4: #267373;
  --ansi-5: #9c5b78;
  --ansi-6: #308383;
  --ansi-7: #8a968c;
  --ansi-8: #172723;
  --ansi-9: #e04a24;
  --ansi-10: #5b9a6e;
  --ansi-11: #c08a1e;
  --ansi-12: #3e8c8c;
  --ansi-13: #b87e99;
  --ansi-14: #5ca3a0;
  --ansi-15: #f7f3ec;
  /* Terminal bg-fg */
  --ansi-bg-fg-0: #e1dbd1;
  --ansi-bg-fg-1: #e1dbd1;
  --ansi-bg-fg-2: #e1dbd1;
  --ansi-bg-fg-3: #172723;
  --ansi-bg-fg-4: #e1dbd1;
  --ansi-bg-fg-5: #e1dbd1;
  --ansi-bg-fg-6: #172723;
  --ansi-bg-fg-7: #172723;
  --ansi-bg-fg-8: #e1dbd1;
  --ansi-bg-fg-9: #172723;
  --ansi-bg-fg-10: #172723;
  --ansi-bg-fg-11: #172723;
  --ansi-bg-fg-12: #172723;
  --ansi-bg-fg-13: #172723;
  --ansi-bg-fg-14: #172723;
  --ansi-bg-fg-15: #172723;
  /* Surfaces (round 3) — palette colours given surface jobs; see header notes. */
  --sidebar: #b5cbc5;
  --sidebar-accent: #8db5b1;
  --sidebar-border: color-mix(in oklab, #308383 26%, var(--canvas));
  --composer: #f1f6f6;
  --card: #d5d5cc;
  --popover: #d5d5cc;
  --menu-surface: #e4e4de;
  --menu-border: color-mix(in oklab, #308383 30%, transparent);
  --secondary: color-mix(in oklab, #308383 12%, var(--canvas));
  --accent: color-mix(in oklab, #fc4b19 12%, var(--canvas));
  --muted: color-mix(in oklab, #308383 18%, var(--canvas));
  --state-hover: color-mix(in oklab, #308383 9%, transparent);
  --state-active: color-mix(in oklab, #fc4b19 16%, transparent);
  --surface-selected: color-mix(in oklab, #fc4b19 16%, transparent);
  --surface-selected-border: color-mix(in oklab, #fc4b19 38%, transparent);
  --text-selection: color-mix(in oklab, #fc4b19 30%, transparent);
  --surface-recessed: color-mix(in oklab, #308383 13%, transparent);
  --surface-recessed-solid: color-mix(in oklab, #308383 13%, var(--canvas));
  --surface-recessed-soft-solid: color-mix(in oklab, #308383 8%, var(--canvas));
  --surface-raised: color-mix(in oklab, #308383 5%, transparent);
  --surface-raised-solid: color-mix(in oklab, #308383 5%, var(--canvas));
  --border: color-mix(in oklab, #308383 26%, var(--canvas));
  --border-hairline: color-mix(in oklab, #308383 30%, var(--canvas));
  --border-seam: color-mix(in oklab, #308383 15%, var(--canvas));
  --input: color-mix(in oklab, #308383 40%, var(--canvas));
  --pill-surface: linear-gradient(color-mix(in oklab, #308383 15%, transparent), color-mix(in oklab, #308383 15%, transparent));
  --pill-surface-selected: linear-gradient(to bottom, color-mix(in oklab, #fc4b19 17%, var(--canvas)), color-mix(in oklab, #fc4b19 20%, var(--canvas)));
  --pill-surface-selected-border: color-mix(in oklab, #fc4b19 32%, var(--canvas));
  --sidebar-search-match: color-mix(in oklab, #fc4b19 26%, var(--canvas));
  --sidebar-search-match-border: color-mix(in oklab, #fc4b19 42%, var(--canvas));
}

.dark {
  /* Anchors */
  --canvas: #172723;
  --ink: #e1dbd1;
  /* Accent */
  --primary: #519796;
  --primary-foreground: #172723;
  --timeline-accent: #91bebc;
  --file-accent: var(--timeline-accent);
  /* Text tiers */
  --muted-foreground: #cfc9bc;
  --readback-foreground: #a9b4a6;
  --subtle-foreground: #7e8c80;
  /* Semantic */
  --destructive: #f2553a;
  --destructive-foreground: #172723;
  --destructive-text: #f2553a;
  --warning: #f07b1d;
  --warning-text: #f07b1d;
  --attention: #fc4b19;
  --success: #6fa287;
  --diff-added: #6fa287;
  --diff-removed: #f2553a;
  --pr-merged: #91bebc;
  /* Terminal (ANSI) */
  --ansi-0: #0c1512;
  --ansi-1: #f2553a;
  --ansi-2: #6fa287;
  --ansi-3: #e8b34b;
  --ansi-4: #4e9b9b;
  --ansi-5: #c98ba6;
  --ansi-6: #308383;
  --ansi-7: #e1dbd1;
  --ansi-8: #47635a;
  --ansi-9: #f97b5f;
  --ansi-10: #8fbc9c;
  --ansi-11: #f2cd7e;
  --ansi-12: #79b8b5;
  --ansi-13: #dca9be;
  --ansi-14: #91bebc;
  --ansi-15: #f2eee6;
  /* Terminal bg-fg */
  --ansi-bg-fg-0: #e1dbd1;
  --ansi-bg-fg-1: #172723;
  --ansi-bg-fg-2: #172723;
  --ansi-bg-fg-3: #172723;
  --ansi-bg-fg-4: #172723;
  --ansi-bg-fg-5: #172723;
  --ansi-bg-fg-6: #172723;
  --ansi-bg-fg-7: #172723;
  --ansi-bg-fg-8: #e1dbd1;
  --ansi-bg-fg-9: #172723;
  --ansi-bg-fg-10: #172723;
  --ansi-bg-fg-11: #172723;
  --ansi-bg-fg-12: #172723;
  --ansi-bg-fg-13: #172723;
  --ansi-bg-fg-14: #172723;
  --ansi-bg-fg-15: #172723;
  /* Surfaces (round 3) — palette colours given surface jobs; see header notes. */
  --sidebar: #204644;
  --sidebar-accent: #39605e;
  --sidebar-border: color-mix(in oklab, #308383 26%, var(--canvas));
  --composer: #1c3936;
  --card: #1a322f;
  --popover: #1a322f;
  --menu-surface: #283e3b;
  --menu-border: color-mix(in oklab, #308383 30%, transparent);
  --secondary: color-mix(in oklab, #308383 12%, var(--canvas));
  --accent: color-mix(in oklab, #fc4b19 12%, var(--canvas));
  --muted: color-mix(in oklab, #308383 18%, var(--canvas));
  --state-hover: color-mix(in oklab, #308383 9%, transparent);
  --state-active: color-mix(in oklab, #fc4b19 16%, transparent);
  --surface-selected: color-mix(in oklab, #fc4b19 20%, transparent);
  --surface-selected-border: color-mix(in oklab, #fc4b19 38%, transparent);
  --text-selection: color-mix(in oklab, #fc4b19 30%, transparent);
  --surface-recessed: color-mix(in oklab, #308383 13%, transparent);
  --surface-recessed-solid: color-mix(in oklab, #308383 13%, var(--canvas));
  --surface-recessed-soft-solid: color-mix(in oklab, #308383 8%, var(--canvas));
  --surface-raised: color-mix(in oklab, #308383 5%, transparent);
  --surface-raised-solid: color-mix(in oklab, #308383 5%, var(--canvas));
  --border: color-mix(in oklab, #308383 26%, var(--canvas));
  --border-hairline: color-mix(in oklab, #308383 30%, var(--canvas));
  --border-seam: color-mix(in oklab, #308383 15%, var(--canvas));
  --input: color-mix(in oklab, #308383 40%, var(--canvas));
  --pill-surface: linear-gradient(color-mix(in oklab, #308383 15%, transparent), color-mix(in oklab, #308383 15%, transparent));
  --pill-surface-selected: linear-gradient(to bottom, color-mix(in oklab, #fc4b19 17%, var(--canvas)), color-mix(in oklab, #fc4b19 20%, var(--canvas)));
  --pill-surface-selected-border: color-mix(in oklab, #fc4b19 32%, var(--canvas));
  --sidebar-search-match: color-mix(in oklab, #fc4b19 26%, var(--canvas));
  --sidebar-search-match-border: color-mix(in oklab, #fc4b19 42%, var(--canvas));
}
`;
