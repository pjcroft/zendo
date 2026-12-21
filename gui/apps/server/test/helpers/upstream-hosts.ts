import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

// The static half of the no-phone-home proof (no-upstream-phone-home.test.ts).
//
// A runtime test can only watch the calls it happens to trigger, in the
// process it happens to run in, for as long as it happens to wait. A timer
// added to start-server.ts that pings upstream once a minute slips past all
// three limits at once. This scan closes that hole from the other side: every
// mention of an upstream hostname in the shipped source has to be listed
// below, word for word, with a reason. A new mention fails, a changed one
// fails (the old wording goes stale), and so does a new use of a constant
// that already holds an upstream URL, which is how a ping would most likely
// arrive without spelling the hostname at all.
//
// What it cannot do is prove a listed call site stays gated. That part is the
// runtime test's job, plus the call-site pins at the bottom, which make an
// extra fetch or timer in the few network-capable files a deliberate edit to
// this file rather than a quiet one somewhere else.

/** Upstream's own hosts: the website, the Connect relay, and the dead getbb.app predecessor. */
export const UPSTREAM_HOSTS = [
  "cloudroom.dev",
  "cloudroom.run",
  "getbb.app",
] as const;

// Other cloudroom TLDs count too, so a future cloudroom.io does not get a
// free pass. The trailing guards keep API calls out: sdk.cloudroom.org(...) is
// a method, and cloudroom.codexAuth is not cloudroom.co.
const UPSTREAM_HOST =
  /(?<![A-Za-z0-9_-])(?:[A-Za-z0-9*<>-]+\.)*(?:cloudroom\.(?:dev|run|com|io|ai|app|net|co|org)|getbb\.app)(?![A-Za-z0-9-])(?!\()/g;

const UPSTREAM_HOSTNAME =
  /^(?:.+\.)?(?:cloudroom\.(?:dev|run|com|io|ai|app|net|co|org)|getbb\.app)$/;

/** True when a URL, or a bare host, points at upstream or any subdomain of it. */
export function isUpstreamUrl(value: string): boolean {
  const parsed = URL.canParse(value) ? new URL(value) : null;
  if (parsed) return UPSTREAM_HOSTNAME.test(parsed.hostname.toLowerCase());
  return new RegExp(UPSTREAM_HOST.source).test(value);
}

export type UpstreamMentionKind =
  // Comments, copy, CLI help and bundled guide text. Nothing loads it.
  | "text"
  // Manifest schema identifiers, which are compared and never fetched.
  | "schema"
  // A hostname compared against, usually to recognise or reject a page.
  | "host-check"
  // A real upstream URL whose shipped path cannot reach the network.
  | "disabled"
  // Reachable only with a saved upstream account, which Zendo does not have.
  | "account-gated"
  // Loaded only because the user clicked or opened something.
  | "user-initiated"
  // Source that ships but is not loaded.
  | "retired";

export interface AllowedUpstreamMentions {
  file: string;
  kind: UpstreamMentionKind;
  why: string;
  /**
   * The mentions themselves, as exact substrings, one per occurrence. The
   * scan removes each of these once and then fails on any upstream hostname
   * left standing, so listing a file never grants it a blank cheque.
   */
  mentions: readonly string[];
}

export const ALLOWED_UPSTREAM_MENTIONS: readonly AllowedUpstreamMentions[] = [
  {
    file: "apps/app/public/sw.js",
    kind: "host-check",
    why: "Compares its own hostname to retire an old service-worker install; makes no request to it.",
    mentions: [
      'const OLD_INSTALL = self.location.hostname !== "app.cloudroom.run";',
    ],
  },
  {
    file: "apps/app/src/cloud/cloud-mode.ts",
    kind: "host-check",
    why: "Detects that the page itself was served from the upstream phone app.",
    mentions: ['window.location.hostname === "app.cloudroom.run";'],
  },
  {
    file: "apps/app/src/cloud/mac-connection.ts",
    kind: "host-check",
    why: "Detects a relay-served page by its own hostname.",
    mentions: [
      'getRoomDesktopInfo() !== null && window.location.hostname.endsWith(".cloudroom.run");',
    ],
  },
  {
    file: "apps/app/src/cloud/other-mac.ts",
    kind: "text",
    why: "Comment only.",
    mentions: [
      "// The desktop app showing another of your Macs through cloudroom.run. When that Mac drops off the relay, its page",
    ],
  },
  {
    file: "apps/app/src/cloud/phone-relay.ts",
    kind: "host-check",
    why: "Detects a relay-served page by its own hostname.",
    mentions: ['window.location.hostname.endsWith(".cloudroom.run");'],
  },
  {
    file: "apps/app/src/components/Onboarding.tsx",
    kind: "text",
    why: "Sign-in copy shown to the user; no URL is loaded.",
    mentions: [
      '<p className="mt-3 text-base text-(--ob-muted)">Use the account you made on cloudroom.dev.</p>',
      '<p className="mt-6 text-sm text-(--ob-muted)">Already signed in on cloudroom.dev? You come right back.</p>',
      '<p className="mt-3 text-base text-(--ob-muted)">Use the account you made on cloudroom.dev.</p>',
    ],
  },
  {
    file: "apps/app/src/components/StrikeWarning.tsx",
    kind: "user-initiated",
    why: "Terms link in an account strike warning; opened only if the user clicks it.",
    mentions: ['const TERMS_URL = "https://www.cloudroom.dev/terms";'],
  },
  {
    file: "apps/app/src/components/settings/CloudEnvironmentSettingsSection.tsx",
    kind: "text",
    why: "Settings copy for the signed-in cloud environment.",
    mentions: [
      "this setup. Change them here or on your cloudroom.dev dashboard. Both stay in sync.",
      "Synced with cloudroom.dev",
      "Dev build — skill sync to production cloudroom.dev is off. Run against a local website or",
    ],
  },
  {
    file: "apps/app/src/components/sidebar/SidebarUpdatesBadge.tsx",
    kind: "text",
    why: "Comment explaining why the upstream update path stays disabled.",
    mentions: [
      "// app/desktop updates (its download path leads to cloudroom.dev and would",
    ],
  },
  {
    file: "apps/cli/src/commands/cloudroom.ts",
    kind: "text",
    why: "CLI help describing a share link the user pastes in.",
    mentions: [
      "a thread someone shared with you (a cloudroom.dev/s/... link) into a new Local thread. Its",
    ],
  },
  {
    file: "apps/cli/src/commands/plugin.ts",
    kind: "text",
    why: "CLI help and comment for the signed-in plugin publish command.",
    mentions: [
      "/** Publishes or unpublishes on cloudroom.dev, through the app, as the signed-in Cloudroom account. */",
      "(default: cwd) for every Cloudroom user: cloudroom.dev hosts it and lists it on the Plugins",
    ],
  },
  {
    file: "apps/cli/src/commands/setup.ts",
    kind: "text",
    why: "CLI help for a share link the user asks to create.",
    mentions: [
      '.description("Create or update a secret-free share link (cloudroom.dev/setup/<code>) for your Cloudroom setup")',
    ],
  },
  {
    file: "apps/desktop/src/computers.ts",
    kind: "account-gated",
    why: "Relay hostname used only to recognise relay URLs; the relay call itself goes to the saved Connect credential server, which a signed-out install does not have, and Connect is retired.",
    mentions: [
      "// Your Macs on cloudroom.run: list them and open one in this window (ADR 0184 relay).",
      'process.env.CLOUDROOM_CONNECT_URL ?? "https://cloudroom.run",',
      "/** This Mac's cloudroom.run key, from the Connect plugin on the local server: null when it has none (signed out),",
      "/** Every cloudroom.run address this app has a cookie for: other Macs it opened and their port shares. */",
    ],
  },
  {
    file: "apps/desktop/src/main.ts",
    kind: "host-check",
    why: "Rejects dead getbb.app addresses instead of opening them, plus a comment.",
    mentions: [
      'if (target.kind === "custom" && new URL(target.url).hostname.endsWith(".getbb.app")) {',
      "`[desktop] ${target.url} was a getbb.app address, which no longer works — opening ${BUILTIN_SERVER_NAME}`,",
      "// Your other Mac on cloudroom.run. If it doesn't answer, show this Mac and offer to switch once it is back.",
      "`[desktop] ${target.server.name} was a getbb.app address, which no longer works — opening ${BUILTIN_SERVER_NAME}`,",
    ],
  },
  {
    file: "apps/server/src/server.ts",
    kind: "text",
    why: "Comment on the snapshot-only marketplace wiring.",
    mentions: [
      "// server must never pull the third-party catalogue from cloudroom.dev.",
    ],
  },
  {
    file: "apps/server/src/services/cloudroom/account.ts",
    kind: "user-initiated",
    why: "Brand link on the local sign-in callback page; followed only on a click.",
    mentions: [
      '<a class="brand" href="https://www.cloudroom.dev">cloudroom<span>.</span></a>',
    ],
  },
  {
    file: "apps/server/src/services/cloudroom/connect-relay.ts",
    kind: "account-gated",
    why: "Connect registration refuses before fetching when no account is saved, and the Connect plugin is retired. Call sites are pinned below.",
    mentions: [
      'const relay = process.env.CLOUDROOM_CONNECT_URL ?? "https://cloudroom.run";',
      'const DEV_COPY = "Dev copies don\'t connect to cloudroom.run. Set CLOUDROOM_CONNECT_URL to a local relay.";',
      "/** Registers this Mac with Cloudroom Connect on cloudroom.run (ADR 0184). The relay confirms the sign-in with the website. */",
    ],
  },
  {
    file: "apps/server/src/services/cloudroom/protocol.ts",
    kind: "account-gated",
    why: "The one hosted-website constant. Every reference to it is inventoried below, and the account services refuse signed out before any fetch.",
    mentions: [
      'export const HOSTED_WEBSITE = "https://www.cloudroom.dev";',
      "/** Dev copies never auto-sync local skills, MCPs, or logins with production cloudroom.dev (like connect-relay.ts).",
      'HOSTED_WEBSITE || website === "https://cloudroom.dev") && process.env.CLOUDROOM_DEV_SYNC !==',
    ],
  },
  {
    file: "apps/server/src/services/cloudroom/routes.ts",
    kind: "text",
    why: "Error message for blocked dev skill sync.",
    mentions: [
      "builds don't sync skills to production cloudroom.dev. Point to a local website or set",
    ],
  },
  {
    file: "apps/server/src/services/plugin-catalog/curated-marketplace.ts",
    kind: "text",
    why: "Comment on the disabled upstream refresh.",
    mentions: [
      "// Upstream refreshes this marketplace from cloudroom.dev every two hours and",
    ],
  },
  {
    file: "apps/server/src/services/plugin-catalog/marketplace-manifest.ts",
    kind: "disabled",
    why: "Schema identifiers, which are never fetched, plus curated marketplace URLs the app server keeps snapshot-only (curatedMarketplaceSnapshotOnly). The runtime test runs the real periodic refresh against them.",
    mentions: [
      '"https://www.cloudroom.dev/marketplace/schemas/marketplace.schema.json";',
      '"https://www.cloudroom.dev/marketplace/schemas/marketplace-v2.schema.json";',
      '"https://getbb.app/schemas/marketplace.schema.json";',
      '"https://getbb.app/schemas/marketplace-v2.schema.json";',
      '"https://www.cloudroom.dev/marketplace/v2/marketplace.json";',
      '"https://getbb.app/marketplace/v1/marketplace.json";',
      '"https://getbb.app/marketplace/v2/marketplace.json";',
    ],
  },
  {
    file: "apps/server/src/services/plugin-catalog/marketplace-publishers.ts",
    kind: "host-check",
    why: "Prefix check that labels a publisher; the registry string is never requested here.",
    mentions: [
      "/** Plugins from `room-cli plugin publish` live on cloudroom.dev, listed in the same catalog as the BB community's. */",
      'return npmRegistry?.startsWith("https://www.cloudroom.dev/")',
    ],
  },
  {
    file: "apps/server/src/services/plugin-catalog/plugin-catalog-service.ts",
    kind: "text",
    why: "Comments on the snapshot-only marketplace.",
    mentions: [
      "// upstream default refreshes it from cloudroom.dev every two hours). The",
      "// already held the fetched ~498-entry cloudroom.dev manifest) and",
    ],
  },
  {
    file: "apps/server/src/services/plugins/builtin-registry.ts",
    kind: "text",
    why: "Comments recording why Connect is retired.",
    mentions: [
      "// service and the cloudroom.run machine access are dead weight and an",
      "// War Room tweak #11: Cloudroom Connect (phone relay / cloudroom.run).",
    ],
  },
  {
    file: "apps/server/src/services/plugins/collection-manifest.ts",
    kind: "schema",
    why: "Schema identifiers accepted in manifests; never fetched.",
    mentions: [
      '"https://www.cloudroom.dev/marketplace/schemas/plugins.schema.json";',
      '"https://cloudroom.dev/schemas/plugins.schema.json";',
      '"https://getbb.app/schemas/plugins.schema.json";',
    ],
  },
  {
    file: "packages/config/src/env-vars.ts",
    kind: "disabled",
    why: "Default marketplace URL. The app server seeds that marketplace from the bundled snapshot and refuses to refresh it from the network.",
    mentions: ['"https://www.cloudroom.dev/marketplace/v2/marketplace.json";'],
  },
  {
    file: "packages/plugin-sdk/src/backend-contract.ts",
    kind: "text",
    why: "Doc comment example.",
    mentions: ['/** Relay apex without a scheme, e.g. "cloudroom.run". */'],
  },
  {
    file: "packages/sdk/src/areas/cloudroom.ts",
    kind: "text",
    why: "Doc comments on signed-in cloud calls.",
    mentions: [
      "/** True in dev builds signed into production cloudroom.dev, where skill sync is turned off. */",
      "/** Registers this Mac with Cloudroom Connect on cloudroom.run and returns its tunnel credential. */",
    ],
  },
  {
    file: "packages/templates/src/plugin-starter-templates.ts",
    kind: "user-initiated",
    why: "UI registry URL written into a scaffolded plugin config; only a shadcn command the user runs in that project reads it.",
    mentions: ['"https://www.cloudroom.dev/marketplace/registry/{name}.json";'],
  },
  {
    file: "packages/templates/src/templates/room-guide-environments.md",
    kind: "text",
    why: "Bundled guide text an agent or user reads. It names upstream pages but runs nothing.",
    mentions: [
      "https://<id>.cloudroom.run. It sets itself up once you are signed in to Cloudroom:",
      "restart. A phone opens cloudroom.dev/m and signs in with the Cloudroom account.",
      "`https://<id>--<port>.cloudroom.run`; remote-host URLs use",
      "`https://<machine-id>--<port>.cloudroom.run` and proxy directly through that",
    ],
  },
  {
    file: "packages/templates/src/templates/room-guide-machines.md",
    kind: "text",
    why: "Bundled guide text an agent or user reads. It names upstream pages but runs nothing.",
    mentions: [
      "keeps working. If unsure, set a new password at https://www.cloudroom.dev/password, or",
      "relaunching the desktop app or downloading it from https://www.cloudroom.dev;",
    ],
  },
  {
    file: "packages/templates/src/templates/room-guide-plugins.md",
    kind: "text",
    why: "Bundled guide text an agent or user reads. It names upstream pages but runs nothing.",
    mentions: [
      "first asks for one browser approval for Cloud. Codex accounts need a Cloudroom sign-in: cloudroom.dev keeps and renews",
      "to cloudroom.dev, which hosts it and lists it on",
      '"$schema": "https://www.cloudroom.dev/marketplace/schemas/plugins.schema.json",',
      "https://www.cloudroom.dev/marketplace/v2/marketplace.json. Set ROOM_MARKETPLACE_URL to",
      "https://www.cloudroom.dev/marketplace/v2/stats.json. cloudroom re-reads that",
      "the plugin detail page in the app and on getbb.app. It says the same thing as",
    ],
  },
  {
    file: "plugins/room-official.json",
    kind: "user-initiated",
    why: "Automations screenshots in the bundled catalog. The browser loads them only when the user opens that plugin listing; nothing fetches them on start or on a timer.",
    mentions: [
      '"https://www.cloudroom.dev/marketplace/official/automations-catalog.png",',
      '"https://www.cloudroom.dev/marketplace/official/automations-sidebar.png"',
    ],
  },
  {
    file: "plugins/automations/templates-view.tsx",
    kind: "text",
    why: "Stale comment; the catalog serves the bundled snapshot.",
    mentions: [
      "/** Live catalog fetched from www.cloudroom.dev/loops/templates.json (falls back to bundled snapshot). */",
    ],
  },
  {
    file: "plugins/automations/templates.ts",
    kind: "text",
    why: "Stale comment; the catalog serves the bundled snapshot.",
    mentions: [
      "// Ready-made loops (docs/scopes/loops.md, Templates). Live list is served from www.cloudroom.dev/loops/templates.json;",
    ],
  },
  {
    file: "plugins/automations/src/templates-catalog.ts",
    kind: "disabled",
    why: "Templates URL whose fetch implementation is null unless a test injects one, so the shipped plugin cannot refresh it. Call sites are pinned below.",
    mentions: [
      "// 60s stale-while-revalidate over www.cloudroom.dev/loops/templates.json, persisted to plugin KV, with bundled fallback.",
      'const HOSTED_WEBSITE = "https://www.cloudroom.dev";',
    ],
  },
  {
    file: "plugins/cloudroom-guide/skills/plugin-authoring/references/distribution.md",
    kind: "text",
    why: "Bundled guide text an agent or user reads. It names upstream pages but runs nothing.",
    mentions: [
      '"$schema": "https://www.cloudroom.dev/marketplace/schemas/plugins.schema.json",',
      '"$schema": "https://getbb.app/schemas/marketplace.schema.json",',
    ],
  },
  {
    file: "plugins/cloudroom-guide/skills/room-cli/references/app-settings.md",
    kind: "text",
    why: "Bundled guide text an agent or user reads. It names upstream pages but runs nothing.",
    mentions: [
      "with `Built with [Cloudroom](https://cloudroom.dev)`; off, Claude Code writes its own line.",
      "overrides it. Details: https://cloudroom.dev/privacy.",
    ],
  },
  {
    file: "plugins/cloudroom-guide/skills/room-cli/references/command-index.md",
    kind: "text",
    why: "Bundled guide text an agent or user reads. It names upstream pages but runs nothing.",
    mentions: [
      "a tool with `setup set`, read https://www.cloudroom.dev/docs/cloud-environment.md: tools must",
      "`cloud share` makes a read-only `cloudroom.dev/s/...` link to a thread's messages (no",
      "with your own key) and returns a 30-day `cloudroom.dev/setup/<code>` link. `setup apply`",
    ],
  },
  {
    file: "plugins/cloudroom-guide/skills/room-cli/references/plugins.md",
    kind: "text",
    why: "Bundled guide text an agent or user reads. It names upstream pages but runs nothing.",
    mentions: [
      "`https://getbb.app/marketplace/v2/marketplace.json`. A 404 response causes",
      "one fallback request to `https://getbb.app/marketplace/v1/marketplace.json`",
    ],
  },
  {
    file: "plugins/cloudroom-guide/skills/room-cli/references/thread-creation.md",
    kind: "text",
    why: "Bundled guide text an agent or user reads. It names upstream pages but runs nothing.",
    mentions: [
      "through cloudroom.run; removing the machine revokes it. It uses",
    ],
  },
  {
    file: "plugins/cloudroom-guide/skills/room-cli/references/thread-operation.md",
    kind: "text",
    why: "Bundled guide text an agent or user reads. It names upstream pages but runs nothing.",
    mentions: [
      "- Phone: the user opens cloudroom.dev/m, signs in with their Cloudroom",
    ],
  },
  {
    file: "plugins/connect/PLUGIN_OVERVIEW.md",
    kind: "retired",
    why: "Connect is in RETIRED_BUNDLED_PLUGIN_NAMES and is not loaded; the source stays for a possible restore.",
    mentions: [
      "another computer, at a private `https://<id>.cloudroom.run` address. It runs on Cloudroom's own",
      "- Phone setup: open cloudroom.dev/m on your phone and sign in with your",
      "The app runs at `app.cloudroom.run`",
      "→ Cloudroom Connect shows a QR code for cloudroom.dev/m, and `room-cli connect phone` prints",
    ],
  },
  {
    file: "plugins/connect/app.tsx",
    kind: "retired",
    why: "Connect is in RETIRED_BUNDLED_PLUGIN_NAMES and is not loaded; the source stays for a possible restore.",
    mentions: [
      '<span className="font-medium text-foreground">cloudroom.dev/m</span>',
    ],
  },
  {
    file: "plugins/connect/skills/share-server-links/SKILL.md",
    kind: "retired",
    why: "Connect is in RETIRED_BUNDLED_PLUGIN_NAMES and is not loaded; the source stays for a possible restore.",
    mentions: [
      "To set up a new phone, send the user to cloudroom.dev/m to sign in",
    ],
  },
  {
    file: "plugins/connect/src/cli.ts",
    kind: "retired",
    why: "Connect is in RETIRED_BUNDLED_PLUGIN_NAMES and is not loaded; the source stays for a possible restore.",
    mentions: [
      '"Cloudroom Connect opens this Cloudroom from your phone at https://app.cloudroom.run.",',
      '"On your phone, open cloudroom.dev/m, sign in, and add the app to your home screen.",',
      '"Open this Cloudroom from your phone at cloudroom.run and share ports",',
    ],
  },
  {
    file: "plugins/connect/src/rpc.ts",
    kind: "retired",
    why: "Connect is in RETIRED_BUNDLED_PLUGIN_NAMES and is not loaded; the source stays for a possible restore.",
    mentions: [
      "/** This Mac's cloudroom.run key. The desktop app keeps it to list and open your other Macs. */",
    ],
  },
  {
    file: "plugins/connect/src/server-access.ts",
    kind: "retired",
    why: "Connect is in RETIRED_BUNDLED_PLUGIN_NAMES and is not loaded; the source stays for a possible restore.",
    mentions: [
      "description: `Use this ${COMPUTER}'s private cloudroom.run address.`,",
    ],
  },
  {
    file: "plugins/connect/src/tunnel.ts",
    kind: "retired",
    why: "Connect is in RETIRED_BUNDLED_PLUGIN_NAMES and is not loaded; the source stays for a possible restore.",
    mentions: ['return "cloudroom.run";'],
  },
  {
    file: "plugins/connect/src/types.ts",
    kind: "retired",
    why: "Connect is in RETIRED_BUNDLED_PLUGIN_NAMES and is not loaded; the source stays for a possible restore.",
    mentions: ['export const PHONE_SETUP_URL = "https://www.cloudroom.dev/m";'],
  },
  {
    file: "plugins/provider-cloudroom-agent/server.ts",
    kind: "account-gated",
    why: "Install link for a provider that is off until the user turns it on and needs a signed-in account.",
    mentions: ['installUrl: "https://cloudroom.dev",'],
  },
  {
    file: "plugins/provider-cloudroom-agent/src/host.ts",
    kind: "account-gated",
    why: "Placeholder inference base URL replaced by the signed-in grant; the provider is off by default.",
    mentions: ['baseUrl: "https://www.cloudroom.dev/api/inference",'],
  },
];

/**
 * Every reference to a constant that holds, or resolves to, an upstream URL.
 * Spelling the hostname is not the only way to phone home: importing
 * HOSTED_WEBSITE into a timer would do it with no new mention at all, so the
 * references are inventoried by file and count.
 */
export const UPSTREAM_CONSTANT_REFERENCES: Readonly<
  Record<string, Readonly<Record<string, number>>>
> = {
  HOSTED_WEBSITE: {
    "apps/server/src/services/cloudroom/account-auth.ts": 2,
    "apps/server/src/services/cloudroom/commands.ts": 2,
    "apps/server/src/services/cloudroom/protocol.ts": 6,
    "apps/server/src/services/cloudroom/runtime.ts": 3,
    "apps/server/src/services/cloudroom/status-previews.ts": 2,
    "plugins/automations/src/templates-catalog.ts": 3,
  },
  configuredWebsite: {
    "apps/server/src/services/cloudroom/account.ts": 2,
    "apps/server/src/services/cloudroom/commands.ts": 2,
    "apps/server/src/services/cloudroom/protocol.ts": 2,
  },
  CLOUDROOM_MARKETPLACE_V2_URL: {
    "apps/server/src/services/plugin-catalog/marketplace-manifest.ts": 1,
  },
  CURATED_MARKETPLACE_V1_URL: {
    "apps/server/src/services/plugin-catalog/marketplace-manifest.ts": 3,
  },
  CURATED_MARKETPLACE_V2_URL: {
    "apps/server/src/services/plugin-catalog/marketplace-manifest.ts": 3,
  },
  curatedMarketplaceManifestUrls: {
    "apps/server/src/services/plugin-catalog/marketplace-manifest.ts": 1,
    "apps/server/src/services/plugin-catalog/plugin-catalog-service.ts": 2,
  },
  DEFAULT_ROOM_MARKETPLACE_URL: {
    "packages/config/src/env-vars.ts": 1,
    "packages/config/src/server.ts": 2,
  },
  CLOUDROOM_UI_REGISTRY_URL: {
    "packages/templates/src/plugin-starter-templates.ts": 3,
  },
  PHONE_SETUP_URL: {
    "plugins/connect/src/cli.ts": 3,
    "plugins/connect/src/types.ts": 1,
  },
  TERMS_URL: { "apps/app/src/components/StrikeWarning.tsx": 2 },
  RELAY_HOST: { "apps/desktop/src/computers.ts": 2 },
};

/**
 * Fetch and timer counts in the files where an autonomous ping could hide
 * behind an already-listed URL: the startup wiring, the telemetry sender,
 * and the services that hold an upstream address in a local variable. Big
 * shared files are deliberately not pinned, since a count there would break
 * on ordinary work and teach people to bump numbers without looking.
 */
export const NETWORK_CALL_SITE_PINS: readonly {
  file: string;
  why: string;
  fetch: number;
  timers: number;
  rawNetwork: number;
}[] = [
  {
    file: "apps/server/src/start-server.ts",
    why: "Startup wiring installs the sweep interval and a shutdown timeout, and talks to the network through services only. A direct fetch here is the counterexample this scan exists for.",
    fetch: 0,
    timers: 2,
    rawNetwork: 0,
  },
  {
    file: "apps/server/src/services/system/telemetry.ts",
    why: "The sender, its queue and its flush timers were deleted in build 65. Nothing here may grow one back.",
    fetch: 0,
    timers: 0,
    rawNetwork: 0,
  },
  {
    file: "apps/server/src/services/cloudroom/protocol.ts",
    why: "Holds HOSTED_WEBSITE and never requests anything itself.",
    fetch: 0,
    timers: 3,
    rawNetwork: 0,
  },
  {
    file: "apps/server/src/services/cloudroom/connect-relay.ts",
    why: "One fetch, the account-gated Connect registration, and no timer to run it unasked.",
    fetch: 1,
    timers: 0,
    rawNetwork: 0,
  },
  {
    file: "apps/desktop/src/computers.ts",
    why: "One relay fetch, reached only with a saved Connect credential.",
    fetch: 1,
    timers: 4,
    rawNetwork: 0,
  },
  {
    file: "plugins/automations/src/templates-catalog.ts",
    why: "One fetch through an implementation that is null in the shipped plugin, plus its abort timeout.",
    fetch: 1,
    timers: 1,
    rawNetwork: 0,
  },
  {
    file: "plugins/provider-cloudroom-agent/server.ts",
    why: "Its interval asks the local server for a grant; the plugin is off by default and the server refuses signed out.",
    fetch: 0,
    timers: 1,
    rawNetwork: 0,
  },
  {
    file: "plugins/provider-cloudroom-agent/src/host.ts",
    why: "Hands Pi a placeholder base URL and requests nothing itself.",
    fetch: 0,
    timers: 0,
    rawNetwork: 0,
  },
];

// The trees that go into the app. apps/connect and apps/vps are upstream's own
// relay and sandbox infrastructure, which Zendo neither ships nor runs, and
// desktop scripts and READMEs stay on the build machine. Tests, stories,
// fixtures and generated output are out for the usual reason: a test has to be
// able to name the thing it proves absent.
const SHIPPED_TREES = [
  "apps/app",
  "apps/cli",
  "apps/desktop/src",
  "apps/host-daemon",
  "apps/server/src",
  "packages",
  "plugins",
] as const;

const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  ".bundled-runtime",
  ".bundled-runtimes",
  ".turbo",
  "generated",
  "release.noindex",
  "__tests__",
  "__fixtures__",
  ".ladle",
  "test",
  "tests",
]);

const SHIPPED_FILE =
  /\.(ts|tsx|js|mjs|cjs|json|jsonc|md|svg|yaml|yml|html|css|sh|py)$/;

/** Shipped source, keyed by path relative to gui/. */
export function shippedSourceFiles(gui: string): Map<string, string> {
  const files = new Map<string, string>();
  const scan = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) scan(join(dir, entry.name));
        continue;
      }
      if (!SHIPPED_FILE.test(entry.name)) continue;
      if (/\.test\.|\.stories\./.test(entry.name)) continue;
      const path = join(dir, entry.name);
      files.set(relative(gui, path), readFileSync(path, "utf8"));
    }
  };
  for (const tree of SHIPPED_TREES) scan(join(gui, tree));
  return files;
}

const lineOf = (text: string, index: number): number =>
  text.slice(0, index).split("\n").length;

/**
 * Problems with the upstream mentions in `files`: mentions nobody listed,
 * and listed mentions that are no longer there. Both directions matter. The
 * second is what stops the list rotting into a set of files that may say
 * anything, and it catches a listed comment quietly rewritten into a call.
 */
export function upstreamMentionProblems(
  files: ReadonlyMap<string, string>,
  allowed: readonly AllowedUpstreamMentions[] = ALLOWED_UPSTREAM_MENTIONS,
): string[] {
  const problems: string[] = [];
  const byFile = new Map(allowed.map((entry) => [entry.file, entry]));
  for (const entry of allowed) {
    if (!files.has(entry.file)) {
      problems.push(
        `${entry.file}: listed here, but it is not shipped source any more`,
      );
    }
  }
  for (const [file, text] of files) {
    let rest = text;
    for (const mention of byFile.get(file)?.mentions ?? []) {
      if (!rest.includes(mention)) {
        problems.push(
          `${file}: listed mention is gone, so the list no longer describes this file: ${mention}`,
        );
        continue;
      }
      rest = rest.replace(mention, "");
    }
    // Most files never name upstream at all, and a substring check says so
    // far faster than the full pattern does.
    if (!rest.includes("cloudroom.") && !rest.includes("getbb.app")) continue;
    for (const match of rest.matchAll(UPSTREAM_HOST)) {
      const line = lineOf(rest, match.index);
      const source = (rest.split("\n")[line - 1] ?? "").trim().slice(0, 160);
      problems.push(
        `${file}:${line}: unlisted upstream host ${match[0]} -- ${source}`,
      );
    }
  }
  return problems;
}

/** Problems with who references a constant that already holds an upstream URL. */
export function upstreamConstantProblems(
  files: ReadonlyMap<string, string>,
  expected: typeof UPSTREAM_CONSTANT_REFERENCES = UPSTREAM_CONSTANT_REFERENCES,
): string[] {
  const problems: string[] = [];
  for (const [name, byFile] of Object.entries(expected)) {
    const pattern = new RegExp(`\\b${name}\\b`, "g");
    const seen = new Set<string>();
    for (const [file, text] of files) {
      if (!text.includes(name)) continue;
      const count = [...text.matchAll(pattern)].length;
      if (count === 0) continue;
      seen.add(file);
      const listed = byFile[file];
      if (listed === undefined) {
        problems.push(
          `${file}: ${count} unlisted reference(s) to ${name}, which holds an upstream URL`,
        );
      } else if (listed !== count) {
        problems.push(
          `${file}: ${count} reference(s) to ${name}, ${listed} listed. A new use of an upstream URL needs a reason here.`,
        );
      }
    }
    for (const file of Object.keys(byFile)) {
      if (!seen.has(file)) {
        problems.push(
          `${file}: listed for ${name}, but it does not reference it any more`,
        );
      }
    }
  }
  return problems;
}

const countOf = (text: string, pattern: RegExp): number =>
  [...text.matchAll(pattern)].length;

/** Problems with the fetch, timer and raw-network counts in the pinned files. */
export function networkCallSiteProblems(
  files: ReadonlyMap<string, string>,
  pins: typeof NETWORK_CALL_SITE_PINS = NETWORK_CALL_SITE_PINS,
): string[] {
  const problems: string[] = [];
  for (const pin of pins) {
    const text = files.get(pin.file);
    if (text === undefined) {
      problems.push(
        `${pin.file}: pinned here, but it is not shipped source any more`,
      );
      continue;
    }
    const actual = {
      fetch: countOf(text, /\bfetch(?:Impl)?\s*\(/g),
      timers: countOf(text, /\bset(?:Interval|Timeout)\s*\(/g),
      rawNetwork: countOf(
        text,
        /node:https?["']|\bhttpsRequest\b|\bhttpRequest\b|\bnew WebSocket\b|\bsendBeacon\b|\bXMLHttpRequest\b/g,
      ),
    };
    for (const key of ["fetch", "timers", "rawNetwork"] as const) {
      if (actual[key] !== pin[key]) {
        problems.push(
          `${pin.file}: ${actual[key]} ${key} call site(s), ${pin[key]} pinned. ${pin.why}`,
        );
      }
    }
  }
  return problems;
}
