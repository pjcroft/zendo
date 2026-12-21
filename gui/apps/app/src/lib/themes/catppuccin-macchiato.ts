export const catppuccinMacchiatoThemeCss = `
/* Catppuccin Macchiato (dark) + Latte (light) — official palettes */
/* Built-in palette (Tweak #18, 2026-12-13): promoted from Paul's approved
   custom preview of the same name. The full token set below — the 51 palette
   tokens AND the round-3 surface overrides — is carried verbatim, so the
   built-in looks identical to the preview he approved. */
/* Deviation note: No deviations: light half is the built-in Latte token map verbatim; dark half is official Macchiato in the same slot assignments as the built-in Frappé map (Macchiato Crust #181926 in the bg-fg slots, Text on slots 0/8). */
/* Surface note (round 3): Light — sidebar = lavender fitted near-white, rows = Latte Surface0 #CCD0DA; composer = pink-kissed white; cards = lavender tints; selection = mauve wash; user bubble = pink wash. */
/* Surface note (round 3): Dark — sidebar = Macchiato Surface0 blended toward Mantle, rows = Surface1 #494D64 (the palette's own surface steps); composer = Surface0; cards = Surface0 tints; selection = mauve wash; user bubble = mauve wash. */
/* Surface fit note (round 3, light): Latte's ink measures 7.1:1 on its own canvas; the sidebar is fitted 17% toward white to clear 7.3:1, landing as a lavender-white. */

:root, .light {
  /* Anchors */
  --canvas: #eff1f5;
  --ink: #4c4f69;
  /* Accent */
  --primary: #8839ef;
  --primary-foreground: #eff1f5;
  --timeline-accent: #1e66f5;
  --file-accent: var(--timeline-accent);
  /* Text tiers */
  --muted-foreground: #5c5f77;
  --readback-foreground: #6c6f85;
  --subtle-foreground: #8c8fa1;
  /* Semantic */
  --destructive: #d20f39;
  --destructive-foreground: #eff1f5;
  --destructive-text: #d20f39;
  --warning: #df8e1d;
  --warning-text: #b8730a;
  --attention: #fe640b;
  --success: #40a02b;
  --diff-added: #40a02b;
  --diff-removed: #d20f39;
  --pr-merged: #8839ef;
  /* Terminal (ANSI) */
  --ansi-0: #5c5f77;
  --ansi-1: #d20f39;
  --ansi-2: #40a02b;
  --ansi-3: #df8e1d;
  --ansi-4: #1e66f5;
  --ansi-5: #ea76cb;
  --ansi-6: #179299;
  --ansi-7: #acb0be;
  --ansi-8: #6c6f85;
  --ansi-9: #d20f39;
  --ansi-10: #40a02b;
  --ansi-11: #df8e1d;
  --ansi-12: #1e66f5;
  --ansi-13: #ea76cb;
  --ansi-14: #179299;
  --ansi-15: #bcc0cc;
  /* Terminal bg-fg */
  --ansi-bg-fg-0: #eff1f5;
  --ansi-bg-fg-1: #eff1f5;
  --ansi-bg-fg-2: #eff1f5;
  --ansi-bg-fg-3: #11111b;
  --ansi-bg-fg-4: #eff1f5;
  --ansi-bg-fg-5: #11111b;
  --ansi-bg-fg-6: #eff1f5;
  --ansi-bg-fg-7: #11111b;
  --ansi-bg-fg-8: #eff1f5;
  --ansi-bg-fg-9: #eff1f5;
  --ansi-bg-fg-10: #eff1f5;
  --ansi-bg-fg-11: #11111b;
  --ansi-bg-fg-12: #eff1f5;
  --ansi-bg-fg-13: #11111b;
  --ansi-bg-fg-14: #eff1f5;
  --ansi-bg-fg-15: #11111b;
  /* Surfaces (round 3) — palette colours given surface jobs; see header notes. */
  --sidebar: #f3f5ff;
  --sidebar-accent: #ccd0da;
  --sidebar-border: color-mix(in oklab, #7287fd 26%, var(--canvas));
  --composer: #fef8fc;
  --card: #f5f7ff;
  --popover: #f5f7ff;
  --menu-surface: #f8faff;
  --menu-border: color-mix(in oklab, #7287fd 30%, transparent);
  --secondary: color-mix(in oklab, #7287fd 12%, var(--canvas));
  --accent: color-mix(in oklab, #8839ef 12%, var(--canvas));
  --muted: color-mix(in oklab, #7287fd 18%, var(--canvas));
  --state-hover: color-mix(in oklab, #7287fd 9%, transparent);
  --state-active: color-mix(in oklab, #8839ef 16%, transparent);
  --surface-selected: color-mix(in oklab, #8839ef 16%, transparent);
  --surface-selected-border: color-mix(in oklab, #8839ef 38%, transparent);
  --text-selection: color-mix(in oklab, #8839ef 30%, transparent);
  --surface-recessed: color-mix(in oklab, #ea76cb 13%, transparent);
  --surface-recessed-solid: color-mix(in oklab, #ea76cb 13%, var(--canvas));
  --surface-recessed-soft-solid: color-mix(in oklab, #ea76cb 8%, var(--canvas));
  --surface-raised: color-mix(in oklab, #7287fd 5%, transparent);
  --surface-raised-solid: color-mix(in oklab, #7287fd 5%, var(--canvas));
  --border: color-mix(in oklab, #7287fd 26%, var(--canvas));
  --border-hairline: color-mix(in oklab, #7287fd 30%, var(--canvas));
  --border-seam: color-mix(in oklab, #7287fd 15%, var(--canvas));
  --input: color-mix(in oklab, #7287fd 40%, var(--canvas));
  --pill-surface: linear-gradient(color-mix(in oklab, #7287fd 15%, transparent), color-mix(in oklab, #7287fd 15%, transparent));
  --pill-surface-selected: linear-gradient(to bottom, color-mix(in oklab, #8839ef 17%, var(--canvas)), color-mix(in oklab, #8839ef 20%, var(--canvas)));
  --pill-surface-selected-border: color-mix(in oklab, #8839ef 32%, var(--canvas));
  --sidebar-search-match: color-mix(in oklab, #fe640b 26%, var(--canvas));
  --sidebar-search-match-border: color-mix(in oklab, #fe640b 42%, var(--canvas));
}

.dark {
  /* Anchors */
  --canvas: #24273a;
  --ink: #cad3f5;
  /* Accent */
  --primary: #c6a0f6;
  --primary-foreground: #24273a;
  --timeline-accent: #8aadf4;
  --file-accent: var(--timeline-accent);
  /* Text tiers */
  --muted-foreground: #b8c0e0;
  --readback-foreground: #a5adcb;
  --subtle-foreground: #8087a2;
  /* Semantic */
  --destructive: #ed8796;
  --destructive-foreground: #24273a;
  --destructive-text: #ed8796;
  --warning: #eed49f;
  --warning-text: #eed49f;
  --attention: #f5a97f;
  --success: #a6da95;
  --diff-added: #a6da95;
  --diff-removed: #ed8796;
  --pr-merged: #c6a0f6;
  /* Terminal (ANSI) */
  --ansi-0: #494d64;
  --ansi-1: #ed8796;
  --ansi-2: #a6da95;
  --ansi-3: #eed49f;
  --ansi-4: #8aadf4;
  --ansi-5: #f5bde6;
  --ansi-6: #8bd5ca;
  --ansi-7: #b8c0e0;
  --ansi-8: #5b6078;
  --ansi-9: #ed8796;
  --ansi-10: #a6da95;
  --ansi-11: #eed49f;
  --ansi-12: #8aadf4;
  --ansi-13: #f5bde6;
  --ansi-14: #8bd5ca;
  --ansi-15: #a5adcb;
  /* Terminal bg-fg */
  --ansi-bg-fg-0: #cad3f5;
  --ansi-bg-fg-1: #181926;
  --ansi-bg-fg-2: #181926;
  --ansi-bg-fg-3: #181926;
  --ansi-bg-fg-4: #181926;
  --ansi-bg-fg-5: #181926;
  --ansi-bg-fg-6: #181926;
  --ansi-bg-fg-7: #181926;
  --ansi-bg-fg-8: #cad3f5;
  --ansi-bg-fg-9: #181926;
  --ansi-bg-fg-10: #181926;
  --ansi-bg-fg-11: #181926;
  --ansi-bg-fg-12: #181926;
  --ansi-bg-fg-13: #181926;
  --ansi-bg-fg-14: #181926;
  --ansi-bg-fg-15: #181926;
  /* Surfaces (round 3) — palette colours given surface jobs; see header notes. */
  --sidebar: #2f3246;
  --sidebar-accent: #494d64;
  --sidebar-border: color-mix(in oklab, #8aadf4 26%, var(--canvas));
  --composer: #363a4f;
  --card: #2c3043;
  --popover: #2c3043;
  --menu-surface: #393c4e;
  --menu-border: color-mix(in oklab, #8aadf4 30%, transparent);
  --secondary: color-mix(in oklab, #8aadf4 12%, var(--canvas));
  --accent: color-mix(in oklab, #c6a0f6 12%, var(--canvas));
  --muted: color-mix(in oklab, #8aadf4 18%, var(--canvas));
  --state-hover: color-mix(in oklab, #8aadf4 9%, transparent);
  --state-active: color-mix(in oklab, #c6a0f6 16%, transparent);
  --surface-selected: color-mix(in oklab, #c6a0f6 20%, transparent);
  --surface-selected-border: color-mix(in oklab, #c6a0f6 38%, transparent);
  --text-selection: color-mix(in oklab, #c6a0f6 30%, transparent);
  --surface-recessed: color-mix(in oklab, #c6a0f6 13%, transparent);
  --surface-recessed-solid: color-mix(in oklab, #c6a0f6 13%, var(--canvas));
  --surface-recessed-soft-solid: color-mix(in oklab, #c6a0f6 8%, var(--canvas));
  --surface-raised: color-mix(in oklab, #8aadf4 5%, transparent);
  --surface-raised-solid: color-mix(in oklab, #8aadf4 5%, var(--canvas));
  --border: color-mix(in oklab, #8aadf4 26%, var(--canvas));
  --border-hairline: color-mix(in oklab, #8aadf4 30%, var(--canvas));
  --border-seam: color-mix(in oklab, #8aadf4 15%, var(--canvas));
  --input: color-mix(in oklab, #8aadf4 40%, var(--canvas));
  --pill-surface: linear-gradient(color-mix(in oklab, #8aadf4 15%, transparent), color-mix(in oklab, #8aadf4 15%, transparent));
  --pill-surface-selected: linear-gradient(to bottom, color-mix(in oklab, #c6a0f6 17%, var(--canvas)), color-mix(in oklab, #c6a0f6 20%, var(--canvas)));
  --pill-surface-selected-border: color-mix(in oklab, #c6a0f6 32%, var(--canvas));
  --sidebar-search-match: color-mix(in oklab, #f5a97f 26%, var(--canvas));
  --sidebar-search-match-border: color-mix(in oklab, #f5a97f 42%, var(--canvas));
}
`;
