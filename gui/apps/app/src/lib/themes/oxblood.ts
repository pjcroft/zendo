export const oxbloodThemeCss = `
/* Oxblood — a modified copy of the built-in Dracula palette, per Paul's spec: purple -> oxblood red, and the two greys are Dracula's originals. (The font colour was Dracula's too until 2026-12-14 — see the cream note below.) */
/* Built-in palette (Tweak #19, 2026-12-13): promoted from Paul's approved
   custom preview of the same name. The full token set below — the 51 palette
   tokens AND the round-3 surface overrides — is carried verbatim, so the
   built-in looks identical to the preview he approved. */
/* Purple -> oxblood mapping: light --primary / --pr-merged / --ansi-4: Dracula's light purple #7D5BBE -> #7a1f1f (the deep oxblood anchor; white text 10.3:1). Dark --primary / --pr-merged: #BD93F9 -> #922d20 (lifted oxblood; the font colour #F8F8F2 as text on it, 7.5:1). Dark --ansi-4: #BD93F9 -> #ca6e5c (lifted further so it reads as terminal text on the dark canvas, 3.26:1). --ansi-12 (bright purple #D6ACFF): light -> #b23a2e, dark -> #d37f6a. */
/* Deviation note: Dracula's dark primary carries dark text (#282A36 on the light purple). A deep oxblood fill cannot hold dark text (2.4:1), so the dark primary takes the theme's own font colour #F8F8F2 as --primary-foreground instead — the font colour itself is unchanged, it simply takes the job. Light primary keeps Dracula's #FFFFFF foreground. */
/* Grey revert (2026-12-13, Paul's direction): the two greys in Dracula's definition are Background #282A36 and Comment #6272A4. An earlier pass lightened both one step (HSL lightness +6.0 points on each); Paul asked for Dracula's greys back, so the step was tried and reverted — both greys are the ORIGINALS everywhere: #282A36 is the dark canvas, #6272A4 is --ansi-8 in both modes and the second colour family for the surface roles. Every surface literal that had been derived from the stepped greys was recomputed from the originals at the same color-mix percentages (dark sidebar = comment 29.6% over canvas, dark composer 15.8%, dark card 11.5%, dark menu 22.2%, light sidebar 41.8%, light card 12.4%, light menu 5.8%, sidebar-accent = sidebar stepped 20% light / 38% dark toward the oxblood). */
/* Note: #282A36 is also Dracula's LIGHT-mode ink — with the greys reverted there is no conflict to manage: light --ink is #282A36 and the dark canvas is #282A36, exactly as in Dracula itself. The other font colour, #F8F8F2 (dark ink / light canvas), is untouched. ANSI black #21222C was considered and excluded — it is the terminal black slot, not one of the palette's two greys, and stays verbatim. */
/* Font colour stays: --ink is Dracula's exact values in both modes (#282A36 light / #F8F8F2 dark), and the three text tiers keep Dracula's own color-mix expressions verbatim (evaluated against the dark canvas in dark mode). */
/* Paul 2026-12-14: dark font colour warmed one step to his cream #F4F1E8 (the War Room icon cream) — .dark --ink and --primary-foreground only; the text tiers re-derive from --ink through their mixes, and light ink #282A36 is untouched. ANSI 7 keeps Dracula's #F8F8F2 (terminal palette stays verbatim). */
/* Paul 2026-12-17: the one-size-larger type that came with the cream on 2026-12-14 is gone again ("It's messing everything up. Can you make the fonts in Oxblood now the same as the other ones?"). It was a single :root { font-size: 17px } rule, and no other built-in theme sets a root size, a line height or a type scale at all — they all take the app's own rem scale off the 16px browser default. Removing the rule rather than writing 16px is what makes Oxblood identical to them, including if the app ever changes its scale. The cream stays. */
/* Pink is NOT purple: Dracula's pink #FF79C6 / #FF92DF does not carry the primary role (purple does), so pink is left exactly as Dracula in --ansi-5 / --ansi-13. Every other non-purple, non-grey Dracula value is copied verbatim (cyan timeline/ANSI, red/green/yellow/orange semantics per mode). */
/* Format notes: Dracula's source defines the ANSI set and the text-tier mixes once (they serve both modes) and has no --destructive-foreground and no surface tokens; this file writes ANSI per mode (dark --ansi-4 / --ansi-12 get the extra lift noted above), derives --destructive-foreground from Dracula's own colours (light #F8F8F2 on #C4314B = 5.1:1; dark #21222C on #FF5555 = 5.0:1 — the canvas #282A36 only reaches 4.5:1 there), and recomputes --ansi-bg-fg-* by Dracula's own stated rule (black or white, whichever contrasts better) — which flips --ansi-bg-fg-4 and --ansi-bg-fg-12 to white in light mode (oxblood is darker than the purple was). --ansi-bg-fg-8 is white in both modes: Dracula's rule on the original comment grey #6272A4 (white 4.7:1 beats black 4.5:1), matching the built-in Dracula verbatim — under the reverted step it had flipped to black on the lighter stepped grey. */
/* Surface note: Dark — sidebar = the comment grey #6272A4 blended into the canvas #282A36 (a grey-blue band, distinct from the page); rows step toward the oxblood; composer/cards/menus = comment-grey tints of the canvas; selection AND the active state = oxblood wash; user bubble = comment-grey wash. */
/* Surface note: Light — sidebar = the comment grey over the near-white canvas (a pale grey-blue band); composer lightened toward white; cards/menus = comment-grey tints; selection = oxblood wash; borders/seams/inputs tinted with the comment grey instead of neutral ink. */


:root, .light {
  /* Anchors */
  --canvas: #f8f8f2;
  --ink: #282a36;
  /* Accent */
  --primary: #7a1f1f;
  --primary-foreground: #ffffff;
  --timeline-accent: #1f6f8b;
  --file-accent: var(--timeline-accent);
  /* Text tiers */
  --muted-foreground: color-mix(in oklch, var(--ink) 70%, var(--canvas));
  --readback-foreground: color-mix(in oklch, var(--ink) 64%, var(--canvas));
  --subtle-foreground: color-mix(in oklch, var(--ink) 58%, var(--canvas));
  /* Semantic */
  --destructive: #c4314b;
  --destructive-foreground: #f8f8f2;
  --destructive-text: #b3243d;
  --warning: #b8762e;
  --warning-text: #8f5a22;
  --attention: #9a7d00;
  --success: #2c7a4b;
  --diff-added: #2c7a4b;
  --diff-removed: #c4314b;
  --pr-merged: #7a1f1f;
  /* Terminal (ANSI) */
  --ansi-0: #21222c;
  --ansi-1: #ff5555;
  --ansi-2: #50fa7b;
  --ansi-3: #f1fa8c;
  --ansi-4: #7a1f1f;
  --ansi-5: #ff79c6;
  --ansi-6: #8be9fd;
  --ansi-7: #f8f8f2;
  --ansi-8: #6272a4;
  --ansi-9: #ff6e6e;
  --ansi-10: #69ff94;
  --ansi-11: #ffffa5;
  --ansi-12: #b23a2e;
  --ansi-13: #ff92df;
  --ansi-14: #a4ffff;
  --ansi-15: #ffffff;
  /* Terminal bg-fg */
  --ansi-bg-fg-0: #ffffff;
  --ansi-bg-fg-1: #000000;
  --ansi-bg-fg-2: #000000;
  --ansi-bg-fg-3: #000000;
  --ansi-bg-fg-4: #ffffff;
  --ansi-bg-fg-5: #000000;
  --ansi-bg-fg-6: #000000;
  --ansi-bg-fg-7: #000000;
  --ansi-bg-fg-8: #ffffff;
  --ansi-bg-fg-9: #000000;
  --ansi-bg-fg-10: #000000;
  --ansi-bg-fg-11: #000000;
  --ansi-bg-fg-12: #ffffff;
  --ansi-bg-fg-13: #000000;
  --ansi-bg-fg-14: #000000;
  --ansi-bg-fg-15: #000000;
  /* Surfaces (round 3) — palette colours given surface jobs; see header notes. */
  --sidebar: #b6bfd2;
  --sidebar-accent: #aea0ac;
  --sidebar-border: color-mix(in oklab, #6272a4 26%, var(--canvas));
  --composer: #fcfcfa;
  --card: #e4e7e9;
  --popover: #e4e7e9;
  --menu-surface: #eff0ee;
  --menu-border: color-mix(in oklab, #6272a4 30%, transparent);
  --secondary: color-mix(in oklab, #6272a4 12%, var(--canvas));
  --accent: color-mix(in oklab, #7a1f1f 14%, var(--canvas));
  --muted: color-mix(in oklab, #6272a4 18%, var(--canvas));
  --state-hover: color-mix(in oklab, #6272a4 9%, transparent);
  --state-active: color-mix(in oklab, #7a1f1f 18%, transparent);
  --surface-selected: color-mix(in oklab, #7a1f1f 20%, transparent);
  --surface-selected-border: color-mix(in oklab, #7a1f1f 38%, transparent);
  --text-selection: color-mix(in oklab, #7a1f1f 30%, transparent);
  --surface-recessed: color-mix(in oklab, #6272a4 13%, transparent);
  --surface-recessed-solid: color-mix(in oklab, #6272a4 13%, var(--canvas));
  --surface-recessed-soft-solid: color-mix(in oklab, #6272a4 8%, var(--canvas));
  --surface-raised: color-mix(in oklab, #6272a4 5%, transparent);
  --surface-raised-solid: color-mix(in oklab, #6272a4 5%, var(--canvas));
  --border: color-mix(in oklab, #6272a4 26%, var(--canvas));
  --border-hairline: color-mix(in oklab, #6272a4 30%, var(--canvas));
  --border-seam: color-mix(in oklab, #6272a4 15%, var(--canvas));
  --input: color-mix(in oklab, #6272a4 40%, var(--canvas));
  --pill-surface: linear-gradient(color-mix(in oklab, #6272a4 15%, transparent), color-mix(in oklab, #6272a4 15%, transparent));
  --pill-surface-selected: linear-gradient(to bottom, color-mix(in oklab, #7a1f1f 17%, var(--canvas)), color-mix(in oklab, #7a1f1f 20%, var(--canvas)));
  --pill-surface-selected-border: color-mix(in oklab, #7a1f1f 32%, var(--canvas));
  --sidebar-search-match: color-mix(in oklab, #7a1f1f 26%, var(--canvas));
  --sidebar-search-match-border: color-mix(in oklab, #7a1f1f 42%, var(--canvas));
}

.dark {
  /* Anchors */
  --canvas: #282a36;
  --ink: #f4f1e8;
  /* Accent */
  --primary: #922d20;
  --primary-foreground: #f4f1e8;
  --timeline-accent: #8be9fd;
  --file-accent: var(--timeline-accent);
  /* Text tiers */
  --muted-foreground: color-mix(in oklch, var(--ink) 70%, var(--canvas));
  --readback-foreground: color-mix(in oklch, var(--ink) 64%, var(--canvas));
  --subtle-foreground: color-mix(in oklch, var(--ink) 58%, var(--canvas));
  /* Semantic */
  --destructive: #ff5555;
  --destructive-foreground: #21222c;
  --destructive-text: #ff7b7b;
  --warning: #ffb86c;
  --warning-text: #ffb86c;
  --attention: #f1fa8c;
  --success: #50fa7b;
  --diff-added: #50fa7b;
  --diff-removed: #ff5555;
  --pr-merged: #922d20;
  /* Terminal (ANSI) */
  --ansi-0: #21222c;
  --ansi-1: #ff5555;
  --ansi-2: #50fa7b;
  --ansi-3: #f1fa8c;
  --ansi-4: #ca6e5c;
  --ansi-5: #ff79c6;
  --ansi-6: #8be9fd;
  --ansi-7: #f8f8f2;
  --ansi-8: #6272a4;
  --ansi-9: #ff6e6e;
  --ansi-10: #69ff94;
  --ansi-11: #ffffa5;
  --ansi-12: #d37f6a;
  --ansi-13: #ff92df;
  --ansi-14: #a4ffff;
  --ansi-15: #ffffff;
  /* Terminal bg-fg */
  --ansi-bg-fg-0: #ffffff;
  --ansi-bg-fg-1: #000000;
  --ansi-bg-fg-2: #000000;
  --ansi-bg-fg-3: #000000;
  --ansi-bg-fg-4: #000000;
  --ansi-bg-fg-5: #000000;
  --ansi-bg-fg-6: #000000;
  --ansi-bg-fg-7: #000000;
  --ansi-bg-fg-8: #ffffff;
  --ansi-bg-fg-9: #000000;
  --ansi-bg-fg-10: #000000;
  --ansi-bg-fg-11: #000000;
  --ansi-bg-fg-12: #000000;
  --ansi-bg-fg-13: #000000;
  --ansi-bg-fg-14: #000000;
  --ansi-bg-fg-15: #000000;
  /* Surfaces (round 3) — palette colours given surface jobs; see header notes. */
  --sidebar: #383e54;
  --sidebar-accent: #5d3d45;
  --sidebar-border: color-mix(in oklab, #6272a4 26%, var(--canvas));
  --composer: #313546;
  --card: #2e3242;
  --popover: #2e3242;
  --menu-surface: #34394d;
  --menu-border: color-mix(in oklab, #6272a4 30%, transparent);
  --secondary: color-mix(in oklab, #6272a4 12%, var(--canvas));
  --accent: color-mix(in oklab, #922d20 14%, var(--canvas));
  --muted: color-mix(in oklab, #6272a4 18%, var(--canvas));
  --state-hover: color-mix(in oklab, #6272a4 9%, transparent);
  --state-active: color-mix(in oklab, #922d20 18%, transparent);
  --surface-selected: color-mix(in oklab, #922d20 20%, transparent);
  --surface-selected-border: color-mix(in oklab, #922d20 38%, transparent);
  --text-selection: color-mix(in oklab, #922d20 30%, transparent);
  --surface-recessed: color-mix(in oklab, #6272a4 13%, transparent);
  --surface-recessed-solid: color-mix(in oklab, #6272a4 13%, var(--canvas));
  --surface-recessed-soft-solid: color-mix(in oklab, #6272a4 8%, var(--canvas));
  --surface-raised: color-mix(in oklab, #6272a4 5%, transparent);
  --surface-raised-solid: color-mix(in oklab, #6272a4 5%, var(--canvas));
  --border: color-mix(in oklab, #6272a4 26%, var(--canvas));
  --border-hairline: color-mix(in oklab, #6272a4 30%, var(--canvas));
  --border-seam: color-mix(in oklab, #6272a4 15%, var(--canvas));
  --input: color-mix(in oklab, #6272a4 40%, var(--canvas));
  --pill-surface: linear-gradient(color-mix(in oklab, #6272a4 15%, transparent), color-mix(in oklab, #6272a4 15%, transparent));
  --pill-surface-selected: linear-gradient(to bottom, color-mix(in oklab, #922d20 17%, var(--canvas)), color-mix(in oklab, #922d20 20%, var(--canvas)));
  --pill-surface-selected-border: color-mix(in oklab, #922d20 32%, var(--canvas));
  --sidebar-search-match: color-mix(in oklab, #922d20 26%, var(--canvas));
  --sidebar-search-match-border: color-mix(in oklab, #922d20 42%, var(--canvas));
}
`;
