export const catppuccinThemeCss = `
:root, .light {
  /* Anchors: Base / Text */
  --canvas: #eff1f5;
  --ink: #4c4f69;

  /* Accent: Mauve */
  --primary: #8839ef;
  --primary-foreground: #eff1f5;
  --timeline-accent: #1e66f5; /* Blue — the timeline tint */
  --file-accent: var(--timeline-accent);

  /* Text tiers: Subtext1 / Subtext0 / Overlay1 */
  --muted-foreground: #5c5f77;
  --readback-foreground: #6c6f85;
  --subtle-foreground: #8c8fa1;

  /* Semantic — Red / Yellow / Peach / Green / Mauve(merged) */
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

  /* Terminal — official Catppuccin Latte ANSI */
  --ansi-0:  #5c5f77;  --ansi-bg-fg-0:  #eff1f5;
  --ansi-1:  #d20f39;  --ansi-bg-fg-1:  #eff1f5;
  --ansi-2:  #40a02b;  --ansi-bg-fg-2:  #eff1f5;
  --ansi-3:  #df8e1d;  --ansi-bg-fg-3:  #11111b;
  --ansi-4:  #1e66f5;  --ansi-bg-fg-4:  #eff1f5;
  --ansi-5:  #ea76cb;  --ansi-bg-fg-5:  #11111b;
  --ansi-6:  #179299;  --ansi-bg-fg-6:  #eff1f5;
  --ansi-7:  #acb0be;  --ansi-bg-fg-7:  #11111b;
  --ansi-8:  #6c6f85;  --ansi-bg-fg-8:  #eff1f5;
  --ansi-9:  #d20f39;  --ansi-bg-fg-9:  #eff1f5;
  --ansi-10: #40a02b;  --ansi-bg-fg-10: #eff1f5;
  --ansi-11: #df8e1d;  --ansi-bg-fg-11: #11111b;
  --ansi-12: #1e66f5;  --ansi-bg-fg-12: #eff1f5;
  --ansi-13: #ea76cb;  --ansi-bg-fg-13: #11111b;
  --ansi-14: #179299;  --ansi-bg-fg-14: #eff1f5;
  --ansi-15: #bcc0cc;  --ansi-bg-fg-15: #11111b;
}
.dark {
  /* War Room: upstream ships Mocha here; War Room's locked dark flavour is
     Frappé (Base / Text anchors below). Same variable set, Frappé values. */
  /* Anchors: Base / Text */
  --canvas: #303446;
  --ink: #c6d0f5;

  /* Accent: Mauve */
  --primary: #ca9ee6;
  --primary-foreground: #303446;
  --timeline-accent: #8caaee; /* Blue */
  --file-accent: var(--timeline-accent);

  /* Text tiers: Subtext1 / Subtext0 / Overlay1 */
  --muted-foreground: #b5bfe2;
  --readback-foreground: #a5adce;
  --subtle-foreground: #838ba7;

  /* Semantic — Frappé pastels so they read on the dark base */
  --destructive: #e78284;
  --destructive-foreground: #303446;
  --destructive-text: #e78284;
  --warning: #e5c890;
  --warning-text: #e5c890;
  --attention: #ef9f76;
  --success: #a6d189;
  --diff-added: #a6d189;
  --diff-removed: #e78284;
  --pr-merged: #ca9ee6;

  /* Terminal — official Catppuccin Frappé ANSI */
  --ansi-0:  #51576d;  --ansi-bg-fg-0:  #c6d0f5;
  --ansi-1:  #e78284;  --ansi-bg-fg-1:  #232634;
  --ansi-2:  #a6d189;  --ansi-bg-fg-2:  #232634;
  --ansi-3:  #e5c890;  --ansi-bg-fg-3:  #232634;
  --ansi-4:  #8caaee;  --ansi-bg-fg-4:  #232634;
  --ansi-5:  #f4b8e4;  --ansi-bg-fg-5:  #232634;
  --ansi-6:  #81c8be;  --ansi-bg-fg-6:  #232634;
  --ansi-7:  #b5bfe2;  --ansi-bg-fg-7:  #232634;
  --ansi-8:  #626880;  --ansi-bg-fg-8:  #c6d0f5;
  --ansi-9:  #e78284;  --ansi-bg-fg-9:  #232634;
  --ansi-10: #a6d189;  --ansi-bg-fg-10: #232634;
  --ansi-11: #e5c890;  --ansi-bg-fg-11: #232634;
  --ansi-12: #8caaee;  --ansi-bg-fg-12: #232634;
  --ansi-13: #f4b8e4;  --ansi-bg-fg-13: #232634;
  --ansi-14: #81c8be;  --ansi-bg-fg-14: #232634;
  --ansi-15: #a5adce;  --ansi-bg-fg-15: #232634;
}
`;
