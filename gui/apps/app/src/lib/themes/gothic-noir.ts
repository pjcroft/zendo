export const gothicNoirThemeCss = `
/* Gothic Noir — Paul's palette (hexes printed on his card "Gothic noir": #000000 / #D1D0D0 / #988686 / #5C4E4E — a monochrome warm-grey ramp, only four colours) */
/* Built-in palette (Tweak #18, 2026-12-13): promoted from Paul's approved
   custom preview of the same name. The full token set below — the 51 palette
   tokens AND the round-3 surface overrides — is carried verbatim, so the
   built-in looks identical to the preview he approved. */
/* Deviation note: All four card colours are used verbatim in identity roles: #000000 is the dark canvas, the light ink and the dark primary-foreground; #D1D0D0 is the light canvas, the dark ink, dark ansi-7 and the light destructive-foreground; #988686 is the dark primary (raw), the light subtle-foreground, the dark readback tier and light ansi-7; #5C4E4E is the light primary (raw), the light muted-foreground, light ansi-0 and dark ansi-8. */
/* Deviation note: The taupe #988686 cannot hold a light-mode primary button (2.2:1 against the #D1D0D0 canvas, 3.6:1 against white), so the light half gives primary to the ramp's dark end #5C4E4E with the card's own light grey as foreground (5.1:1), while the dark half uses the taupe raw with a pure-black foreground (6.1:1). No colour was darkened or lightened to make the gates — the ramp's own ends swap jobs between halves. */
/* Deviation note: The palette has no accent hue and no red/amber/green: destructive (brick-grey), warning (ochre-grey), success (sage-grey) and the ANSI hues (slate-grey blue, mauve-grey magenta, grey-teal cyan) are all derived as desaturated warm-grey-family tints — the most muted semantic/ANSI set of any War Room theme, by design: a black-and-white photograph with warm shadows, not a colour theme. Remaining text tiers (#776A6A, #ADA0A0, #BDB8B8) are blends of the ramp. */
/* Surface note: Light — sidebar = the taupe blended over the grey canvas (a warm grey band, clearly distinct from the page), rows stepping toward #5C4E4E; composer = the canvas lightened toward white; cards/menus = taupe-grey tints of the canvas; selection = taupe wash; user bubble = taupe wash. */
/* Build 57 (2026-12-18, Paul's hexes): the dark main window was #26241E, not
   the card's true black, and the text on it is warm cream #F7EFDA (13.5:1).
   He likes the theme, so this is a re-anchor, not a redesign. The text tiers
   derive from the cream toward the canvas (muted 82% / readback 72% /
   subtle 64% in oklch — 9.1 / 7.2 / 5.9:1 on the canvas) rather than staying
   the cooler greys, which would have read grey-blue next to the cream; the
   terminal's white and bright white come from the cream for the same reason.
   Cards, popovers, composer and menus were literal tints just off black, so
   on the lifted canvas they'd have been dark holes in the middle of the
   window — they now blend the ramp's #5C4E4E into var(--canvas) (16 / 26 /
   36%), keeping their old order. Everything already expressed as a taupe
   mix with var(--canvas) or transparent (borders, seams, recessed/code,
   selection, pills, search match) followed the canvas on its own. */
/* Surface note: Dark — the sidebar keeps its #322929 warm brown-grey band
   and #463A3A accent rows verbatim: neither was near-black, and the mauve
   band still separates from the browner canvas by hue, just more quietly
   than it did from true black. The taupe #988686 stays the primary fill
   (4.5:1 on the canvas, 6.1:1 under its black foreground — a canvas-coloured
   foreground would be 4.499:1, under AA), while --primary-text takes the
   lifted taupe #ADA0A0, because raw taupe as small text drops to ~4.1:1 on
   a card. Selection AND the active state = taupe wash; user bubble = taupe
   wash. The light half is untouched — the cream is dark-mode text, and it
   couldn't carry text on the light grey canvas. */

/* Build 58, Gothic B (2026-12-18): Paul picked #1D1B16 from renderings of
   his own screenshot, with the cream #F7EFDA unchanged (15.0:1). In that
   rendering the sidebar band stayed #322929 and the main-window surfaces
   moved down with the canvas, so the sidebar stays verbatim here too --
   its separation from the canvas roughly doubles (oklab delta 3.4 to
   7.0), which is the look he approved. The card/composer/menu/border/
   code/hover/selected tokens already mix into var(--canvas), and a
   darker canvas lengthens the distance they mix across, so every one
   separates slightly MORE than in build 57 rather than flattening
   (card 2.9 to 3.5, composer 4.6 to 5.6, border 9.8 to 10.8, code
   recessed 5.4 to 6.1, selected 8.3 to 9.3). Three things needed a
   hand: the text tiers go 82/72/64% to 83/74/67% so mixing toward a
   darker canvas doesn't dim text Paul had already approved (muted
   lands back on its old #CDC6B4); --sidebar-accent eases #463A3A to
   #403535, because subtle text on the old accent was 4.1:1 and the
   darker canvas would have taken it to 3.9:1 -- it's 4.6:1 now; and
   --destructive-text lifts a step to #B38D87 so a destructive menu
   item clears AA on the menu surface (4.4 to 4.6:1), while the fill
   stays. Paul's own bubble gets deep burgundy #35272A (his pick: he
   doesn't want it to stand out too much, just a slightly different
   colour) -- cream on it is 12.4:1, and it sits 7.1 oklab from the
   canvas against the old taupe wash's 6.7, so the difference he sees
   is hue, not brightness. The bubble has its own --user-bubble token
   now, because --state-active also paints selected sidebar rows, tab
   pills and composer buttons. Dark only: burgundy can't carry the
   light half's black text. */

/* Build 60 (2026-12-18, Paul's own rendering): a cool grey frame around a
   warm centre, and this supersedes build 58's burgundy bubble outright.
   The sidebar leaves the warm ramp for neutral charcoal #1B1B1B, with
   neutral steps above it so a selected row still reads at a glance
   (#2C2C2D under its taupe ring, #343434 seams) and a search match keeps
   just enough warmth to be findable. Paul's bubbles are grey #242425 --
   cream on them is 13.5:1, and they separate from the warm canvas by hue
   as much as by value, which is the quiet difference his rendering shows.
   The main window doesn't move: canvas stays Gothic B #1D1B16 with the
   cream #F7EFDA, cards and menus keep their warm mixes, and the composer
   takes the warm #27251F from his rendering as a literal, because a mix
   that happened to land near it would drift the next time the canvas
   moved. Light half untouched. */

:root, .light {
  /* Anchors */
  --canvas: #d1d0d0;
  --ink: #000000;
  /* Accent */
  --primary: #5c4e4e;
  --primary-foreground: #d1d0d0;
  --timeline-accent: #756363;
  --file-accent: var(--timeline-accent);
  /* Text tiers */
  --muted-foreground: #5c4e4e;
  --readback-foreground: #776a6a;
  --subtle-foreground: #988686;
  /* Semantic */
  --destructive: #8a5a54;
  --destructive-foreground: #d1d0d0;
  --destructive-text: #8a5a54;
  --warning: #8a7350;
  --warning-text: #6e5a3e;
  --attention: #7a5f4e;
  --success: #6b7263;
  --diff-added: #6b7263;
  --diff-removed: #8a5a54;
  --pr-merged: #7d6b6b;
  /* Terminal (ANSI) */
  --ansi-0: #5c4e4e;
  --ansi-1: #8a5a54;
  --ansi-2: #6b7263;
  --ansi-3: #8a7350;
  --ansi-4: #5f6b72;
  --ansi-5: #7d6570;
  --ansi-6: #5f726e;
  --ansi-7: #988686;
  --ansi-8: #2a2424;
  --ansi-9: #a06a62;
  --ansi-10: #7e8774;
  --ansi-11: #a8895e;
  --ansi-12: #74828a;
  --ansi-13: #937783;
  --ansi-14: #74908a;
  --ansi-15: #f4f3f3;
  /* Terminal bg-fg */
  --ansi-bg-fg-0: #d1d0d0;
  --ansi-bg-fg-1: #d1d0d0;
  --ansi-bg-fg-2: #d1d0d0;
  --ansi-bg-fg-3: #d1d0d0;
  --ansi-bg-fg-4: #d1d0d0;
  --ansi-bg-fg-5: #d1d0d0;
  --ansi-bg-fg-6: #d1d0d0;
  --ansi-bg-fg-7: #000000;
  --ansi-bg-fg-8: #d1d0d0;
  --ansi-bg-fg-9: #000000;
  --ansi-bg-fg-10: #000000;
  --ansi-bg-fg-11: #000000;
  --ansi-bg-fg-12: #000000;
  --ansi-bg-fg-13: #000000;
  --ansi-bg-fg-14: #000000;
  --ansi-bg-fg-15: #000000;
  /* Surfaces (round 3) — palette colours given surface jobs; see header notes. */
  --sidebar: #bbb4b4;
  --sidebar-accent: #aea3a3;
  --sidebar-border: color-mix(in oklab, #5c4e4e 26%, var(--canvas));
  --composer: #e4e3e3;
  --card: #c7c3c3;
  --popover: #c7c3c3;
  --menu-surface: #dbd9d9;
  --menu-border: color-mix(in oklab, #5c4e4e 30%, transparent);
  --secondary: color-mix(in oklab, #5c4e4e 12%, var(--canvas));
  --accent: color-mix(in oklab, #988686 12%, var(--canvas));
  --muted: color-mix(in oklab, #5c4e4e 18%, var(--canvas));
  --state-hover: color-mix(in oklab, #5c4e4e 9%, transparent);
  --state-active: color-mix(in oklab, #988686 16%, transparent);
  --surface-selected: color-mix(in oklab, #988686 16%, transparent);
  --surface-selected-border: color-mix(in oklab, #988686 38%, transparent);
  --text-selection: color-mix(in oklab, #988686 30%, transparent);
  --surface-recessed: color-mix(in oklab, #988686 13%, transparent);
  --surface-recessed-solid: color-mix(in oklab, #988686 13%, var(--canvas));
  --surface-recessed-soft-solid: color-mix(in oklab, #988686 8%, var(--canvas));
  --surface-raised: color-mix(in oklab, #5c4e4e 5%, transparent);
  --surface-raised-solid: color-mix(in oklab, #5c4e4e 5%, var(--canvas));
  --border: color-mix(in oklab, #5c4e4e 26%, var(--canvas));
  --border-hairline: color-mix(in oklab, #5c4e4e 30%, var(--canvas));
  --border-seam: color-mix(in oklab, #5c4e4e 15%, var(--canvas));
  --input: color-mix(in oklab, #5c4e4e 40%, var(--canvas));
  --pill-surface: linear-gradient(color-mix(in oklab, #5c4e4e 15%, transparent), color-mix(in oklab, #5c4e4e 15%, transparent));
  --pill-surface-selected: linear-gradient(to bottom, color-mix(in oklab, #988686 17%, var(--canvas)), color-mix(in oklab, #988686 20%, var(--canvas)));
  --pill-surface-selected-border: color-mix(in oklab, #988686 32%, var(--canvas));
  --sidebar-search-match: color-mix(in oklab, #7a5f4e 26%, var(--canvas));
  --sidebar-search-match-border: color-mix(in oklab, #7a5f4e 42%, var(--canvas));
}

.dark {
  /* Anchors */
  --canvas: #1d1b16;
  --ink: #f7efda;
  /* Accent */
  --primary: #988686;
  --primary-foreground: #000000;
  --primary-text: #ada0a0;
  --timeline-accent: #ada0a0;
  --file-accent: var(--timeline-accent);
  /* Text tiers */
  --muted-foreground: color-mix(in oklch, var(--ink) 83%, var(--canvas));
  --readback-foreground: color-mix(in oklch, var(--ink) 74%, var(--canvas));
  --subtle-foreground: color-mix(in oklch, var(--ink) 67%, var(--canvas));
  /* Semantic */
  --destructive: #b08a84;
  --destructive-foreground: #000000;
  --destructive-text: #b38d87;
  --warning: #bfa87e;
  --warning-text: #bfa87e;
  --attention: #b09a94;
  --success: #97a08e;
  --diff-added: #97a08e;
  --diff-removed: #b08a84;
  --pr-merged: #988686;
  /* Terminal (ANSI) */
  --ansi-0: #383030;
  --ansi-1: #b08a84;
  --ansi-2: #97a08e;
  --ansi-3: #bfa87e;
  --ansi-4: #8e9aa2;
  --ansi-5: #ac8e99;
  --ansi-6: #8ea8a2;
  --ansi-7: #d2cbb8;
  --ansi-8: #5c4e4e;
  --ansi-9: #c29c96;
  --ansi-10: #adb8a2;
  --ansi-11: #d3be97;
  --ansi-12: #a5b1b8;
  --ansi-13: #c0a5b0;
  --ansi-14: #a9c2bb;
  --ansi-15: #f7efda;
  /* Terminal bg-fg */
  --ansi-bg-fg-0: #f7efda;
  --ansi-bg-fg-1: #000000;
  --ansi-bg-fg-2: #000000;
  --ansi-bg-fg-3: #000000;
  --ansi-bg-fg-4: #000000;
  --ansi-bg-fg-5: #000000;
  --ansi-bg-fg-6: #000000;
  --ansi-bg-fg-7: #000000;
  --ansi-bg-fg-8: #f7efda;
  --ansi-bg-fg-9: #000000;
  --ansi-bg-fg-10: #000000;
  --ansi-bg-fg-11: #000000;
  --ansi-bg-fg-12: #000000;
  --ansi-bg-fg-13: #000000;
  --ansi-bg-fg-14: #000000;
  --ansi-bg-fg-15: #000000;
  /* Surfaces (round 3) — palette colours given surface jobs; see header notes. */
  --sidebar: #1b1b1b;
  --sidebar-accent: #2c2c2d;
  --sidebar-border: #343434;
  --composer: #27251f;
  --card: color-mix(in oklab, #5c4e4e 16%, var(--canvas));
  --popover: color-mix(in oklab, #5c4e4e 16%, var(--canvas));
  --menu-surface: color-mix(in oklab, #5c4e4e 36%, var(--canvas));
  --menu-border: color-mix(in oklab, #988686 30%, transparent);
  --secondary: color-mix(in oklab, #988686 12%, var(--canvas));
  --accent: color-mix(in oklab, #988686 12%, var(--canvas));
  --muted: color-mix(in oklab, #988686 18%, var(--canvas));
  --state-hover: color-mix(in oklab, #988686 9%, transparent);
  --state-active: color-mix(in oklab, #988686 16%, transparent);
  --user-bubble: #242425;
  --surface-selected: color-mix(in oklab, #988686 20%, transparent);
  --surface-selected-border: color-mix(in oklab, #988686 38%, transparent);
  --text-selection: color-mix(in oklab, #988686 30%, transparent);
  --surface-recessed: color-mix(in oklab, #988686 13%, transparent);
  --surface-recessed-solid: color-mix(in oklab, #988686 13%, var(--canvas));
  --surface-recessed-soft-solid: color-mix(in oklab, #988686 8%, var(--canvas));
  --surface-raised: color-mix(in oklab, #988686 5%, transparent);
  --surface-raised-solid: color-mix(in oklab, #988686 5%, var(--canvas));
  --border: color-mix(in oklab, #988686 26%, var(--canvas));
  --border-hairline: color-mix(in oklab, #988686 30%, var(--canvas));
  --border-seam: color-mix(in oklab, #988686 15%, var(--canvas));
  --input: color-mix(in oklab, #988686 40%, var(--canvas));
  --pill-surface: linear-gradient(color-mix(in oklab, #988686 15%, transparent), color-mix(in oklab, #988686 15%, transparent));
  --pill-surface-selected: linear-gradient(to bottom, color-mix(in oklab, #988686 17%, var(--canvas)), color-mix(in oklab, #988686 20%, var(--canvas)));
  --pill-surface-selected-border: color-mix(in oklab, #988686 32%, var(--canvas));
  --sidebar-search-match: #3a372e;
  --sidebar-search-match-border: #5a5443;
}
`;
