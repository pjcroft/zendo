import type { MarketplaceManifest } from "./marketplace-manifest.js";
import { CURATED_PLUGIN_MARKETPLACE_NAME } from "@cloudroom/server-contract";

export const BUNDLED_CURATED_MARKETPLACE: MarketplaceManifest = {
  schemaVersion: 1,
  name: CURATED_PLUGIN_MARKETPLACE_NAME,
  displayName: "BB Community",
  description:
    "Compatible plugins from Cloudroom creators and BB Community.",
  plugins: [
    {
      id: "thread-hover-cards",
      displayName: "Thread Hover Cards",
      description:
        "Preview thread status, the latest agent update, and repository or PR context from the sidebar.",
      icon: "ZoomIn",
      tags: ["interface", "threads", "sidebar"],
      author: { name: "Bersabel Tadesse", github: "brsbl" },
      source: {
        git: {
          url: "https://github.com/brsbl/bb-plugins.git",
          ref: "30f91fd977ba1ce60532af27a68534464fb62516",
        },
      },
    },
    {
      id: "prompt-shaper",
      displayName: "Prompt Improver",
      description:
        "Adds an Improve prompt action to the composer that sends your rough draft to a hidden helper agent, which applies the prompt-shaper skill to rewrite it into a clear, complete prompt and returns it in place for review before you send.",
      icon: "AiContentGenerator01",
      tags: ["agent-interaction", "prompts"],
      author: { name: "Bersabel Tadesse", github: "brsbl" },
      source: {
        git: {
          url: "https://github.com/brsbl/bb-plugins.git",
          ref: "1c6bb2e8ad3551466981e7eb027cc4b1f3428cac",
        },
      },
    },
  ],
};

// War Room tweak #12: bb-community ships as an EMPTY snapshot in War Room.
// Upstream refreshes this marketplace from cloudroom.dev every two hours and
// keeps whatever manifest was last fetched in the local DB (Paul's app had
// already pulled the ~498-entry remote manifest). War Room never fetches it:
// when the app server runs with `curatedMarketplaceSnapshotOnly` (see
// plugin-catalog-service.ts and its call site in server.ts), the catalog
// service seeds this empty manifest over whatever is stored — so the
// third-party section has no entries and never appears — and refuses to
// refresh the curated row. The upstream bundled snapshot above is kept for
// restore: seed BUNDLED_CURATED_MARKETPLACE again and drop the flag.
export const SEEDED_CURATED_MARKETPLACE: MarketplaceManifest = {
  ...BUNDLED_CURATED_MARKETPLACE,
  plugins: [],
};
