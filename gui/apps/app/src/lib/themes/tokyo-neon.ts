export const tokyoNeonThemeCss = `
/* Tokyo Neon — Paul's palette (sampled from his image) */
/* Built-in palette (Tweak #18, 2026-12-13): promoted from Paul's approved
   custom preview of the same name. The full token set below — the 51 palette
   tokens AND the round-3 surface overrides — is carried verbatim, so the
   built-in looks identical to the preview he approved. */
/* Deviation note: Identity colours used verbatim: canvas #271E33, primary cyan #7DB2C0, raspberry #AE415E, indigo #445080, periwinkle #596EB1. */
/* Deviation note: Light half keeps the sampled cyan as primary with the sampled deep purple #271E33 as primary-foreground (dark text on cyan, 6.9:1) instead of darkening the cyan. */
/* Deviation note: Palette has no yellow/green: warning amber #D9A441 and success teal-green #4FAE8E (dark) / #2F7D5F (light) are derived hues; text tiers, surfaces and all ANSI values are derived from the five sampled colours (raspberry is used in lightened tints #C95D7C/#D97E96 where the raw value is illegible on the dark canvas). */
/* Surface note (round 3): Light — sidebar = pale periwinkle tint of the sampled #596EB1, rows stepping toward the sampled cyan; composer = cyan-kissed white; cards/menus = indigo tints; selection = raspberry wash; user bubble = indigo wash. */
/* Surface note (round 3): Dark — sidebar = sampled indigo #445080 deepened toward black, rows stepping toward the cyan; composer = periwinkle lift off the canvas; cards/menus = indigo tints; selection = raspberry wash; user bubble = periwinkle wash. */

:root, .light {
  /* Anchors */
  --canvas: #f4f1f8;
  --ink: #2e2140;
  /* Accent */
  --primary: #7db2c0;
  --primary-foreground: #271e33;
  --timeline-accent: #445080;
  --file-accent: var(--timeline-accent);
  /* Text tiers */
  --muted-foreground: #5e5470;
  --readback-foreground: #7a7090;
  --subtle-foreground: #9a92ac;
  /* Semantic */
  --destructive: #ae415e;
  --destructive-foreground: #f4f1f8;
  --destructive-text: #ae415e;
  --warning: #d9a441;
  --warning-text: #96690f;
  --attention: #c95d7c;
  --success: #2f7d5f;
  --diff-added: #2f7d5f;
  --diff-removed: #ae415e;
  --pr-merged: #445080;
  /* Terminal (ANSI) */
  --ansi-0: #5e5470;
  --ansi-1: #ae415e;
  --ansi-2: #2f7d5f;
  --ansi-3: #96690f;
  --ansi-4: #445080;
  --ansi-5: #93354f;
  --ansi-6: #417586;
  --ansi-7: #b9b2c6;
  --ansi-8: #2e2140;
  --ansi-9: #c95d7c;
  --ansi-10: #4fae8e;
  --ansi-11: #d9a441;
  --ansi-12: #596eb1;
  --ansi-13: #c95d7c;
  --ansi-14: #7db2c0;
  --ansi-15: #d8d2e2;
  /* Terminal bg-fg */
  --ansi-bg-fg-0: #f4f1f8;
  --ansi-bg-fg-1: #f4f1f8;
  --ansi-bg-fg-2: #f4f1f8;
  --ansi-bg-fg-3: #f4f1f8;
  --ansi-bg-fg-4: #f4f1f8;
  --ansi-bg-fg-5: #f4f1f8;
  --ansi-bg-fg-6: #f4f1f8;
  --ansi-bg-fg-7: #271e33;
  --ansi-bg-fg-8: #f4f1f8;
  --ansi-bg-fg-9: #271e33;
  --ansi-bg-fg-10: #271e33;
  --ansi-bg-fg-11: #271e33;
  --ansi-bg-fg-12: #f4f1f8;
  --ansi-bg-fg-13: #271e33;
  --ansi-bg-fg-14: #271e33;
  --ansi-bg-fg-15: #271e33;
  /* Surfaces (round 3) — palette colours given surface jobs; see header notes. */
  --sidebar: #cfd2e7;
  --sidebar-accent: #b6c8db;
  --sidebar-border: color-mix(in oklab, #596eb1 26%, var(--canvas));
  --composer: #f2f7f9;
  --card: #e8e6f0;
  --popover: #e8e6f0;
  --menu-surface: #f0eff5;
  --menu-border: color-mix(in oklab, #596eb1 30%, transparent);
  --secondary: color-mix(in oklab, #596eb1 12%, var(--canvas));
  --accent: color-mix(in oklab, #ae415e 12%, var(--canvas));
  --muted: color-mix(in oklab, #596eb1 18%, var(--canvas));
  --state-hover: color-mix(in oklab, #445080 9%, transparent);
  --state-active: color-mix(in oklab, #ae415e 16%, transparent);
  --surface-selected: color-mix(in oklab, #ae415e 18%, transparent);
  --surface-selected-border: color-mix(in oklab, #ae415e 38%, transparent);
  --text-selection: color-mix(in oklab, #ae415e 30%, transparent);
  --surface-recessed: color-mix(in oklab, #445080 13%, transparent);
  --surface-recessed-solid: color-mix(in oklab, #445080 13%, var(--canvas));
  --surface-recessed-soft-solid: color-mix(in oklab, #445080 8%, var(--canvas));
  --surface-raised: color-mix(in oklab, #596eb1 5%, transparent);
  --surface-raised-solid: color-mix(in oklab, #596eb1 5%, var(--canvas));
  --border: color-mix(in oklab, #596eb1 26%, var(--canvas));
  --border-hairline: color-mix(in oklab, #596eb1 30%, var(--canvas));
  --border-seam: color-mix(in oklab, #596eb1 15%, var(--canvas));
  --input: color-mix(in oklab, #596eb1 40%, var(--canvas));
  --pill-surface: linear-gradient(color-mix(in oklab, #596eb1 15%, transparent), color-mix(in oklab, #596eb1 15%, transparent));
  --pill-surface-selected: linear-gradient(to bottom, color-mix(in oklab, #ae415e 17%, var(--canvas)), color-mix(in oklab, #ae415e 20%, var(--canvas)));
  --pill-surface-selected-border: color-mix(in oklab, #ae415e 32%, var(--canvas));
  --sidebar-search-match: color-mix(in oklab, #d9a441 26%, var(--canvas));
  --sidebar-search-match-border: color-mix(in oklab, #d9a441 42%, var(--canvas));
}

.dark {
  /* Anchors */
  --canvas: #271e33;
  --ink: #dce9ec;
  /* Accent */
  --primary: #7db2c0;
  --primary-foreground: #271e33;
  --timeline-accent: #596eb1;
  --file-accent: var(--timeline-accent);
  /* Text tiers */
  --muted-foreground: #a9bec4;
  --readback-foreground: #8ca3ab;
  --subtle-foreground: #677a88;
  /* Semantic */
  --destructive: #ae415e;
  --destructive-foreground: #f4f7f8;
  --destructive-text: #d97e96;
  --warning: #d9a441;
  --warning-text: #d9a441;
  --attention: #c95d7c;
  --success: #4fae8e;
  --diff-added: #4fae8e;
  --diff-removed: #d97e96;
  --pr-merged: #596eb1;
  /* Terminal (ANSI) */
  --ansi-0: #3b3049;
  --ansi-1: #d97e96;
  --ansi-2: #4fae8e;
  --ansi-3: #d9a441;
  --ansi-4: #596eb1;
  --ansi-5: #c95d7c;
  --ansi-6: #7db2c0;
  --ansi-7: #b7c9ce;
  --ansi-8: #445080;
  --ansi-9: #e59bb0;
  --ansi-10: #6fc7a5;
  --ansi-11: #e8bc60;
  --ansi-12: #7c8cc4;
  --ansi-13: #d97e96;
  --ansi-14: #9ccbd8;
  --ansi-15: #f2f5f6;
  /* Terminal bg-fg */
  --ansi-bg-fg-0: #f2f5f6;
  --ansi-bg-fg-1: #271e33;
  --ansi-bg-fg-2: #271e33;
  --ansi-bg-fg-3: #271e33;
  --ansi-bg-fg-4: #f2f5f6;
  --ansi-bg-fg-5: #271e33;
  --ansi-bg-fg-6: #271e33;
  --ansi-bg-fg-7: #271e33;
  --ansi-bg-fg-8: #f2f5f6;
  --ansi-bg-fg-9: #271e33;
  --ansi-bg-fg-10: #271e33;
  --ansi-bg-fg-11: #271e33;
  --ansi-bg-fg-12: #271e33;
  --ansi-bg-fg-13: #271e33;
  --ansi-bg-fg-14: #271e33;
  --ansi-bg-fg-15: #271e33;
  /* Surfaces (round 3) — palette colours given surface jobs; see header notes. */
  --sidebar: #353e64;
  --sidebar-accent: #435576;
  --sidebar-border: color-mix(in oklab, #596eb1 26%, var(--canvas));
  --composer: #312e4c;
  --card: #2b253e;
  --popover: #2b253e;
  --menu-surface: #38324a;
  --menu-border: color-mix(in oklab, #596eb1 30%, transparent);
  --secondary: color-mix(in oklab, #596eb1 12%, var(--canvas));
  --accent: color-mix(in oklab, #ae415e 12%, var(--canvas));
  --muted: color-mix(in oklab, #596eb1 18%, var(--canvas));
  --state-hover: color-mix(in oklab, #596eb1 9%, transparent);
  --state-active: color-mix(in oklab, #ae415e 16%, transparent);
  --surface-selected: color-mix(in oklab, #ae415e 26%, transparent);
  --surface-selected-border: color-mix(in oklab, #ae415e 38%, transparent);
  --text-selection: color-mix(in oklab, #ae415e 30%, transparent);
  --surface-recessed: color-mix(in oklab, #596eb1 13%, transparent);
  --surface-recessed-solid: color-mix(in oklab, #596eb1 13%, var(--canvas));
  --surface-recessed-soft-solid: color-mix(in oklab, #596eb1 8%, var(--canvas));
  --surface-raised: color-mix(in oklab, #596eb1 5%, transparent);
  --surface-raised-solid: color-mix(in oklab, #596eb1 5%, var(--canvas));
  --border: color-mix(in oklab, #596eb1 26%, var(--canvas));
  --border-hairline: color-mix(in oklab, #596eb1 30%, var(--canvas));
  --border-seam: color-mix(in oklab, #596eb1 15%, var(--canvas));
  --input: color-mix(in oklab, #596eb1 40%, var(--canvas));
  --pill-surface: linear-gradient(color-mix(in oklab, #596eb1 15%, transparent), color-mix(in oklab, #596eb1 15%, transparent));
  --pill-surface-selected: linear-gradient(to bottom, color-mix(in oklab, #ae415e 17%, var(--canvas)), color-mix(in oklab, #ae415e 20%, var(--canvas)));
  --pill-surface-selected-border: color-mix(in oklab, #ae415e 32%, var(--canvas));
  --sidebar-search-match: color-mix(in oklab, #d9a441 26%, var(--canvas));
  --sidebar-search-match-border: color-mix(in oklab, #d9a441 42%, var(--canvas));
}
`;
