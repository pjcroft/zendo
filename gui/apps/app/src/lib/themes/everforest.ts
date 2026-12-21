export const everforestThemeCss = `
/* Built-in palette (2026-12-17): promoted verbatim from Paul's runtime theme 'everforest' so both Macs carry the same list without copied folders. A same-named custom folder is ignored by the custom-theme listing (built-in ids win), so startup stays safe. */
/* Everforest dark (medium) + Everforest light (medium) — published palette */
/* Custom theme for War Room — drop-in preview file, both modes. */
/* Deviation note: Light ink: published Foreground #5C6A72 measures 5.3:1 on the light canvas, below the 7:1 body-text bar; darkened minimally to #4A565C (blend 0.19 toward black). All other light values are published Everforest. */
/* Deviation note: Light primary keeps the published Green #8DA101 with the published dark Bg_dim #232A2E as primary-foreground (5.1:1): a light foreground on that green measures only ~2.8:1, and darkening the green to compensate would be a larger deviation. */
/* Deviation note: Light destructive-text / diff-removed use #D93A36, the published Red #F85552 darkened for legibility (published red is 3.4:1 as text on the light canvas); --destructive itself keeps the published red. Light warning-text #9C6E00 is the published Yellow darkened the same way (Latte precedent). ANSI accents are Everforest's own; slots 0/7/8/15 are its greys and background tones (Latte pattern). */
/* Surface note (round 3): Light — sidebar = blue fitted near-white (see fit note), rows stepping further toward the blue; composer = green-kissed white; cards = blue tints; selection = orange wash; user bubble = green wash. */
/* Surface note (round 3): Dark — sidebar = Everforest's own bg_blue #384B55 deepened to clear the text gate; composer/cards = aqua/green hue shifts at canvas depth (this ink forbids a lighter lift at 7:1); selection = orange wash; user bubble = green wash. */
/* Surface fit note (round 3, light): Everforest Light's ink measures only 7.0:1 on its own canvas, so light surfaces are fitted toward white until ink clears 7.3:1 (sidebar 80%, card 53%, composer 42%); colour reads as a cool hint in the sidebar and at full strength in the row step, selection and accent fills. */
/* Surface fit note (round 3, dark): Dark composer/card are fitted ~12% toward black: with this ink (7.4:1 on canvas) any lighter lift breaks the 7:1 gate, so they differ from the canvas by hue, not lightness. */

:root, .light {
  /* Anchors */
  --canvas: #fdf6e3;
  --ink: #4a565c;
  /* Accent */
  --primary: #8da101;
  --primary-foreground: #232a2e;
  --timeline-accent: #3a94c5;
  --file-accent: var(--timeline-accent);
  /* Text tiers */
  --muted-foreground: #829181;
  --readback-foreground: #939f91;
  --subtle-foreground: #a6b0a0;
  /* Semantic */
  --destructive: #f85552;
  --destructive-foreground: #fdf6e3;
  --destructive-text: #d93a36;
  --warning: #dfa000;
  --warning-text: #9c6e00;
  --attention: #f57d26;
  --success: #8da101;
  --diff-added: #8da101;
  --diff-removed: #d93a36;
  --pr-merged: #df69ba;
  /* Terminal (ANSI) */
  --ansi-0: #829181;
  --ansi-1: #f85552;
  --ansi-2: #8da101;
  --ansi-3: #dfa000;
  --ansi-4: #3a94c5;
  --ansi-5: #df69ba;
  --ansi-6: #35a77c;
  --ansi-7: #bdc3af;
  --ansi-8: #939f91;
  --ansi-9: #f85552;
  --ansi-10: #8da101;
  --ansi-11: #dfa000;
  --ansi-12: #3a94c5;
  --ansi-13: #df69ba;
  --ansi-14: #35a77c;
  --ansi-15: #e6e2cc;
  /* Terminal bg-fg */
  --ansi-bg-fg-0: #fdf6e3;
  --ansi-bg-fg-1: #fdf6e3;
  --ansi-bg-fg-2: #fdf6e3;
  --ansi-bg-fg-3: #5c6a72;
  --ansi-bg-fg-4: #fdf6e3;
  --ansi-bg-fg-5: #fdf6e3;
  --ansi-bg-fg-6: #fdf6e3;
  --ansi-bg-fg-7: #5c6a72;
  --ansi-bg-fg-8: #fdf6e3;
  --ansi-bg-fg-9: #fdf6e3;
  --ansi-bg-fg-10: #fdf6e3;
  --ansi-bg-fg-11: #5c6a72;
  --ansi-bg-fg-12: #fdf6e3;
  --ansi-bg-fg-13: #fdf6e3;
  --ansi-bg-fg-14: #fdf6e3;
  --ansi-bg-fg-15: #5c6a72;
  /* Surfaces (round 3) — palette colours given surface jobs; see header notes. */
  --sidebar: #fcfcf9;
  --sidebar-accent: #d9e9f0;
  --sidebar-border: color-mix(in oklab, #3a94c5 26%, var(--canvas));
  --composer: #fcfcf7;
  --card: #f9fcfe;
  --popover: #f9fcfe;
  --menu-surface: #fbfdfe;
  --menu-border: color-mix(in oklab, #3a94c5 30%, transparent);
  --secondary: color-mix(in oklab, #3a94c5 12%, var(--canvas));
  --accent: color-mix(in oklab, #f57d26 12%, var(--canvas));
  --muted: color-mix(in oklab, #3a94c5 18%, var(--canvas));
  --state-hover: color-mix(in oklab, #3a94c5 9%, transparent);
  --state-active: color-mix(in oklab, #f57d26 16%, transparent);
  --surface-selected: color-mix(in oklab, #f57d26 16%, transparent);
  --surface-selected-border: color-mix(in oklab, #f57d26 38%, transparent);
  --text-selection: color-mix(in oklab, #f57d26 30%, transparent);
  --surface-recessed: color-mix(in oklab, #8da101 13%, transparent);
  --surface-recessed-solid: color-mix(in oklab, #8da101 13%, var(--canvas));
  --surface-recessed-soft-solid: color-mix(in oklab, #8da101 8%, var(--canvas));
  --surface-raised: color-mix(in oklab, #3a94c5 5%, transparent);
  --surface-raised-solid: color-mix(in oklab, #3a94c5 5%, var(--canvas));
  --border: color-mix(in oklab, #3a94c5 26%, var(--canvas));
  --border-hairline: color-mix(in oklab, #3a94c5 30%, var(--canvas));
  --border-seam: color-mix(in oklab, #3a94c5 15%, var(--canvas));
  --input: color-mix(in oklab, #3a94c5 40%, var(--canvas));
  --pill-surface: linear-gradient(color-mix(in oklab, #3a94c5 15%, transparent), color-mix(in oklab, #3a94c5 15%, transparent));
  --pill-surface-selected: linear-gradient(to bottom, color-mix(in oklab, #f57d26 17%, var(--canvas)), color-mix(in oklab, #f57d26 20%, var(--canvas)));
  --pill-surface-selected-border: color-mix(in oklab, #f57d26 32%, var(--canvas));
  --sidebar-search-match: color-mix(in oklab, #dfa000 26%, var(--canvas));
  --sidebar-search-match-border: color-mix(in oklab, #dfa000 42%, var(--canvas));
}

.dark {
  /* Anchors */
  --canvas: #2d353b;
  --ink: #d3c6aa;
  /* Accent */
  --primary: #a7c080;
  --primary-foreground: #2d353b;
  --timeline-accent: #7fbbb3;
  --file-accent: var(--timeline-accent);
  /* Text tiers */
  --muted-foreground: #9da9a0;
  --readback-foreground: #859289;
  --subtle-foreground: #7a8478;
  /* Semantic */
  --destructive: #e67e80;
  --destructive-foreground: #2d353b;
  --destructive-text: #e67e80;
  --warning: #dbbc7f;
  --warning-text: #dbbc7f;
  --attention: #e69875;
  --success: #a7c080;
  --diff-added: #a7c080;
  --diff-removed: #e67e80;
  --pr-merged: #d699b6;
  /* Terminal (ANSI) */
  --ansi-0: #475258;
  --ansi-1: #e67e80;
  --ansi-2: #a7c080;
  --ansi-3: #dbbc7f;
  --ansi-4: #7fbbb3;
  --ansi-5: #d699b6;
  --ansi-6: #83c092;
  --ansi-7: #d3c6aa;
  --ansi-8: #859289;
  --ansi-9: #e67e80;
  --ansi-10: #a7c080;
  --ansi-11: #dbbc7f;
  --ansi-12: #7fbbb3;
  --ansi-13: #d699b6;
  --ansi-14: #83c092;
  --ansi-15: #9da9a0;
  /* Terminal bg-fg */
  --ansi-bg-fg-0: #d3c6aa;
  --ansi-bg-fg-1: #2d353b;
  --ansi-bg-fg-2: #2d353b;
  --ansi-bg-fg-3: #2d353b;
  --ansi-bg-fg-4: #2d353b;
  --ansi-bg-fg-5: #2d353b;
  --ansi-bg-fg-6: #2d353b;
  --ansi-bg-fg-7: #2d353b;
  --ansi-bg-fg-8: #2d353b;
  --ansi-bg-fg-9: #2d353b;
  --ansi-bg-fg-10: #2d353b;
  --ansi-bg-fg-11: #2d353b;
  --ansi-bg-fg-12: #2d353b;
  --ansi-bg-fg-13: #2d353b;
  --ansi-bg-fg-14: #2d353b;
  --ansi-bg-fg-15: #2d353b;
  /* Surfaces (round 3) — palette colours given surface jobs; see header notes. */
  --sidebar: #27343b;
  --sidebar-accent: #374c51;
  --sidebar-border: color-mix(in oklab, #7fbbb3 26%, var(--canvas));
  --composer: #2e3637;
  --card: #2c363a;
  --popover: #2c363a;
  --menu-surface: #2e3539;
  --menu-border: color-mix(in oklab, #7fbbb3 30%, transparent);
  --secondary: color-mix(in oklab, #7fbbb3 12%, var(--canvas));
  --accent: color-mix(in oklab, #e69875 12%, var(--canvas));
  --muted: color-mix(in oklab, #7fbbb3 18%, var(--canvas));
  --state-hover: color-mix(in oklab, #7fbbb3 9%, transparent);
  --state-active: color-mix(in oklab, #e69875 16%, transparent);
  --surface-selected: color-mix(in oklab, #e69875 18%, transparent);
  --surface-selected-border: color-mix(in oklab, #e69875 38%, transparent);
  --text-selection: color-mix(in oklab, #e69875 30%, transparent);
  --surface-recessed: color-mix(in oklab, #a7c080 13%, transparent);
  --surface-recessed-solid: color-mix(in oklab, #a7c080 13%, var(--canvas));
  --surface-recessed-soft-solid: color-mix(in oklab, #a7c080 8%, var(--canvas));
  --surface-raised: color-mix(in oklab, #7fbbb3 5%, transparent);
  --surface-raised-solid: color-mix(in oklab, #7fbbb3 5%, var(--canvas));
  --border: color-mix(in oklab, #7fbbb3 26%, var(--canvas));
  --border-hairline: color-mix(in oklab, #7fbbb3 30%, var(--canvas));
  --border-seam: color-mix(in oklab, #7fbbb3 15%, var(--canvas));
  --input: color-mix(in oklab, #7fbbb3 40%, var(--canvas));
  --pill-surface: linear-gradient(color-mix(in oklab, #7fbbb3 15%, transparent), color-mix(in oklab, #7fbbb3 15%, transparent));
  --pill-surface-selected: linear-gradient(to bottom, color-mix(in oklab, #e69875 17%, var(--canvas)), color-mix(in oklab, #e69875 20%, var(--canvas)));
  --pill-surface-selected-border: color-mix(in oklab, #e69875 32%, var(--canvas));
  --sidebar-search-match: color-mix(in oklab, #dbbc7f 26%, var(--canvas));
  --sidebar-search-match-border: color-mix(in oklab, #dbbc7f 42%, var(--canvas));
}
`;
