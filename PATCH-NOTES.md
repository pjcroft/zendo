# War Room patch — notes

The War Room patch is the second commit in this repo, on top of the pristine
upstream import. `git diff HEAD~1 --stat` shows the whole patch: 24 files
changed plus new font/SVG assets. Nothing else was touched; upstream
Apache 2.0 license notices are intact (LICENSE/NOTICE staged at `gui/` root
in the import commit because electron-builder's `extraResources` expects
them there).

## Identity — "War Room"

| File | Change |
|---|---|
| `gui/apps/desktop/electron-builder.config.json` | `productName` → "War Room"; `appId` → `com.pjcroft.warroom` (distinct from stock `dev.cloudroom.gui`, so War Room installs **alongside** the stock app with its own profile); DMG title → "War Room"; protocol display name → "War Room" (scheme stays `cloudroom` so links from Paul's core keep working); macOS usage-description strings now say "War Room agents…". |
| `gui/apps/desktop/scripts/desktop-release-channel.mjs` | Stable release config: `applicationName`/`windowsInstallName` → "War Room", `appId` → `com.pjcroft.warroom`. This generated config is what electron-builder actually packages from. |
| `gui/apps/desktop/src/desktop-update-provider.ts` | Runtime release info `applicationName` → "War Room" / "War Room Nightly" (drives `app.setName()`, About panel). |
| `gui/apps/app/src/components/layout/BrandMark.tsx` | Top-bar wordmark: "cloudroom" + square dot → "War Room". |
| `gui/apps/app/index.html` | Window `<title>` → "War Room". |

Internal package names (`@cloudroom/*`), the `cloudroom` URL scheme, env var
names and storage keys deliberately keep their upstream names — renaming them
would break compatibility with Paul's already-running core for zero user
benefit.

## Auto-update — neutralised

| File | Change |
|---|---|
| `gui/apps/desktop/src/desktop-update-provider.ts` | Default update feed base URL changed from upstream's GitHub Releases URL to `https://127.0.0.1:9/war-room-updates-disabled/`. |
| `gui/apps/desktop/scripts/desktop-release-channel.mjs` | Same change for the build-time copy of the constant. |

electron-builder's config already had `"publish": null`. With a dead
loopback feed, the packaged app can never download or install a stock
upstream build over the War Room build. A manual update *check* will simply
fail to connect — harmless. The `ROOM_DESKTOP_UPDATE_BASE_URL` build-time
override still works if a self-hosted feed is ever wanted.

## Theme — Catppuccin Latte (light, default) + Frappé (dark)

| File | Change |
|---|---|
| `gui/apps/app/src/lib/themes/catppuccin.ts` | The `.dark` block's Mocha values replaced with official Catppuccin **Frappé** values (base `#303446`, text `#c6d0f5`, mauve `#ca9ee6`, blue `#8caaee`, Frappé ANSI palette, crust `#232634`). The `.light` block was already official Latte upstream and is unchanged. Variable parity verified: both blocks define the identical 51 variables. |
| `gui/packages/domain/src/app-theme.ts` | `defaultAppTheme.themeId`: `"default"` → `"catppuccin"`, so a fresh profile starts in Latte/Frappé. The switch stays exactly where upstream puts it — Settings → Appearance. No top-bar toggle was added. |

## Fonts — IBM Plex Sans (UI) + Source Serif 4 (reading)

| File | Change |
|---|---|
| `gui/apps/app/src/assets/ibm-plex-sans/` (new) | Variable woff2 (latin, normal + italic) from Fontsource, with an `ibm-plex-sans.css` that mirrors the bundled Inter `@font-face` pattern. |
| `gui/apps/app/src/assets/source-serif/` (new) | Same for Source Serif 4. |
| `gui/apps/app/public/licenses/ibm-plex-sans-OFL.txt`, `source-serif-OFL.txt` (new) | The fonts' OFL license texts, beside the existing `inter-OFL.txt`. |
| `gui/apps/app/src/app.css` | Two `@import` lines for the new font CSS; plus one unlayered rule at the end: the assistant message column (`[data-message-column]` without a user bubble) gets `font-family: var(--font-serif)`. User bubbles and chrome keep the sans. |
| `gui/apps/app/src/components/ui/theme.css` | In both `:root` blocks: `--font-sans` → `"IBM Plex Sans Variable", "IBM Plex Sans", Inter, sans-serif`; `--font-serif` → `"Source Serif 4 Variable", "Source Serif 4", Charter, Georgia, serif` (the locked serif stack). Components that already opt into `font-serif` (page headings, onboarding, plan loops) pick the new serif up automatically. |

Limitation: only the **latin** subsets are bundled (Paul's working
language); other scripts fall back to the next font in the stack, exactly
as they would with a system font.

## UI cleanliness

| File | Change |
|---|---|
| `gui/apps/app/src/components/ui/theme.css` | `--radius: 0.5rem` → `0.375rem` in both `:root` blocks. Every radius in the app derives from this variable (`--radius-lg` = the base = **6px** controls, md 4px, sm 2px, xl 10px). No component was rewritten. Shadows were already near-flat upstream (2px offset, no blur) and were left alone. Hairline dividers already exist upstream (`--room-hairline`). |

## Logo — Radar Contours (variant B, locked)

Geometry and colours copied verbatim from the approved War Room Renderings
space (symbols `#wr-logo-b` and its bold icon cut `#wr-icon-b`): nested
angular W contours in sapphire/teal, mauve sweep arm and contact point.
Canonical SVGs are kept at `gui/assets/war-room-logo.svg` (full mark) and
`gui/assets/war-room-icon.svg` (bold cut), Frappé colours baked in with the
Latte hexes noted in comments.

| File | Change |
|---|---|
| `gui/assets/room-logo.png` | The one in-app logo asset (top bar, onboarding, About): full mark, Frappé colours on a Frappé-base tile (the app rounds the corners itself, as it did for the stock lime tile). |
| `gui/apps/desktop/assets/icon.png` (1024) + `icon.icns` | Bold icon cut on a rounded Frappé tile, transparent outside the tile — the Space's approved Dock presentation. The `.icns` was packed on Linux from the standard PNG iconset members. |
| `gui/apps/desktop/assets/loading-logo.png` | Same art as `room-logo.png` at 240px. |
| `gui/apps/app/public/` default icon set | `favicon-16x16.png`, `favicon-32x32.png`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `icon-192-maskable.png`, `icon-512-maskable.png` regenerated as the bold cut on the Frappé tile. The colour-suffixed variants (used by the favicon-colour preference) were left upstream. |

Rasterisation note: the PNGs were drawn with Python/PIL from the SVG
geometry; PIL's line joints are round rather than the SVG's sharp miters.
At icon sizes the mark reads identically; the SVGs remain the sharp
masters if a future build wants vector-exact renders.

## Harness brand colours

Paul's rule: colour = harness identity only, never status; filled dot =
running, hollow = idle (that behaviour is upstream's and untouched).

| File | Change |
|---|---|
| `gui/apps/app/src/lib/provider-icon.ts` | Added `WAR_ROOM_PROVIDER_TINTS` as a **fallback** in `getProviderIconTintStyle`: a tint the server declares still wins; the map only fills in when none is declared. Keys: `claude-code` `#D97757`, `antigravity`/`acp-antigravity` `#4796E3`, `codex`/`openai` `#10A37F`, `pi`/`openrouter` Catppuccin mauve (`#8839ef` light / `#ca9ee6` dark), `qwen` `#615CED`, `deepseek` `#4D6BFE`. |
| `gui/apps/app/src/assets/working-spinners/antigravity.json` | Working-spinner colour `#4285F4` → locked `#4796E3`. |
| `gui/apps/app/src/assets/working-spinners/codex.json` | `"foreground"` → `#10A37F`. |
| `gui/apps/app/src/assets/working-spinners/pi.json` | `#A798D7` → `#8839ef` (Latte mauve; the spinner format takes a single hex, so it can't follow the theme — the icon tint above can and does). Claude Code's spinner was already `#D97757` upstream. |

Honest scope note: Qwen and DeepSeek reach War Room as *models/providers
inside* Pi/OpenCode, and this UI's provider icons are per-provider, so
their colours apply wherever a `qwen`/`deepseek` provider id surfaces
(e.g. a named custom provider); model rows inside Pi keep Pi's mauve.

## Verification done on the build VM (no Mac available)

- All five changed TS/TSX files pass a TypeScript **syntax** check
  (transpile-only, TypeScript 5.9.3): `catppuccin.ts`, `app-theme.ts`,
  `provider-icon.ts`, `BrandMark.tsx`, `desktop-update-provider.ts`.
- `desktop-release-channel.mjs` passes `node --check`.
- `electron-builder.config.json` and the three spinner JSONs parse as
  valid JSON; productName reads "War Room".
- Theme parity script: light and dark blocks of the patched Catppuccin
  theme define the identical 51 CSS variables.
- CSS brace balance verified for `theme.css`, `app.css` and both new font
  CSS files; the font stacks and `--radius: 0.375rem` are present in both
  `:root` blocks.
- Generated PNGs visually inspected (icon + in-app logo render as the
  approved mark); `icon.icns` recognised by `file` as a Mac OS X icon.
- Font woff2 files verified as real WOFF2 (Fontsource variable fonts).

**Not** verified here — only the Mac build proves these: full typecheck,
the Vite/Electron bundle, electron-builder packaging, the generated builder
config's interaction with the new appId, and Gatekeeper behaviour.

## Known upstream-test impacts (accepted, by design)

These upstream tests assert the old identity and will fail in the fork;
none of them are in the documented build path (build + typecheck only):

- `apps/desktop/test/electron-builder-config.test.ts` — expects
  `productName`/application name "Cloudroom".
- `apps/desktop/test/desktop-update-provider.test.ts` — expects the
  GitHub update-feed URL.
- `apps/app/src/lib/themes/preview.test.ts` / palette previews may snapshot
  Mocha hexes for the dark Catppuccin preview.

Behaviour preserved where it matters: `reasoning-labels.test.ts`'s tint
contract (declared tint wins; id-less/string-less calls return `undefined`)
still holds under the patched `getProviderIconTintStyle`.

---

# Tweak #1: OpenRouter model curator — Settings checklist + curated Pi picker

Paul asked (2026-12-12) for the Rakazo-style model curation inside War Room:
a searchable checklist of the whole OpenRouter catalogue in Settings; the
models he ticks are the ones the Pi picker offers.

## Files changed

| File | Change |
|---|---|
| `gui/apps/app/src/lib/openrouter-models.ts` | **New.** The selection store + catalogue client. Follows the existing `audio-input-device-preference.ts` pattern (jotai `atomWithStorage` + `createLocalStorageSyncStorage`). Storage key `room.openRouter.selectedModels`. Stores **bare** OpenRouter ids (e.g. `anthropic/claude-sonnet-4.5`); `openRouterPiModelId()` renders the full `openrouter/<bare>` form the picker/core use. Pre-seeded default = Paul's server-side Pi `enabledModels`: `anthropic/claude-sonnet-4.5`, `openai/gpt-5.1`, `google/gemini-3-pro-preview`, `deepseek/deepseek-chat`, `x-ai/grok-4`. A stored empty array stays empty (Paul can untick everything); corrupt entries are filtered out. `fetchOpenRouterCatalog()` GETs the public `https://openrouter.ai/api/v1/models` (no key) and returns `{id, name}[]` sorted by id. |
| `gui/apps/app/src/components/settings/OpenRouterModelsSettingsSection.tsx` | **New.** Settings → Agents → "OpenRouter models". Search box, "{n} selected" count, note that these are the models offered in the Pi picker. Catalogue via react-query (key `openrouter-models-catalog`, no retry); rows grouped by provider prefix (id before the first `/`), each row a shared-ui `Checkbox` in a label (pattern from `InstallCliSkillsDialog`). Selected models that OpenRouter has since delisted are merged back into the list so they can be unticked. On catalogue fetch failure it shows the error and notes the current selection still applies. |
| `gui/apps/app/src/components/settings/settings-sections.ts` | Nav entry `{ id: "openrouter-models", label: "OpenRouter models", icon: "Bot" }` added after `providers`, and `section("openrouter-models")` added to the **Agents** group after `section("providers")`. `SettingsSectionId` derives from the nav array, so no other type change was needed. |
| `gui/apps/app/src/components/settings/settings-search.ts` | Search-index entry for the new page (keywords: openrouter, models, pi, picker, curate, select, allowlist, catalogue). |
| `gui/apps/app/src/views/SettingsView.tsx` | Renders `<OpenRouterModelsSettingsSection />` when `activeSection === "openrouter-models"`. |
| `gui/apps/app/src/hooks/useThreadCreationOptions.ts` | The picker merge (below). |

## How the picker merge works

For a Pi thread on Paul's self-hosted core, the picker previously offered
exactly one model: the core reports no Pi model list, so the app injects the
core profile's model (`openrouter/anthropic/claude-sonnet-4.5`) as the single
`hostModels` entry. `useThreadCreationOptions` now appends every curated
model that isn't already in that list, constructing each entry exactly the
way the injected core model is constructed (same reasoning levels), with
`isDefault: false`. The hook drives the new-thread composer, the in-thread
steering/follow-up picker, and embedded chats, so curated models are
selectable when starting **and** steering a Pi thread. Picking one persists
through the existing stored provider/model selection and resolves against
the merged list. The core API accepts a per-session model (proven in the
2026-12-12 stress test: a Pi session ran on `deepseek/deepseek-chat`).

## Limitations

- The merge rides the existing `hostModels` path, so it applies to Pi on a
  self-hosted core (cloud-profile thread) — the only Pi context Paul uses.
  It does not add models to other harnesses' pickers.
- The selection is an app-local preference (localStorage in the app
  profile). It is **not** synced back to the core's Pi `enabledModels`; the
  core's own list still governs what the server advertises, and the two
  start out identical because the app pre-seeds from it.
- Verification on this Linux VM: TS/TSX syntax check of every changed file
  via Bun's transpiler — all pass. A full scoped typecheck was not run (the
  repo has no installed `node_modules` on this VM and the available
  TypeScript builds are the TS7 native layout without a usable
  `lib/typescript.js` API entry); Electron packaging was not attempted here
  (it runs on Paul's Mac via `build-on-mac.sh`).

---

# Tweak #2: remove Cloudroom-cloud UI items + exhaustive GUI rebrand

Paul's principle (2026-12-12): "this should be removed from everything
Cloudroom — essentially using the open-source code to create my very own
app." So beyond the listed removals, every user-visible "Cloudroom" string
in the GUI that names **this app/product** now says "War Room". The rule
applied throughout: the app/product → "War Room"; the upstream cloud
*service* (its account, plans, credits, feature names) keeps its real name,
because renaming a third-party service the UI must still describe
truthfully would mislead. Package names, bundle ids, URL schemes, core
protocol strings, and LICENSE/NOTICE are untouched.

## Removals

| Item | Change |
|---|---|
| Settings sidebar footer "Sign in to Cloudroom / Local threads only" | `components/settings/SettingsAccountMenu.tsx`: the signed-out branch now returns `null` (with a comment). The signed-in account menu is untouched — it only renders with a real Cloudroom account. Now-unused `Link` / `getSettingsSectionRoutePath` imports removed. |
| Settings sidebar "Refer & earn" card | `components/settings/SettingsSidebar.tsx`: the `earn={<EarnSidebarCard />}` prop and its import removed (the prop was optional). The Referrals settings *page* itself is left in place — the listed item was the sidebar card. |
| Top-bar "Report a bug" button | `views/thread-detail/ThreadDetailView.tsx`: button removed from the thread header (the share button remains); the `reportBug` callback, the `REPORT_BUG_PROMPT` constant (it addressed "David, the founder of Cloudroom"), and the now-unused `useMediaQuery` / `fetchWithAppSurface` / `isPromptDraftEmpty` imports removed. |
| Sidebar footer "Report a bug" item | `components/sidebar/sidebarFooterPreferences.ts`: the builtin item is no longer offered in the footer (or in the footer-customisation settings, which read the same list). The `"report-bug"` member of `BuiltinFooterId` is deliberately kept so the plugin footer API and stored footer preferences stay valid. |
| Sidebar-bottom "⬇ Cloudroom" pill | Identified: it is the app/host update chip in `components/sidebar/SidebarUpdatesBadge.tsx` (download icon + the literal text "Cloudroom"). Its download path leads to cloudroom.dev and would replace War Room with the stock app, so app/desktop update counts no longer raise the pill (`roomUpdateCount` is now only the stuck-host-daemon count — a recovery control). The pill's remaining strings say "War Room". The separate provider-CLI update chip in the same component is untouched. |
| "Uncensored" harness | Hidden at the two GUI filter points: `hooks/useThreadCreationOptions.ts` (`providerOptions` now filters `id === "uncensored"` before mapping; the raw list still drives readiness/selection logic) and `components/settings/ProvidersSettingsSection.tsx` (`serverProviders` filters it out of the Settings harness list). `UncensoredGateDialog` and the core-side gate logic are left in place — unreachable once the harness can't be picked. |

## Rebrand sweep (display copy)

~170 exact-string replacements across 80+ files in `gui/apps/app/src`,
plus the Electron shell (`gui/apps/desktop/src`) and the app boot splash
(`gui/apps/app/index.html`). Covered: composer placeholder ("Ask War
Room"), window/document titles, onboarding product strings ("Set up War
Room", "Sign in to" heading mark, telemetry note, "Open War Room on
login"), error messages the GUI owns (`cloud/cloud-*.ts`), settings labels
and descriptions (incl. "Show War Room name", CLI skills naming), plugin
browser/marketplace framing ("War Room plugins", "Built for War Room",
"Built into War Room"), skills provenance ("War Room Official"), update
toasts and banners, the Move-to-Applications prompt, command-palette
descriptions, GUI-owned agent prompt/template text (`lib/fix-prompts.ts`
diagnostic prompts, `hooks/useFirstAgent.ts` first-day prompt, the custom
palette prompt in SettingsView), and desktop dialog titles ("Could not
start War Room", "War Room is already running", …).

About page (`AboutSettingsSection.tsx`): the `cloudroom.dev` link and the
link to the upstream GitHub repo were removed from the About links (the
internal Changelog link and the "Built on BB" framework credit remain).
The giant telemetry description in `SettingsView.tsx` lost its
"Details: cloudroom.dev/privacy." tail.

## Deliberately left — known remnants (with reasons)

- **The upstream cloud service keeps its name** where the UI refers to
  that service itself: "Sign in to Cloudroom" buttons
  (`ProjectSelector`, `ThreadShareButton`, `CloudroomAccountSettings`),
  the Cloudroom account settings page, onboarding account steps
  ("Your Cloudroom account", "No Cloudroom account needed.", the
  cloudroom.dev sign-in text), plan/credits copy, `VpsSettings`
  (Cloudroom Cloud VPS surface), `StrikeWarning` (their sandbox
  firewall), `Wrapped`/`wrapped-card` (their cloud year-in-review),
  `CloudEnvironmentSettingsSection` cloud-sync copy, and the
  ThreadNaming data-flow disclosures (they truthfully describe data sent
  to the upstream service).
- **Feature/provider names**: "Cloudroom Connect" (plugin + Settings tab
  + connection notification), "Cloudroom Agent" (upstream's own agent
  provider, `PlanLimitRow`), the "Cloudroom system prompt" settings
  labels (they name the core's built-in prompt — see core note below).
- **Publisher attribution**: "By Cloudroom" badges and
  `plugin-marketplace-author.ts` (its `author.name !== "Cloudroom"`
  comparison is logic keyed on the real publisher name), `cloud-plugins.ts`
  `publisherLabel: "Cloudroom"`, the upstream-star `StarPrompt` card
  (it asks users to star upstream's repo; it only renders with upstream
  cloud data Paul doesn't have).
- **Load-bearing matchers**: regexes/strings that match text the core
  generates — `cloud-prompt-suggestion.ts` markers (`[Cloudroom]`, …),
  `GeneratedConversationMessage`'s `[Cloudroom] Child thread…` regex,
  `LoopRunMarker`'s automation regex, `MissingProviderCliRow`'s error
  regex, `lib/fix-prompts.ts` error-prefix matchers, and the
  `room-cli-shim.ts` "# Managed by Cloudroom" file marker.
- **Factual descriptions of upstream behaviour**: the "Built with
  Cloudroom" commit-trailer description in Defaults settings (the trailer
  is written core-side), the agent-feedback settings description
  (SettingsView — it describes a channel to upstream's founder; candidate
  for a future hide), `lib/upgrade-prompt.ts` billing URLs and the
  Uncensored gate's terms link (upstream service URLs inside cloud
  surfaces that are hidden or unreachable in Paul's setup),
  `cloud-automations.ts` loops-template feed URL (a data feed Loops
  actually uses).
- **Console/log-only strings** (`[Cloudroom]` crash prefixes, plugin
  console warnings) and all code identifiers, file names, package names,
  storage keys, env vars.
- **Upstream release tooling** under `gui/apps/desktop/scripts/`
  (`install-macos.mjs`, `notarize-once.sh`, nightly channel entries):
  they reference the stock `Cloudroom.app` bundle and are not part of
  Paul's build path (`build-on-mac.sh` + electron-builder, whose stable
  channel the War Room patch already rebranded).
- **`gui/apps/server` and `gui/packages` display strings**: the TS local
  server only serves local threads on the same machine, which Paul never
  runs (his threads run on the core; his Macs are never enrolled). Its
  strings are the same class as the core binary's — see below.
- **The Rust core binary** (Paul runs the released upstream binary
  server-side): its built-in agent prompt text still says Cloudroom.
  Forking/building the core is a separate future project Paul hasn't
  ordered.

## Grep evidence (after the sweep)

- `gui/apps/app/src`: 333 total "Cloudroom" occurrences remain
  (non-test), of which ~74 are in string/display contexts — every one of
  those falls in the remnant classes above (service references,
  attribution, matchers, console). All other occurrences are code
  identifiers (`useCloudroomAccount`, `sdk.cloudroom.*`, type names).
- Whole `gui/` tree: ~1,531 occurrences, overwhelmingly identifiers in
  `apps/server`, `packages/*`, tests and release scripts (classes above).

## Verification

TS/TSX syntax check of all 86 changed files via Bun's transpiler — all
pass. No full typecheck or packaging on this VM (same limitation as
Tweak #1). One known upstream-test impact: `CloudroomAccountSettings.test.tsx`
expects the `settings-account-card` testid in a signed-out render; the
signed-in branch keeps the testid. Upstream tests are not part of Paul's
build (`build-on-mac.sh` runs build + typecheck only).

---

# Tweak #1 amendment: server-side storage investigated — export/import list shipped instead

Paul ruled (2026-12-12 16:04 CST) that the OpenRouter curator selection
must be stored **server-side** so his two Macs can never disagree. That
was investigated properly before changing anything; the honest result is
that **no GUI-reachable core-backed store exists in this pass**:

- The app's one generic cross-device store is the core's UI-preferences
  endpoint (`createSyncedPreferenceAtom` / `sdk` ui-preferences). Keys
  are a fixed registry (`UI_PREFERENCE_KEYS` +
  `uiPreferenceDefinitions` in `gui/packages/domain/src/ui-preferences.ts`,
  zod-validated). The reference server silently drops unknown keys on
  read (`isUiPreferenceKey` filter in
  `gui/apps/server/src/services/system/ui-preferences.ts`) and rejects
  them on write (`requireUiPreferenceKey` in the route). The released
  Rust Core implements the same contract with its own compiled registry,
  so a fork-only key (e.g. `openRouter.selectedModels`) would not survive
  a round trip through Paul's core.
- App (general) settings are schema'd the same way (field-by-field merge
  server-side), and plugin settings belong to core-hosted plugins with
  their own schemas — neither accepts a GUI-invented field.
- Pi's own `enabledModels` (the server-side list the selection mirrors)
  is not exposed anywhere in the GUI contract: `enabledModels` appears
  nowhere in `gui/apps/app/src` or `gui/packages` outside this feature's
  own comments. There is no API for the GUI to read or write it.

**What a real server-side version needs** (any one of): a core build that
registers a new UI-preference key (or app-settings field) for the
selection — i.e. forking the core, the same future project as the core
rebrand; a core plugin that owns a settings key for the list; or a core
API exposing Pi's `enabledModels`, at which point the curator should bind
directly to it and the picker merge should read it instead.

**Shipped instead** (the amendment's fallback, not silently passed off as
server-side): the selection remains an app-local preference, restructured
as a single self-contained list value — one JSON array of bare model ids
(`serializeOpenRouterModelSelection` /
`parseOpenRouterModelSelectionJson` in `lib/openrouter-models.ts`), which
is exactly the payload a future core-backed store would carry. The
Settings page now has **Copy list** / **Import list…** controls so Paul
can move the list between his Macs in seconds, and its description says
plainly that the list is stored in the app install. First-run behaviour
is unchanged (pre-seeded from the core's Pi allowlist).

Also in this amendment, per the same ruling round: each catalogue row
now shows the model's context window and per-1M-token input/output
pricing from the public catalogue (information only — no spend caps or
warnings; Paul watches spend himself). `fetchOpenRouterCatalog` parses
`context_length` and `pricing` alongside id/name.

Files changed: `gui/apps/app/src/lib/openrouter-models.ts`,
`gui/apps/app/src/components/settings/OpenRouterModelsSettingsSection.tsx`.
Verification: Bun-transpiler syntax check of both files (same level as
Tweak #1).

---

# Tweak #3: slim the GUI — hide unused Cloudroom-cloud/Mac-side surface

Method: **hide, don't delete**. Every item below is hidden at a single
render/nav point and can be restored in minutes; the restore instruction
is given per item. Paul's profile: self-hosted core only, Macs never
enrolled as agent machines, no Cloudroom account, no upstream cloud,
models live on deb-gpu — never on the Mac.

## Hidden

| Item | Where / how hidden | Restore |
|---|---|---|
| Settings → Machines page | `settings-sections.ts`: `section("machines")` removed from the Machines nav group (the group keeps its Cloudroom Connect plugin tab); its settings-search entries removed from `settings-search.ts`. The page component and the SettingsView branch remain — the page is still reachable by a direct route, just unlisted. **The core connection was verified NOT to live here**: "Connect your own Core" is in Settings → Account (`CloudroomAccountSettings` / `SelfHostedCoreForm`), untouched. | Add `section("machines")` back at the head of the Machines group members and restore the search entries. |
| Settings → Cloud environment page | Same pattern: `section("cloud-environment")` removed from the Cloud nav group + search entries removed. The page configures Cloudroom's *hosted* cloud environment (cloud skills/MCP/API keys/repos synced with cloudroom.dev) — cloud-only, confirmed by reading `CloudEnvironmentSettingsSection`. The Cloud group keeps RepoSync, Auto-delete and Thread access. The component file is untouched (other sections import helpers from it). | Add `section("cloud-environment")` back at the head of the Cloud group members and restore the search entries. |
| Picker row "Download local model…" | `ModelReasoningPicker.tsx`: a module-level `SHOW_LOCAL_MODEL_DOWNLOAD = false` now gates the row's render condition. The local-model installer machinery itself is untouched. | Set the constant to `true`. |
| Settings → Agents "Not installed" catalogue | `ProvidersSettingsSection.tsx`: the rendered `installable` list is filtered through `INSTALLABLE_ALLOWLIST` — `claude-code`, `codex`, `pi`, `opencode`, `antigravity` (compared with any `acp-` prefix stripped). Cursor, omp, Grok Build, fx, OpenClaw, Droid, Kilo Code, Cline (and Hermes, Devin, Kimi, Agent Zero) no longer appear as install offers. Installed harness rows are unaffected, as is the Removed list. | Add the harness id to `INSTALLABLE_ALLOWLIST`, or drop the allowlist clause from the `installable` filter. |
| "Try Cloud" card above the composer | `ThreadDetailPromptArea.tsx`: the `TryCloudCard` render (an upsell to move a thread to Cloudroom's cloud) removed, with its import. Component untouched. | Re-add the render line + import. |
| "Star Cloudroom on GitHub" card + popup | `ThreadDetailPromptArea.tsx`: `StarCard` render removed; `App.tsx`: `StarPrompt` popup render removed; both imports removed. Components untouched. | Re-add the renders + imports. |
| Settings → "Send agent feedback" toggle | `SettingsView.tsx`: the Privacy & diagnostics toggle (agents sending bug reports to the upstream maker — the settings half of the Report-a-bug machinery removed in Tweak #2) removed, with its props plumbing. **And** the default flipped: `packages/domain/src/app-settings.ts` now defaults `bugReportsEnabled` to `false` (zod default + defaults object), so fresh installs start off. ⚠️ A value already stored on Paul's core does not change by itself: if it was ever resolved as `true`, it stays `true` until changed in the stored settings — the toggle is still visible in the current (pre-Tweak-#3) build if he wants to switch it off there first. | Re-add the toggle block + props in SettingsView; the domain default can stay `false` independently. |

## Checked and kept

- **Agents → Limits tab — KEPT.** It is not about cloud credits/quotas:
  it holds Auto-compact (context compaction thresholds) and Retry
  (retrying turns after provider overloads / subscription-limit resets).
  Both are useful against Paul's own providers.
- **Settings → Cloud group remainder — KEPT.** RepoSync (plugin),
  Auto-delete (thread retention) and Thread access were not confirmed
  cloud-only; per the slimming rule, uncertain items stay.
- **Settings → Account page — KEPT, untouched.** It holds the core
  connection ("Connect your own Core") as well as the (inert, for Paul)
  Cloudroom account sign-in.
- **CloudLoginBanner — KEPT.** It only renders when the core reports
  cloud-login issues for cloud threads (`issues.length > 0`); with no
  account it can never appear. It is a functional alert, not an upsell.
- **DesktopUpdateBanner / CloudPausedBanner — KEPT.** The update banner
  can only fire from the (neutralised, dead-loopback) update feed; the
  paused banner only with a cloud account.
- Never touched, per instructions: core connection flow, Appearance,
  Prompts, Projects, Keyboard, Plugins, Skills, Loops, thread
  list/composer, and the installed harness rows for Claude Code,
  Antigravity, Pi, OpenCode, Codex.

## Verification

Bun-transpiler syntax check of all 8 changed files — all pass. No full
typecheck or packaging on this VM (same limitation as Tweaks #1–#2).
Known upstream-test impact: settings sidebar/search tests iterate the nav
structure and may expect the hidden sections to be listed; upstream tests
are not part of Paul's build.

---

# Tweak #4: self-hosted voice transcription

Paul (2026-12-12): "also need voice inside this for sure." The built-in
transcription runs on the Core and is gated on a Cloudroom account (or a
Codex connection) — the server answers "Sign in to Cloudroom for
built-in voice transcription, or connect Codex…". Paul has neither, by
design, so voice input could never work in his setup.

## How the flow is wired (recon)

The composer's mic flow (`usePromptVoice` → `useVoiceInput`) sends each
recording through one chokepoint: `transcribeVoiceInput()` in
`gui/apps/app/src/lib/api.ts`, which posts to the connected server's
`system/voice-transcription` jobs API (with a Cloudroom-cloud fallback).
The mic button itself is **not** account-gated (support detection only
checks MediaDevices/MediaRecorder), so rerouting that one function
enables voice everywhere — new-thread composer, in-thread follow-ups,
embedded chats — with no server changes.

## What was built (the reroute variant)

| File | Change |
|---|---|
| `gui/apps/app/src/lib/voice-transcription-endpoint.ts` | **New.** The endpoint preference + transport. Config (`endpoint`, `model`) follows the `audio-input-device-preference.ts` pattern (jotai `atomWithStorage`, key `room.voiceInput.selfHostedTranscription`), prefilled with Paul's Speaches base URL `http://192.168.2.121:8000/v1` and model `Systran/faster-whisper-small`. `transcribeWithSelfHostedEndpoint()` POSTs the recording as multipart form data (`file`, `model`, `response_format=json`, plus the composer's prompt context as Whisper's `prompt` when present) to `<endpoint>/audio/transcriptions` and returns `{ text, source: "primary" }` — the same shape the Core path returns. Failures throw plain-language errors ("Could not reach your transcription server… Is deb-gpu awake?" / "…answered 500. Check the endpoint and model…") which the existing voice UI surfaces while keeping the recording for retry. |
| `gui/apps/app/src/lib/api.ts` | `transcribeVoiceInput()` first checks the self-hosted config: when an endpoint is set (the default), the recording goes straight there and the Core's gated path is never called. Clearing the endpoint restores upstream behaviour exactly (Core jobs API, cloud fallback, phone-relay branch all untouched). |
| `gui/apps/app/src/components/settings/VoiceInputSettingsSection.tsx` | New "Transcription service" section under Settings → General → Voice Input (below the microphone picker): Endpoint and Model text fields with a Save button, and a description stating recordings go to Paul's own server, no Cloudroom account is needed, and the server must be awake. |
| `gui/apps/app/src/components/settings/settings-search.ts` | Search entry for the new section. |

## Caveats (honest)

- **deb-gpu sleeps when idle** — transcription needs it awake, the same
  caveat as Qwen/Ollama (Paul already accepts this pattern). A recording
  made while it sleeps fails with the "Is deb-gpu awake?" error and is
  kept for retry by the app's existing recording-backup machinery.
- The model name must exist in Speaches (it fetches Whisper models from
  Hugging Face on first use in its default configuration, so the first
  transcription can be slow). If Paul's Speaches carries a different
  model, he changes one field in Settings.
- The request is a plain renderer `fetch` to a LAN HTTP URL, the same
  mechanism Tweak #1 uses for the OpenRouter catalogue. It could not be
  exercised end-to-end from this Linux VM (no Electron, no mic); if
  Speaches ever refuses the app's origin (CORS), the call fails loudly
  with the error above rather than silently — the fix then is on the
  Speaches/proxy side, not another app change.
- The endpoint/model are an app-local preference (per-Mac view of a LAN
  service, like the microphone choice) — deliberately not part of the
  Tweak #1 server-side discussion.

## Verification

Bun-transpiler syntax check of the three changed/added files plus the
settings-search edit — all pass. No full typecheck, packaging, or live
transcription test on this VM (same limitations as Tweaks #1–#3); the
first live test is Paul's rebuilt app against his running Speaches.

## Icon colourway v2 — pink tile (2026-12-12, Paul)

Paul asked for the icon to stand out more in the Dock and specified the
swap himself: the v1 presentation (Frappé base tile `#303446`, pale
sapphire/teal contours, mauve dot) is replaced by a **Catppuccin pink
tile `#F4B8E4`**, the Radar Contours mark in **graphite `#45475A`**
(Frappé Surface 2 — holds at 32px where a lighter gray washed out), and
the contact point in **blue `#1E66F5`** (Latte blue; the pale Frappé blue
`#89B4FA` was tried in the palette plan and rejected as too weak on
pink). Geometry, tile shape, corner radius and padding are unchanged —
colours only.

| File | Change |
|---|---|
| `gui/assets/war-room-icon.svg`, `gui/assets/war-room-logo.svg` | Masters recoloured (contours → `#45475A`; sweep arm, ring and dot → `#1E66F5`); header comments record both colourways. |
| `gui/apps/desktop/assets/icon.png` + `icon.icns` | Regenerated: pink rounded tile, graphite bold cut, blue dot. The `.icns` member set is identical to the v1 file (16/32/64/128/256/512/1024 ladder incl. @2x). |
| `gui/assets/room-logo.png`, `gui/apps/desktop/assets/loading-logo.png` | Full mark regenerated on a full-bleed pink tile (in-app presentation unchanged — the app rounds the corners itself). |
| `gui/apps/app/public/` default icon set | `favicon-16x16.png`, `favicon-32x32.png`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `icon-192-maskable.png`, `icon-512-maskable.png` regenerated in the new colourway. Colour-suffixed variants remain upstream, as in v1. |

Rasterisation: same PIL approach as v1, with the render mapping fitted
from the shipped v1 PNGs (bold cut drawn into 93.75% of canvas, maskable
into the 80% safe zone, tile corner radius 0.2272 × size; full mark map
fitted from its shipped landmarks, including its slightly offset,
larger centre dot). Mask comparison against the v1 renders: bold-cut
assets IoU 0.92–1.00, full mark 0.89 (thin-stroke anti-aliasing plus the
v1 dot's stroke-overlap artefacts) — geometry preserved. A preview sheet
(96/48/32/16px on light and dark backdrops) was rendered and inspected:
the mark reads clearly at 32px and the blue dot is visible; the pink
tile stands out against both backdrops.

---

# Tweak #5: curator list authoritative for Pi + friendly model names

Paul's live test of the tweaks build (2026-12-12 ~17:25 CST) surfaced two
picker problems: (1) he unticked `anthropic/claude-sonnet-4.5` in the
curator, but it still appeared in the Pi picker — Tweak #1's merge only
*appended* the selection to the Core's own list, so the Core-injected
default was un-removable; (2) picker rows and the composer chip showed the
full id string (`openrouter/nvidia/nemotron-3.5-Super-vl:free`) instead of
a readable name.

## Fix 1 — the selection is authoritative

In `hooks/useThreadCreationOptions.ts` (the `hostModels` memo, self-hosted
Pi context only): when the stored selection is **non-empty**, the Pi model
list is now built from exactly the selection, in tick order. Each ticked
model reuses its existing list entry when the Core/PC list already carries
it (preserving its real reasoning levels) and is otherwise synthesised the
same way Tweak #1 synthesised curated entries. The Core's own model is
offered — and marked default — only when it is itself ticked; if it isn't,
the first ticked model becomes the default for a fresh pick. When **no**
selection exists (fresh install, nothing ever stored), behaviour is
unchanged from Tweak #1 (the Core's list stands).

Existing threads are not stranded: a thread whose current model is no
longer offered still resolves through the pre-existing `selectedOnlyModels`
path in `resolveModelCatalogSelection` (the server reports the thread's
model there; it is unshifted into the resolved list and stays displayed and
steerable). It simply can't be picked fresh for a new thread. Note the
server-supplied `selectedOnlyModels` entries keep their server display
names — the friendly renaming below covers the offered list, not those.

## Fix 2 — friendly names in the Pi picker + composer chip

Picker rows and the composer chip both derive their label from
`AvailableModel.displayName` (via `toModelPickerOption` →
`formatModelLabel`), so the fix sets a friendly `displayName` on every
`openrouter/…` entry the memo returns:

- **Catalogue name when known.** A new persisted cache
  (`room.openRouter.catalogNames`, bare id → name, in
  `lib/openrouter-models.ts`) is filled by Settings → OpenRouter models
  whenever that page loads the public catalogue. The picker never fetches:
  it reads the cache, and before the Settings page has ever loaded it
  falls back per-model.
- **Fallback:** the id's last path segment (e.g.
  `nemotron-3.5-Super-vl:free`), via `openRouterModelDisplayName()`.

The full id stays visible as a **hover title**: `ModelPickerOption` gains
an optional `title`; the hook stamps `title = <full id>` onto
`openrouter/…` options in the self-hosted Pi context, `MenuRowButton`
uses it for the row's `title` attribute, and the composer trigger's title
appends it (`Pi: <friendly name> · openrouter/…`). Picker search already
matched on the option value, so searching by id keeps working. Other
harnesses are untouched: the renaming and titles apply only to
`openrouter/…` entries in the Pi-on-Core path.

## Files changed

| File | Change |
|---|---|
| `gui/apps/app/src/lib/openrouter-models.ts` | Catalog-names cache atom (`room.openRouter.catalogNames`) + `useOpenRouterCatalogNames()` / `useOpenRouterCatalogNamesValue()` + `openRouterModelDisplayName()` (catalogue name, else last id segment). |
| `gui/apps/app/src/components/settings/OpenRouterModelsSettingsSection.tsx` | On catalogue load, writes id → name pairs into the cache (only names that differ from the id; no write when nothing changed). |
| `gui/apps/app/src/hooks/useThreadCreationOptions.ts` | Authoritative selection in the `hostModels` memo; friendly `displayName` on `openrouter/…` entries; resolved picker options get `title = <full id>` in the self-hosted Pi context. |
| `gui/apps/app/src/components/pickers/model-picker-option.ts` | Optional `title?: string` on `ModelPickerOption`. |
| `gui/apps/app/src/components/pickers/ModelReasoningPicker.tsx` | `MenuRowButton` accepts `title` (defaults to label) and the model-row call site passes `option.title`; the composer trigger title appends the selected option's `title` when present. |

## Verification

Bun-transpiler syntax check of all five changed files — all pass. A full
typecheck was **not** possible on this VM (no `node_modules` for the repo,
no pnpm, ~7 GB disk — a frozen-lockfile install of the monorepo does not
fit), so types were checked by hand against every definition touched
(`AvailableModel` in `@cloudroom/domain`, `ModelPickerOption`,
`MenuRowButton` props, the jotai storage codec pattern from Tweak #1).
The Mac build remains the first real typecheck — the four Tweak #1–#4
type errors from the last round were all in files this tweak does not
touch, and the two shared files (the hook, the settings section) were
re-read in full after editing.

---

# Tweak #6: OpenCode tab for the self-hosted Core (2026-12-12)

Paul's live test (~17:37 CST): in a new-thread composer connected to his
self-hosted Core, the model popover's harness tabs showed only Claude
Code, Antigravity and Pi — OpenCode never appeared, even though the
Core's `/v1/capabilities` reports `opencode` with 12 models and
API-created OpenCode sessions (deb-gpu Qwen) work. Settings → Agents →
Harness lists OpenCode as "NOT INSTALLED", but that page describes the
Mac, and the Mac is not the problem.

## Root cause

The picker tab list is built from the **Mac server's** system execution
options. OpenCode's local registration (`acp-opencode` in
`gui/plugins/provider-acp/src/known-agents.ts`) is
`visibility: "installed"`, and the server only lists installed-visibility
providers whose CLI health check passes **on the Mac**. Paul's Mac has
no `opencode` CLI, so the provider was omitted from the list — for cloud
threads too. (Claude Code, Pi and Antigravity registrations are
always-visible, which is why their tabs existed.) Antigravity and
Hermes already had a cloud-catalogue route in
`useThreadCreationOptions` for exactly this shape of problem; OpenCode
was never routed through it (the composer's `cloudOpenCodeCatalog`
partitioning only takes effect once `acp-opencode` is already selected,
which was unreachable).

## Fix (GUI only, `gui/apps/app/src/hooks/useThreadCreationOptions.ts`)

Follows the existing Antigravity/Hermes self-hosted pattern, gated on
`cloudStatus.data.selfHosted === true` throughout, so managed Cloud and
local (Mac) threads are byte-for-byte upstream behaviour:

- `acp-opencode` joins `cloudCatalogProviderId`; the cloud-connection
  status is now fetched whenever the composer is in cloud mode (the
  new-thread composer already fetches the same query — React Query
  dedupes it), so the Core's harness list is known before any tab is
  picked.
- **Tab:** when the self-hosted Core lists an `opencode` harness with
  models, and OpenCode isn't hidden in Paul's settings, the hook fetches
  the real registered `ProviderInfo` with a by-name execution-options
  request (the server answers by-name requests for a registered provider
  regardless of install state) and appends it to the picker provider
  list. The Mac-side models in that response are ignored.
- **Models:** when OpenCode is the selected provider on a self-hosted
  Core, the model list is the Core's own catalogue
  (`cloudModelOptions(cloudProfile.models, "medium")` — currently 12
  models, incl. `deb-gpu-qwen/qwen4-35b-abliterated` and OpenCode's
  OpenRouter models), and loading/error/verified state comes from the
  cloud-connection query instead of the Mac's model load (which fails
  with not-installed). `setSelectedModel` also resolves reasoning levels
  against this list, so steering an OpenCode thread reconciles effort
  per model like other harnesses.
- The composer's existing cloud-OpenCode partitioning/issue banner then
  works as upstream designed: the selected model is in the Core
  catalogue, so no "isn't configured in Cloud" banner.

## Honest gaps

- If the Core ever reports OpenCode with `models: null` (discovery
  unavailable), no tab is offered — upstream's own protocol treats that
  state as not-ready for a fresh pick; Paul's Core reports a full list.
- The by-name ProviderInfo request also makes the Mac server attempt a
  local OpenCode model discovery; its (failing) result is discarded.
  It is react-query cached (60 s stale time), so this costs one doomed
  probe per picker mount at most.

## Verification

Bun-transpiler syntax check of the one changed file — passes. Every
touched expression was hand-checked against its definition
(`cloudHarness`/`cloudModelOptions` signatures and the existing
Antigravity call sites, `SystemExecutionOptionsQuery.providerId`,
`ProviderInfo`, the `modelLoadError` shape). A full typecheck was
**not** possible on this VM (no `node_modules`; same limitation as
Tweaks #1–#5) — the Mac build remains the first real typecheck, and
Paul's live click on the OpenCode tab is the acceptance test.

---

# Tweak #7: wake-on-pick for deb-gpu (2026-12-12)

Paul's ruling (18:17 CST): picking a deb-gpu model must just work.
deb-gpu (192.168.2.121) sleeps when idle, but War Room's local models
live on it — Qwen via llama.cpp (:8081, through OpenCode as
`deb-gpu-qwen/qwen4-35b-abliterated`) and Speaches Whisper (:8000,
tweak #4 voice). Until now Paul had to notice the box was asleep and
Muse woke it by hand (`gpuwake` on gmtek). Two parts: a wake service
on warroom, and GUI wiring.

## Part A — wake service on warroom (server-side, not in this repo)

- `/usr/local/bin/warroom-wake-service` — a Python-stdlib-only HTTP
  service (no new packages), run by systemd unit
  `warroom-wake.service` (enabled, `Restart=on-failure`), listening on
  **0.0.0.0:9860** (LAN 192.168.2.123 + tailnet 100.88.255.90).
- `POST /wake` sends the Wake-on-LAN magic packet for deb-gpu's MAC
  `9c:6b:00:0b:56:05` (taken from the proven `gpuwake` script on gmtek)
  to the LAN broadcast `192.168.2.255:9` plus a unicast copy, stamps
  the wake time, and starts/refreshes a background poll (every 3 s, up
  to 180 s) of `http://192.168.2.121:8081/health` (Qwen) and
  `http://192.168.2.121:8000/health` (Speaches).
- `GET /status` → `{gpu: "up"|"waking"|"down", qwen: bool, speaches:
  bool}`. "up" when either health endpoint answers; "waking" inside
  the 180 s window after a wake with neither answering yet; else
  "down". Status reads probe live (5 s cache) so they can't go stale.
- Both endpoints require `Authorization: Bearer <token>`; the token is
  a random 24-byte hex stored **root-only** at
  `/etc/warroom/wake-token` (0600) on warroom. Responses carry
  permissive CORS (`Access-Control-Allow-Origin: *`, OPTIONS → 204)
  because the app renderer fetches cross-origin.
- **Live-tested 2026-12-12** with deb-gpu awake: `/status` returned
  `{"gpu": "up", "qwen": true, "speaches": true}` on loopback, LAN and
  tailnet addresses; no-token → 401; OPTIONS preflight → 204 with CORS
  headers; `POST /wake` → 200 and the journal shows the packet-send
  line. The wake-from-sleep path itself was **not** live-tested (Paul
  was using the box; it was not put to sleep for this) — the packet
  bytes/broadcast are exactly what the proven `gpuwake` script sends.

## Part B — GUI

**Detection rule** (`isDebGpuModel` in the new lib): a pick counts as
a deb-gpu model when the provider is `acp-opencode` and the model
id's provider segment (before the first `/`) starts with `deb-gpu` —
Paul's OpenCode providers for the box are named `deb-gpu-*`
(`deb-gpu-qwen` today; a future `deb-gpu-ollama` would match too).
OpenRouter models and all other harnesses never match.

| File | Change |
|---|---|
| `gui/apps/app/src/lib/deb-gpu-wake.ts` | **New.** Wake config (jotai storage, key `room.debGpuWake`) following the tweak #4 pattern: service URL + token, defaults prefilled with the real service (`http://192.168.2.123:9860`) and the real token — the token is Paul's own LAN secret, acceptable in his private repo; it also lives root-only on warroom. Clearing the URL disables the whole tweak. Plus the client: `fetchDebGpuStatus`, `requestDebGpuWake`, `wakeDebGpuAndWaitFor` (wake + bounded poll, fails fast when the service itself is unreachable), and `isDebGpuModel`. |
| `gui/apps/app/src/hooks/useDebGpuWakeGate.ts` | **New.** The composer gate: on a deb-gpu pick it checks status once; if Qwen isn't answering it POSTs /wake and polls every 3 s (150 s window) through states `checking → waking → up`, or `error` (with `retry`). Picking is never blocked; only sending waits on the state. |
| `gui/apps/app/src/components/promptbox/NewThreadComposer.tsx` | Gate wired to the selected provider/model (cloud target). Cloud send-blocking reason gains "Checking deb-gpu…" / "Waking deb-gpu…" / "deb-gpu didn't wake up", and the banner slot shows a "Waking deb-gpu…" banner, or a "deb-gpu didn't wake up" banner with a **Retry** button. |
| `gui/apps/app/src/components/thread/embedded-chat/EmbeddedThreadChat.tsx` | Same gate for follow-ups, watching the thread's current/just-picked cloud model. `handleSubmit` holds the send while checking/waking (toast explains; the draft is untouched) and a status pill above the composer shows "Waking deb-gpu…" or the didn't-wake message with **Retry**. Note: opening an existing Qwen thread also arms the gate — the box wakes as the thread loads, which is the point (first message can send immediately). Queued-message "send now" actions are not gated. |
| `gui/apps/app/src/components/pickers/DebGpuWakeRow.tsx` | **New.** Manual "Wake deb-gpu" row at the foot of the model popover (rendered only on the OpenCode tab, hidden when no service is configured): shows live state ("Wake deb-gpu" / "Waking deb-gpu…" / "deb-gpu is awake" / "Couldn't wake deb-gpu — try again") and fires POST /wake without selecting anything. |
| `gui/apps/app/src/components/pickers/ModelReasoningPicker.tsx` | Renders `DebGpuWakeRow` after the model list when the active tab is `acp-opencode`. |
| `gui/apps/app/src/lib/voice-transcription-endpoint.ts` | Network-level transcription failures now throw a typed `TranscriptionUnreachableError` (same message as before); HTTP error answers keep the plain `Error`. |
| `gui/apps/app/src/lib/api.ts` | `transcribeVoiceInput`: on `TranscriptionUnreachableError` (and not aborted), shows a "Waking deb-gpu for voice…" loading toast, wakes via the service, waits for Speaches (bounded 90 s), and retries the transcription once. If the box doesn't come up, the original tweak #4 error stands. |
| `gui/apps/app/src/components/settings/VoiceInputSettingsSection.tsx` | New "deb-gpu wake service" section under Settings → General → Voice Input (below Transcription service): Service URL + Token fields with Save, defaults prefilled. The transcription section's description now mentions the automatic wake + retry. |
| `gui/apps/app/src/components/settings/settings-search.ts` | Search keywords for the wake service section. |

## Verification

Bun-transpiler syntax check of all ten changed/added GUI files —
all pass. Every touched prop/interface was hand-checked against its
definition (`ProviderRequirementBanner` props, `AppToastMethod`
arity and the `appToast.loading(..., {id, duration: Infinity})` +
`dismiss` pattern from `cloud/cloud-server.ts`, the jotai storage
codec pattern from tweak #4, `Icon` names "Zap"/"CircleCheck"). A full
typecheck was **not** possible on this VM (no `node_modules`; same
limitation as Tweaks #1–#6) — the Mac build remains the first real
typecheck, and the acceptance test is Paul picking Qwen with deb-gpu
asleep and watching it wake. The renderer fetches to the wake service
are plain LAN `fetch` like tweak #4's Speaches calls; if the app's
origin is ever refused it fails into the gate's error state with
Retry, never a silent hang.

---

# Tweak #8: "Continue in another harness" — cross-harness handoff (2026-12-12)

Paul's live report (18:18 CST): "once i start a thread with say the
qwen model the antigravity or openrouter picks dont work." In an
existing thread the composer picker shows the other harnesses' tabs,
but a thread is bound to its harness — its live agent session — so a
cross-harness pick could never take effect: upstream's in-place switch
(ADR 0211, `updateExecution`) is a dead pick on his Core. Tweak #8
makes that exact gesture do the honest thing instead: **ask, then
carry the conversation into a new thread in the picked harness.**

## How it works

- **Intercept** (`ThreadDetailPromptArea.tsx`, `handleSelectModel`):
  when the pick's `providerId` differs from the thread's, the in-place
  switch is no longer attempted and the pick is not applied (the
  composer chip keeps showing the thread's own harness — nothing
  pretends to have switched). The pick is stashed as a pending handoff,
  with its reasoning level reconciled against the target harness's
  cloud levels exactly as the old switch did. Picking within the
  thread's own harness again clears the pending handoff; same-harness
  model picks keep today's instant in-place behaviour, and the
  new-thread composer is untouched.
- **Confirmation**: a `ProviderRequirementBanner` (the composer's
  existing banner pattern) appears in the stack above the composer:
  *"Continue in <Harness>? A live thread can't switch harness. This
  opens a new thread in <Harness> with this conversation carried
  over. This thread stays as it is."* — actions **Continue in
  <Harness>** / **Cancel**. Sending from the composer is not blocked
  while the banner is up; the thread stays fully usable.
- **Confirm** (`confirmHandoff`): spawns the new thread with the
  existing `useCreateThread` mutation — picked provider + model +
  reconciled reasoning level, the current thread's project, and the
  same workspace (cloud → a fresh cloud sandbox via
  `project-default`, mirroring fork; local → `reuse` of the thread's
  environment), all four execution fields marked `explicit`. Its
  first message is the capsule (below) followed by whatever Paul had
  typed in the composer (the draft's text inputs, mentions expanded
  the way a normal send expands them). On success the view navigates
  to the new thread; the source thread is left exactly as it is. A
  failed spawn toasts via the mutation's own error message and the
  banner stays up for retry/cancel. The source draft is cleared once
  its text has been carried — **unless it carries attachments**, which
  can't ride a text capsule; such a draft is left intact rather than
  losing them silently.

## The capsule (`gui/apps/app/src/lib/handoff-capsule.ts`, new)

Plain, structured, addressed to the receiving agent:

- Header: *"You are continuing a conversation that started in
  <source harness> (model <x>). The user switched harnesses; pick up
  where it left off."* plus *"Working folder: <path>."* when known
  (the cloud workspace path; a local thread's path isn't in scope in
  the prompt area, so the line is omitted there).
- The conversation, from the timeline rows the GUI already has loaded
  for the open thread (a `useThreadTimeline` `select` — the same
  shared query the panel loads, no extra request, no core changes):
  user/assistant turns in order as `User:` / `Assistant:` blocks;
  tool noise trimmed to brief notes — `[ran: <first line of the
  command>]`, `[edited: <path>]`, system-injected user rows as
  `[system note: …]` (300-char cap); consecutive duplicate notes
  collapsed; any single message capped at 12k chars.
- **Budget ~60k chars**: if the conversation exceeds it, the capsule
  keeps the **first user message** plus the longest fitting tail of
  most-recent blocks, with `[… N earlier messages elided to fit the
  handoff …]` lines where blocks were dropped. If the thread has
  older, unloaded timeline rows, a note under the header says the
  carry-over covers only the most recently loaded part.
- It ends with *"The user's next message follows."*, then Paul's
  typed text when he entered any.

## Files changed

| File | Change |
|---|---|
| `gui/apps/app/src/lib/handoff-capsule.ts` | **New.** Capsule extraction from timeline rows (`selectHandoffCapsuleSource`, a `useThreadTimeline` select) + capsule builder with the 60k budget/elision rules. |
| `gui/apps/app/src/views/thread-detail/ThreadDetailPromptArea.tsx` | Cross-harness intercept in `handleSelectModel`; pending-handoff state (reset on thread change); the confirmation banner in the composer stack; `confirmHandoff` (spawn via `useCreateThread`, navigate via `getThreadRoutePath`). |

## Second surface — ThreadActionsMenu: deliberately skipped

The task allowed a "Continue in…" submenu in `ThreadActionsMenu` if
cheap. It isn't: the menu loads no provider/model catalogue (its
teleport items are fixed actions), and a handoff needs a *model* pick
per target harness — which is exactly what the composer picker
already provides. Bolting a catalogue + model submenu onto both the
context- and dropdown-menu surfaces (plus the compact drawer) is a
project of its own with real typecheck surface. The capsule builder
is a shared lib, so a later tweak can wire the menu to it cheaply.
Side/plugin chats (`EmbeddedThreadChat`) also keep upstream's
in-place switch for now — the tweak covers the main thread view,
which is where Paul works.

## Limitations (honest)

- The capsule carries only what the client has **loaded**: older
  timeline pages are not fetched for a handoff, and turns whose
  children were never expanded (summarised history) contribute no
  message text. The capsule discloses the first case in its header
  note; there is no per-thread prose summary in the data model to
  fall back on (the thread record carries only a title).
- Attachments in the typed draft don't carry (text only); the draft
  is then left in place, as described above.
- The new thread starts at the target harness's default service
  tier; the pick's reasoning level is carried, its tier isn't part
  of the picker selection type.

## Verification

Bun-transpiler syntax check of both changed files — passes. The
capsule builder was exercised with a Bun driver against synthetic
timelines: full render under budget (header, working-folder line,
note dedupe on the extraction path, typed text appended after the
closing line), over-budget elision (first user message + recent tail
kept, elision stated, older-rows note present, ~57k chars for a
~164k-char conversation), and row extraction (turn children recursed,
command/file-change notes, tool rows dropped, unexpanded turns
skipped, system rows as notes). Every touched prop/interface was
hand-checked against its definition (`AppCreateThreadRequest` /
`createThreadRequestSchema`, `CreateThreadEnvironmentArgs`,
`executionInputSources` provenance values, `TimelineRow` union
shapes, `ProviderRequirementBanner` props, `Button` variants,
`useThreadTimeline`'s select typing, the `useCreateThread` result's
`id`/`projectId` as used by `RootComposeView`). A full typecheck was
**not** possible on this VM (no `node_modules`; same limitation as
Tweaks #1–#7) — the Mac build remains the first real typecheck, and
the acceptance test is Paul picking Antigravity or an OpenRouter
model inside a Qwen thread and landing in a new thread that knows
the conversation.

# Tweak #9: full model lists in the picker — no hidden "More models" tier (2026-12-12)

Paul's live report (~18:29 CST, with screenshots): the Core reports 18
models for claude-code, but the picker showed only 7 (Opus 5.5, Fable
5.2, Fable 5.1, Opus 5, Opus 4.8, Opus 4.7, Sonnet 5). The other 11 —
including `claude-sonnet-5-5` and both Haikus he asked for — sat in the
`moreModelOptions` tier behind a "More models" expander he never found
(they were reachable only by search). Paul's ruling: **one list,
everything the server reports, no hidden tier.**

## Where the merge lives, and why

The merge is at the **presentation layer, in the picker component** —
`buildModelNavRows` in
`gui/apps/app/src/components/pickers/ModelReasoningPicker.tsx`. That
one function builds the visible rows for every surface that renders
this picker: the new-thread composer (`NewThreadComposer` →
`ExecutionControls`), both in-thread composers (`ThreadDetailPromptArea`,
`EmbeddedThreadChat`), the plugin provider picker, and the Settings →
Scoped instruction rules picker. Merging in `useThreadCreationOptions`
instead would have missed the plugin picker's own controller and the
OpenCode cloud partition paths (`partitionCloudOpenCodeModelOptions` in
the composers), each of which feeds the same two props into this
component. Catalogue resolution is untouched: the hook still returns
`modelOptions` / `moreModelOptions` exactly as before, and nothing
changes about what the server is asked for.

## The change (one component file + its tests)

- `buildModelNavRows` no longer takes `showMoreModels` and never emits
  a `more-toggle` row: the extra models are always appended after the
  primary block, in the order the server reported them. The primary
  block keeps upstream's existing within-list ordering (the caller's
  own row, most-picked promotions, local models, then the rest) — the
  order Paul already saw for the visible 7 — and the formerly hidden
  models follow in server order.
- The `showMoreModels` state, its resets, the Enter-key toggle branch,
  the render branch, and the now-dead `MoreModelsToggleRow` component
  ("More models" / "Fewer models") are all removed. No dead control
  remains.
- Search is unchanged: it already merged and ranked both tiers, and
  still does (when searching, the picker passes the merged set as
  `modelOptions` and an empty `moreModelOptions`, so the builder's
  output is identical to before).
- Everything else is preserved by construction: the selected-model
  checkmark (same `MenuRowButton` `selected` prop), the "selected
  only" mechanism (a thread's current model still arrives via
  `selectedOnlyModels` → `moreModelOptions` and now simply shows in
  the one list), per-model reasoning levels (resolved outside the
  picker, untouched), Tweak #5's friendly names + full-id tooltips
  (the `title` prop rides on the option objects through the merge),
  and Tweak #6's OpenCode-from-Core list (the partition's primary/more
  split now renders as one list, cloud models first).
- Provider-tab previews go through the same builder, so a previewed
  harness's list is merged too.

## Tests

`ModelReasoningPicker.test.tsx` updated to the new behaviour: the
"expands extra models in place" click-through now asserts the extra
model is listed immediately with no "More models"/"Fewer models"
button; the `buildModelNavRows` unit tests drop the removed
`showMoreModels` input and assert the single merged list (including
local-model promotion from the extra tier).

## Anywhere the tier split remains?

No picker surface keeps it. The two-tier *data* split
(`models` / `selectedOnlyModels` in the catalogue, and the
`modelOptions` / `moreModelOptions` props) remains exactly as upstream
— it carries meaning beyond presentation (selected-model recovery,
OpenCode cloud/local partitioning) — but no UI hides the second tier
any more.

## Verification

Bun-transpiler syntax check passes on both changed files, and every
touched prop/interface was hand-checked (`ModelNavRow` consumers —
render loop, keyboard nav, local-divider logic — all use
`row.option` only now; `buildModelNavRows` has no other callers in
the tree; imports orphaned by the deleted toggle row were checked —
`useMenuItemHover` is still used by `MenuRowButton`). A full
typecheck was **not** possible on this VM (no `node_modules`; same
limitation as Tweaks #1–#8) — the Mac build remains the first real
typecheck, and the acceptance test is Paul opening the Claude Code
picker and scrolling one list that contains Sonnet 5.5 and the
Haikus.

---

# Receipts (feature build, 2026-12-12)

Paul's design (locked 16:25 CST, `ORACLE-RECEIPTS-SPEC.md`): a
plain-language receipt per thread — harness + ACTUAL model per turn
(fallbacks shown), duration/turns, folders touched INCLUDING which
NAS grants were used, every file changed with a diff summary, shell
commands run, provider-reported cost where available (never invented
— "not reported" is a valid entry). Trigger: **automatic whenever a
thread changes any file**; on-demand otherwise. Saved as markdown in
the project; covered by nightly backups. Oracle (next build)
generates one per convening via the same service.

## Part A — receipts service on warroom (server-side, not in this repo)

- `/usr/local/bin/warroom-receipts-service` — Python-stdlib-only,
  systemd unit `warroom-receipts.service` (enabled,
  `Restart=on-failure`, runs as root), listening on **0.0.0.0:9861**.
  Canonical source copy:
  `~/workspace/goals/war-room-personal-ai-command-centre/hidden_files/warroom-receipts-service.py`.
- It polls the Core every 20 s (`GET /v1/sessions` on loopback :9840,
  token read from `/etc/cloudroom/core.env` at startup) and, for any
  session whose history has settled (sequence stable across a poll,
  or the session is idle/closed/archived), pulls the session's full
  event stream (`GET /v1/sessions/<id>/events`) and regenerates its
  receipt. Generation is a pure function of the event stream, so
  regeneration is idempotent.
- **What the Core actually exposes** (verified against the live
  journal + API): prompt/start command receipts (turn boundaries,
  requested model), `item_started`/`item_completed` (ACP tool calls
  for OpenCode/Antigravity — `tool.kind` execute/edit/read with
  `rawInput.command` and `content[].type == "diff"` entries; native
  `tool_use` items for Claude Code — tool_name + full input on
  started, result/is_error on completed), `native_identity` (the
  ACTUAL model a session ran on, incl. provider — this is where a
  fallback or alias resolution shows: pick "sonnet" → ran
  "claude-sonnet-5-5", printed as `claude-sonnet-5-5 (picked as
  sonnet)`), and `usage` snapshots (CUMULATIVE cost/tokens —
  `estimated_cost_usd` for Claude, `cost` for Pi; per-turn cost is
  the delta between snapshots). Antigravity/OpenCode usage records
  carry context only → their receipts honestly say cost "not
  reported by the provider".
- **Pi gap**: Pi records no tool items in the journal. For Pi
  sessions the service parses Pi's own session JSONL (path taken
  from the usage records' `sessionFile`) for bash/edit/write/read
  tool calls and the `model_change` timeline. Defensive parsing —
  no tool-using Pi session existed on the box yet to verify against
  (see Verification).
- **Shell-written files gap** (stated on every receipt): a change
  made inside a shell command (`echo > f`, `sed -i`) is not a
  tool-reported file change; the command itself is listed instead.
- **NAS grants**: paths under `/code/grants/…` are matched against
  `/etc/warroom/grants.tsv` + `shares.tsv` and named plainly, e.g.
  "QNAP Work share — read-only grant".
- **Where receipts land**: `<workspace>/.warroom/receipts/<slug>.md`
  (slug = thread title or first prompt + short session id) AND a
  mirror at `/home/cloudroom-agent/receipts/<session_id>.md` (+
  `.json` sidecar). The workspaces under /code are NOT in the restic
  Tier-2 set; /home/cloudroom-agent IS — the mirror is the
  backup-covered copy.
- **HTTP** (bearer token, root-only at `/etc/warroom/receipts-token`,
  permissive CORS like the wake service): `GET /health` (no auth),
  `GET /receipts/<session_id>` → receipt JSON or 404 `no_receipt`,
  `POST /receipts/<session_id>/generate` → force regeneration
  (the on-demand path for chat-only threads).

## Part B — GUI

| File | Change |
|---|---|
| `gui/apps/app/src/lib/receipts.ts` | **New.** Receipts config (jotai storage, key `room.receiptsService`) in the tweak #4/#7 pattern: service URL + token, defaults prefilled with the real service (`http://192.168.2.123:9861`) and the real token (Paul's own LAN secret; also root-only on warroom). Clearing the URL disables the service calls. Client: `fetchThreadReceipt` (ok / none / error are distinct results) + `generateThreadReceipt`. |
| `gui/apps/app/src/components/thread/ThreadReceiptButton.tsx` | **New.** "Receipt" button in the thread header beside Share. Opens a dialog that resolves the thread's Core session id (`useCloudroomThread`), fetches the receipt, and renders it with `MarkdownPreview`. States in plain language: looking up session / loading / no server session (local thread) / **no receipt yet** ("This thread hasn't changed any files…") with a **Generate anyway** button / service error / the receipt with **Copy**, **Download .md**, and **Regenerate** actions plus the saved-on-server path. |
| `gui/apps/app/src/views/thread-detail/ThreadDetailView.tsx` | Renders `ThreadReceiptButton` next to `ThreadShareButton` in the header's share slot. |
| `gui/apps/app/src/components/settings/ReceiptsSettingsSection.tsx` | **New.** Settings → General → "Receipts" section: Service URL + Token fields with Save, defaults prefilled; description explains where receipts are saved. |
| `gui/apps/app/src/views/SettingsView.tsx` | Mounts `ReceiptsSettingsSection` after the Voice Input section. |
| `gui/apps/app/src/components/settings/settings-search.ts` | Search entries for the Receipts section. |

## Verification

**Server half — live-tested end to end 2026-12-12.** A core-API
Claude session (`cr_receipt-test-1`) was told to Write
`~/receipts-test/hello.txt` (3 lines), Edit "line two" → "line TWO
edited", and Bash `ls`/`cat` the folder. The service produced the
receipt automatically within one poll (~1 min): harness Claude
Code; model `claude-sonnet-5-5 (picked as sonnet)`; the file listed
as written +3 −0 and edited +1 −1 — matching the on-disk result
exactly; the bash command listed; folders = workspace +
`~/receipts-test`; provider-reported session cost $0.07 / 86,946
tokens, attributed to turn 1 after a fix (cumulative snapshots:
first snapshot is the delta from zero). HTTP surface verified:
no-token → 401; GET on a chat-only Pi thread → 404 `no_receipt`;
POST generate on it → receipt with Pi's provider-reported cost
($0.0157) and actual model `anthropic/claude-sonnet-4.5`; POST
generate on the big OpenCode/Qwen session → commands extracted,
cost honestly "not reported". Test session archived; scratch dir
and its test receipts removed (the service did not regenerate them).

**GUI half — syntax only.** Bun-transpiler check passes on all six
changed/added files; every touched prop/interface was hand-checked
(`useCloudroomThread` result shape + `sessionId`, `MarkdownPreview`'s
`content` prop, the shared-ui Dialog composition against
`UncensoredGateDialog`, `copyToClipboardWithToast` options,
`SettingsSection`/`SettingsWithControl` props, the settings-search
`entries` helper). A full typecheck was **not** possible on this VM
(no `node_modules`; same limitation as Tweaks #1–#9) — the Mac build
remains the first real typecheck, and the acceptance test is Paul
opening a thread that changed files and reading its receipt.
**Untested paths**: the Pi JSONL tool parser (no tool-using Pi
session exists yet) and the ACP `edit` diff extraction (no ACP edit
tool call exists in the journal yet — OpenCode/Antigravity sessions
so far only ran/read/searched); both parsers are defensive and the
Claude native path is fully proven.

# Oracle (feature build, 2026-12-12)

Paul's design (locked 16:25–16:32 CST, `ORACLE-RECEIPTS-SPEC.md`):
"Ask the Oracle" on a thread, file, or project. The convening sheet
decides EVERYTHING at convening time: (1) panellists = a CHECKBOX
list of models — pool = his harnesses' models + his curated
OpenRouter list + local Qwen; he ticks as many as he wants ("it will
give me control on how many and who runs each time"); (2) mode:
blind only | blind + deliberation, DEFAULT blind; (3) judge picked
on the same sheet — one of the models, or None (neutral summary,
Paul rules). Round-one ballots are BLIND. Disagreements are
DISPLAYED, never averaged away. Ballots + citations saved to a
`.warroom` sidecar in the project. Cost not gated but reported —
every convening generates a Receipt.

## How it works

- **Entry**: an "Oracle" button (Eye icon) in the thread header
  beside Receipt, on cloud threads only (v1 convenes from a cloud
  thread — the panellists are cloud sessions in the same project).
  The new-thread composer entry point was NOT built: a convening
  needs a source thread for its context and its run record, and the
  composer has neither — thread view only, by the task's own escape
  hatch.
- **The convening sheet** (a dialog, `sm:max-w-3xl`): question field
  prefilled from the thread's last user message; a "include this
  thread's conversation as context" checkbox (default ON) that
  carries the thread the way tweak #8's capsule does (same loaded
  timeline blocks, rendered as plain context, ~40k-char budget);
  panellist checkbox groups built live from the cloud core's own
  harness profiles — Claude Code, OpenCode (local Qwen rides here
  under its `deb-gpu` model id, labelled "· local (deb-gpu)"),
  Antigravity — plus a "Pi · OpenRouter" group from the tweak #1/#5
  curated list (friendly names via tweak #5) with the Core's Pi
  default added if it isn't already listed. **Codex is deliberately
  absent** — dormant, no ChatGPT sign-in (Paul's ruling 2026-12-12).
  Mode is a radio (blind default). The judge radio lists the ticked
  panellists + "None — I rule" (default None; unticking the judge
  pick falls back to None). Convene needs ≥2 panellists and a
  non-empty question.
- **Execution**: one core session per panellist via the same
  `useCreateThread` plumbing as tweak #8 (same project, cloud
  target, full permissions, first message = the ballot prompt),
  created sequentially; a pick whose creation fails is dropped and
  named in the results. Sessions are titled `Oracle: <question…>`
  so they sit in the thread list, and are NOT auto-archived. Blind
  means blind: the sessions are independent and no prompt ever
  contains another panellist's answer.
- **Deliberation** (only when picked): when every round-one ballot
  is in, each panellist that answered gets a follow-up in its own
  thread with the OTHER ballots anonymised as Ballot A/B/C…, order
  rotated per recipient so position doesn't leak identity; it may
  revise or hold and must say what changed. Originals stay on
  record; the results show the revision under its own heading.
- **Judge** (when picked): a fresh session in the judge's
  harness/model (titled `Oracle judge: <question…>`) prompted with
  the question + every final ballot labelled by model, instructed
  to rule and call out every material disagreement explicitly — no
  averaging. Judge = None → the results view itself is the summary:
  "No judge was picked — these ballots are the summary. You rule."
- **Results view** (the same dialog, after convening — and what the
  Oracle button reopens afterwards): judge verdict card at top when
  there is one; one card per panellist with model + harness
  labelled (blindness ends for Paul), ballot in full, revision
  below it when deliberation ran, status lines, an "Open thread"
  button per session, and each session's receipt cost once the
  sidecar lands. Orchestration (deliberation sends, judge creation,
  sidecar save) is driven by watchers on the panellist timelines
  from inside the results view: closing the dialog pauses
  progression, reopening resumes it — every step is guarded by
  flags persisted in the run record, so nothing double-fires.
- **Run record**: structure only (picks, thread ids, mode, judge,
  flags, sidecar info) in a jotai storage atom, key
  `room.oracleRuns`, keyed by source thread id — ballot text is
  re-derived from the panellist timelines whenever the view opens,
  so a convening survives an app restart. One run per source thread
  (the latest convening); "New convening" starts another.
- **Sidecar**: when the convening settles, the GUI builds the
  markdown (question, convened time, mode, judge, context flag,
  verdict, every ballot + revision with thread/session ids, dropped
  picks) and POSTs it to the receipts service's new
  `POST /oracle-sidecar` endpoint (below). Filename:
  `.warroom/oracle/<YYYYMMDD-HHMM>-<question-slug>.md` in the
  project workspace. A failed save shows the error with a Retry
  button; the ballots are never at risk (they live in their
  threads).

## Part A — receipts service extension (server-side, not in this repo)

`warroom-receipts-service.py` (canonical copy in
`hidden_files/`, live at `/usr/local/bin/warroom-receipts-service`)
gained one endpoint, same bearer auth:

- `POST /oracle-sidecar` — body `{session_id, filename, content,
  receipt_session_ids?}`. The filename must be a bare `.md`
  basename (regex-validated; path separators refused). The anchor
  session is resolved against `GET /v1/sessions` (404
  `unknown_session` if absent); the sidecar is written to
  `<workspace>/.warroom/oracle/<filename>` and mirrored to
  `/home/cloudroom-agent/oracle/<filename>` (the backup-covered
  tree, like the receipts mirror). Then a receipt is
  FORCE-generated for every session in `receipt_session_ids` —
  Oracle sessions are chat-only, so without this push the poller
  would never receipt them; the response carries each receipt's
  path + provider-reported total cost, which the results view
  displays. Deployed + restarted 2026-12-12; `/health` verified
  after restart.

## Files changed

| File | Change |
|---|---|
| `gui/apps/app/src/lib/oracle.ts` | **New.** Run record types + defensive storage parsing (`room.oracleRuns`); `selectOracleTurns` timeline selector (ballot = turn 1, revision = turn 2; system-initiated rows skipped); context-block renderer over tweak #8's capsule blocks; ballot / deliberation / judge prompt builders; sidecar filename + markdown builders; `postOracleSidecar` client (reuses the receipts service config from `lib/receipts.ts`). |
| `gui/apps/app/src/components/thread/ThreadOracleButton.tsx` | **New.** The header button + dialog: convening sheet (question prefill, context checkbox, panellist checkbox pool, mode radio, judge radio) and the results view (per-thread watchers, deliberation/judge/sidecar orchestration, ballot cards, verdict card, sidecar + receipt status). |
| `gui/apps/app/src/views/thread-detail/ThreadDetailView.tsx` | Renders `ThreadOracleButton` in the header's share slot before `ThreadReceiptButton`, cloud threads only. |
| (server) `warroom-receipts-service.py` | `POST /oracle-sidecar` endpoint + docstring; deployed to warroom `/usr/local/bin/warroom-receipts-service`, unit restarted. |

## Limitations (honest)

- Convenings run from cloud threads only; the composer entry point
  and file/project right-click entries from the spec's first line
  are not in v1 (the thread is the anchor for context, workspace
  and the run record).
- Orchestration lives in the results view: if Paul closes the
  dialog mid-deliberation-send, the panellists not yet sent keep
  their round-one ballot as final (the step is marked started in
  the run record so a reopen doesn't double-send to the rest).
- One stored run per source thread — a second convening from the
  same thread replaces the first in the button's memory (the first
  convening's threads and sidecar remain in the project).
- Ballot "done" detection: a turn with text whose status is
  completed, or text + idle thread for harnesses whose timelines
  don't wrap turns; a session that ends with no text counts as
  failed and is shown as such, never silently dropped.

## Verification

**Server half + execution path — live-tested at the core level
2026-12-12.** Two independent core sessions were created on
warroom and prompted with the Oracle ballot prompt + a trivial
question ("What is the capital of Australia?…"), blind: Claude
Code / `haiku` (session `cr_oracle-test-5cde061b65`, ballot in
after 77 events) and Pi / OpenRouter DeepSeek
(`cr_oracle-probe-bcff2f62`, ballot in, session idle). Two
separate sessions, two independent answers — the blindness is
structural, not a promise in a prompt. Then
`POST /oracle-sidecar` (anchor = the Claude session, both session
ids as `receipt_session_ids`) returned HTTP 200: sidecar written
to `/code/example/.warroom/oracle/20990101-0000-oracle-live-test.md`
(214 bytes, verified on disk) + mirror at
`/home/cloudroom-agent/oracle/…`; receipts force-generated for
both sessions with real provider costs (Claude $0.0026, Pi
$0.0011) and `GET /receipts/<id>` → 200 for both. All three test
sessions archived and every test artifact removed afterwards
(sidecar + mirror + receipts, workspace + mirror; the receipts
service was restarted so its in-memory state wouldn't regenerate
the deleted test receipts — verified gone after two poll cycles,
`/health` OK).

**One core-API quirk found by the test** (does NOT affect the
GUI): a raw `POST /v1/sessions` for Pi with the combined model
string `"openrouter/deepseek/deepseek-chat"` fails harness init
("This Pi doesn't know the selected model") even though Pi itself
resolves the model fine — the raw API wants provider and model as
separate fields (`{harness: "pi", provider: "openrouter", model:
"deepseek/deepseek-chat"}`, which the probe above used). The GUI
never makes that raw call: its thread plumbing takes the combined
`openrouter/<bare>` id, which is the GUI's own native Pi format
(`useThreadCreationOptions` builds Pi ids exactly that way,
`${provider}/${model}`), so Oracle Pi picks travel the same road
as every Pi thread Paul starts from the picker.

**GUI half — syntax only.** Bun-transpiler check passes on all
three changed/added GUI files; interfaces hand-checked against
the sources (`useCreateThread`/`useSendThreadMessage` variable
shapes against the server-contract schemas — `title` is a real
create field, `mode` is required on send; `useThreadTimeline`'s
`select`; timeline row shapes — `initiator` exists only on user
rows and the walker narrows on `role` first; `cloudHarness` /
`cloudHarnessOption` id mapping incl. the `acp-opencode` /
`acp-antigravity` GUI ids; the curated-list + friendly-name
helpers from tweaks #1/#5; the `Eye` icon is a registered
extended icon name — `Sparkles` is not, it would have fallen back
to Zap). A full typecheck was **not** possible on this VM (no
`node_modules`; same limitation as Tweaks #1–#9 and Receipts) —
the Mac build remains the first real typecheck, and the
acceptance test is Paul's first real convening from a thread
after the rebuild: tick two or more panellists, convene, watch
the ballots land.


---

# Tweak #10: bundled on-device Whisper engine (2026-12-12)

Paul's ruling (19:12 CST): dictation must be instant and local — the
tweak #4 Speaches path needs deb-gpu awake, and a wake wait on every
dictation is a workaround, not a design. Voice now runs **on the Mac**
with a Whisper engine bundled into the app; Speaches stays as an
optional endpoint engine; the upstream Core path stays as the explicit
last resort. Design note:
`hidden_files/WHISPER-BUNDLE-DESIGN.md` (the builder worked from it;
deviations are called out below).

## Engine selection — one config, three engines

`lib/voice-transcription-endpoint.ts` gains
`engine: "local" | "endpoint" | "core"` on the existing config (same
storage key, `room.voiceInput.selfHostedTranscription`):

- **Fresh installs default to `"local"`** (the DEFAULT config).
- **Migration:** a stored config written before this tweak has no
  `engine` field; `parseVoiceTranscriptionEndpointConfig` maps that to
  `"endpoint"`, so Paul's existing installs keep the exact behaviour
  they had (Speaches + tweak #7 wake) until he picks otherwise. An
  invalid engine value takes the same legacy path.
- `getVoiceEngine()` reads the choice outside React (lib/api);
  `getSelfHostedTranscriptionConfig()` keeps its semantics and now
  carries the engine through.

`transcribeVoiceInput()` (`lib/api.ts`) branches in order:

1. **`local`** — when the desktop bridge exists, the recording is
   converted and transcribed on-device (below) and the result
   returned. Failures **surface** as plain-language errors; there is
   deliberately **no silent fall-through** to the endpoint or the
   cloud. On the web build / an older shell (no bridge), the local
   selection degrades to the paths below, exactly as today.
2. **`endpoint`** — the tweak #4 + #7 block, byte-for-byte the old
   behaviour (Speaches POST, wake-and-retry on network failure).
3. **`core`** — skips the endpoint block entirely and runs the
   upstream Core/cloud path, which is what blanking the endpoint used
   to mean; it is now an explicit choice instead of a side effect.

**Tweak #7 gate:** `wakeDebGpuForVoice()` still has exactly one
caller — the `TranscriptionUnreachableError` catch inside the
endpoint branch — so picking the local engine can never send a wake
packet for voice. The Qwen wake-on-pick gate is a separate path and
is untouched. Aborts: the local branch races the bridge call against
the AbortSignal (an orphaned whisper-cli run is bounded by the
main-process timeout; no IPC cancel channel in v1).

## The format gap — renderer-side WAV conversion

MediaRecorder gives WebM/Opus (Electron) or MP4/AAC; whisper-cli
decodes neither. New `lib/voice-wav.ts`:
`recordingFileToWav16k(file)` decodes with
`AudioContext.decodeAudioData` (Chromium decodes both), resamples /
mixes to 16 kHz mono through an `OfflineAudioContext`, and encodes
PCM16 WAV via `encodeWavPcm16Mono` (44-byte RIFF header). Only the
WAV crosses IPC. The original file still goes to the IndexedDB
recording backup untouched (the Retry/Download/Discard contract is
unchanged), and the endpoint engine still receives the original
file. Decode failure throws the plain-language "could not read that
recording" error; the recording stays saved.

## Desktop bridge + main process

| File | Change |
|---|---|
| `gui/packages/desktop-contract/src/info.ts` | Optional `RoomDesktopApi.transcribeLocalWhisper?(request: { audio: ArrayBuffer; prompt?: string }): Promise<{ text: string }>` + the request/result types. Optional so older shells degrade to the fall-through above. |
| `gui/apps/desktop/src/desktop-whisper-ipc.ts` | **New.** The channel constant `room-desktop:transcribe-local-whisper` (mirrors `desktop-update-ipc.ts`). |
| `gui/apps/desktop/src/desktop-local-whisper.ts` | **New.** `transcribeWithBundledWhisper(payload)`: validates the payload, resolves `whisper-cli` + model in the bundled assets dir (packaged: `process.resourcesPath/app.asar.unpacked/node_modules/room-runtime/server/dist/assets/whisper/`; dev: `.bundled-runtimes/whisper/` — the same packaged/dev pattern as the bundled Pi CLI), writes the WAV to `tmpdir()/warroom-voice-<uuid>.wav` (0600), runs the CLI with `execFile` (never a shell): `whisper-cli -m <model> -f <wav> -l en -nt -of <base> -oj [--prompt <prompt>]`, and joins the JSON output's `transcription` segment texts. Timeout derived from the WAV duration: `clamp(4 × duration + 45 s, 60 s, 300 s)`. Temp files deleted in `finally`. Failures reject with a machine-readable reason prefix — `engine-missing` (no CLI/model staged), `whisper-failed`, `whisper-timeout` — which the renderer maps to the design's plain-language messages. |
| `gui/apps/desktop/src/main.ts` | `ipcMain.handle` for the channel inside `registerDesktopUpdateIpc`, gated on `isPrivilegedAppSender`. |
| `gui/apps/desktop/src/preload.ts` | `transcribeLocalWhisper` on the exposed API via `ipcRenderer.invoke`, response zod-parsed (`{ text: string }`). |
| `gui/apps/app/src/lib/room-desktop.ts` | `getLocalWhisperBridge()` next to `getRoomDesktopInfo()`: null when the shell doesn't offer the method; otherwise adapts `{ wav, prompt }` to the contract's `{ audio, prompt }`. |

Invocation defaults (locked by the design): language pinned `-l en`
(auto-detect hallucinates on short clips), the composer's prompt
context passed as `--prompt`, `-nt` (no timestamps), threads left at
the CLI default. Model filename: the bundled
`ggml-large-v3-turbo-q5_0.bin` is preferred; any other `ggml-*.bin`
staged beside the CLI is accepted, so a later model picker only has
to drop a file in (the picker itself is not built).

## Packaging — compile whisper-cli, pin everything

whisper.cpp ships **no prebuilt macOS CLI** (verified in the design
research), so — like the Rust core — it is compiled at packaging
time:

- `gui/apps/desktop/scripts/prepare-runtimes.mjs`: new
  `prepareWhisper()`, called from `prepareRuntimes()` on the
  darwin/arm64 path only. Downloads the pinned source tarball
  (`ggml-org/whisper.cpp` v1.9.6, sha256
  `7ab15dc88022d2425ad94dcffd8abbf1b6d7018089b4e48d6b40780738e0b445`
  — computed from the GitHub archive at build-prep time) and the
  model (`ggml-large-v3-turbo-q5_0.bin`, 574,041,195 bytes, sha256 =
  its HF LFS oid `394221709c…ffa7e2`) through the existing
  checksum-verified `download()` helper (the model gets a 30-minute
  timeout instead of the default 180 s), builds only the
  `whisper-cli` target
  (`cmake -DCMAKE_BUILD_TYPE=Release -DWHISPER_SDL2=OFF
  -DBUILD_SHARED_LIBS=OFF -DGGML_METAL=ON`), stages
  `.bundled-runtimes/whisper/{whisper-cli, ggml-large-v3-turbo-q5_0.bin, LICENSE}`,
  asserts `otool -L` shows no bundled libraries, and smoke-tests the
  staged binary on the repo's `samples/jfk.wav` (asserts the output
  contains "my fellow Americans"). Cache check up front (binary +
  LICENSE + model with matching checksum → skip), mirroring
  `preparePi()`. Core ML is deliberately OFF (Metal is
  many-times-realtime for dictation; the encoder `.mlmodelc` is a
  later speed option).
- **New build prerequisite: `cmake`** (Xcode CLT does not ship it).
  `prepareWhisper()` fails with the fix line, and `build-on-mac.sh`
  step 2 now checks for it up front:
  `brew install cmake` — one-time.
- `gui/apps/desktop/electron-builder.config.json`: one mac
  `extraResources` entry mapping `.bundled-runtimes/whisper` →
  `.../assets/whisper` (one-for-one with the `cloudroom-core`
  entry), plus a top-level `LICENSE.whisper.txt` entry for the
  staged whisper.cpp LICENSE (MIT; the model weights are MIT via
  OpenAI's release). Linux/Windows get no entry — War Room ships
  mac-arm64 only, so the local engine is mac-only like the rest of
  the build.

## Settings UI

`VoiceInputSettingsSection.tsx`: the tweak #4 "Transcription
service" section now opens with an **Engine** dropdown (the
Microphone picker's `DropdownMenu` pattern): **This Mac (built-in)**
/ **Custom endpoint** / **Built-in (account)**, with the per-engine
description under the row (the local one reads: "Recordings are
transcribed on this Mac by the bundled Whisper engine. Nothing
leaves the machine and it works offline — deb-gpu can stay
asleep."). Endpoint + Model fields render only for Custom endpoint;
the one Save button persists engine + endpoint + model together.
The tweak #7 wake-service section gains the sentence: for voice,
the wake applies only when the transcription engine is Custom
endpoint. `settings-search.ts` keywords for the section gain
"engine on-device offline local built-in mac".

## Files changed

| File | Change |
|---|---|
| `gui/packages/desktop-contract/src/info.ts` | Optional `transcribeLocalWhisper` + request/result types. |
| `gui/apps/desktop/src/desktop-whisper-ipc.ts` | **New.** Channel constant. |
| `gui/apps/desktop/src/desktop-local-whisper.ts` | **New.** Main-process whisper-cli runner (above). |
| `gui/apps/desktop/src/main.ts` | IPC handler registration. |
| `gui/apps/desktop/src/preload.ts` | Bridge exposure + response schema. |
| `gui/apps/app/src/lib/room-desktop.ts` | `getLocalWhisperBridge()` + `LocalWhisperBridge` type. |
| `gui/apps/app/src/lib/voice-wav.ts` | **New.** WebAudio → 16 kHz mono WAV conversion + PCM16 encoder. |
| `gui/apps/app/src/lib/voice-transcription-endpoint.ts` | `engine` field, legacy migration to `"endpoint"`, fresh default `"local"`, `getVoiceEngine()`. |
| `gui/apps/app/src/lib/api.ts` | Local branch first in `transcribeVoiceInput()`; endpoint block gated off for the `core` engine; abort race helper. |
| `gui/apps/app/src/components/settings/VoiceInputSettingsSection.tsx` | Engine selector + conditional endpoint/model fields; wake-section sentence. |
| `gui/apps/app/src/components/settings/settings-search.ts` | Engine keywords. |
| `gui/apps/desktop/scripts/prepare-runtimes.mjs` | `prepareWhisper()` (pinned source + model, cmake build, otool + jfk smoke checks); `download()` gains a timeout parameter. |
| `gui/apps/desktop/electron-builder.config.json` | Whisper `extraResources` (mac) + `LICENSE.whisper.txt`. |
| `build-on-mac.sh` | cmake prerequisite check with the brew hint. |
| Tests | `lib/voice-wav.test.ts` (WAV header + PCM16 scaling/clamping), `lib/voice-transcription-endpoint.test.ts` (fresh default = local, legacy stored config = endpoint, stored engine preserved, unknown engine = legacy), `VoiceInputSettingsSection.test.tsx` (engine picker defaults to This Mac; endpoint fields hidden). |

## DMG size delta

≈233 MB → **≈810 MB (+~580 MB)**: the model is 574 MB and the
static whisper-cli ≈5 MB. If Paul later wants it leaner, bundling
`ggml-small-q5_1.bin` (190 MB) instead cuts the DMG to ≈430 MB at a
real accuracy cost — his call, not v1's.

## Deviations from the design note

- The note's §2 suggested the LICENSE entry as
  `../../<whisper LICENSE>`; the shipped entry sources the staged
  `.bundled-runtimes/whisper/LICENSE` instead (same file, but the
  path exists relative to the desktop package like the other staged
  assets). No behavioural difference.
- The note floated a stdout fallback if `-oj` output "fights back";
  v1 ships the JSON path only — an unreadable/missing JSON transcript
  is a `whisper-failed` error, surfaced like any other local failure.
- Nothing else in the note proved wrong in the code: the channel /
  preload / packaged-path patterns all existed as described.

## Verification

Bun-transpiler syntax check passes on every changed/added TS/TSX
file; `node --check` on `prepare-runtimes.mjs`; the builder config
parses as JSON; `bash -n` on `build-on-mac.sh`. The WAV encoder was
executed under Bun against the test's vectors (header fields, PCM16
scaling 0.5 → 16383 / −0.5 → −16384, clamping) — exact match. The
IPC contract was hand-checked end to end (contract type ↔ preload
exposure ↔ channel constant ↔ main handler ↔ renderer accessor),
including the packaged/dev asset-path pattern against the bundled
Pi CLI's resolution in `main.ts`. **Not** verified here — only the
Mac proves these: the full typecheck, the cmake build of
whisper-cli, electron-builder packaging with the new resources, and
the acceptance test from the design note (dictate ~30 s with deb-gpu
asleep and Wi-Fi off → transcript lands, no wake packet sent; the
endpoint and account regressions; the fresh-install default). Paul's
rebuild + first dictation is that test.

---

# Core fork (2026-12-12 evening) — upstream core 0.1.157 + four commits

The fork Paul approved in principle is built and **staged, not live**:
`/usr/local/bin/cloudroom-core-warroom` on warroom reports
`cloudroom 0.1.157 (551502b131eb)`. Full detail, cutover and rollback
commands, and all proof results: `hidden_files/CORE-FORK.md` in the
goal workspace. Production still runs the released binary.

## Commits (each separable, core/ only)

| Commit | Change |
|---|---|
| `5fc71c6` | (a) Rebrand agent/user-visible prose "Cloudroom" → "War Room" across `core/src` (Rust strings + embedded SKILL.md files; 47 files, ±185 lines). Parsed/matched strings deliberately kept: `[Cloudroom]` / `[Cloudroom automation` / `Automatic Cloudroom note` prefixes, `X-Cloudroom-Token` / `X-Cloudroom-Preview` headers, the `(not Cloudroom's)` plan-limit/login cause strings (the app server matches them), `Cloudroom context-only notice (v1)`, the `# Managed by Cloudroom` shim marker, `DESKTOP_APPS`, paths, URLs, env names. |
| `30f3d79` | (b) Server-side UI-preferences store: new `core/src/warroom.rs` + `GET/PUT /v1/preferences[/{key}]` behind the core token auth. Registry mirrors the app's `UI_PREFERENCE_KEYS` (41) plus **`warroom.openrouterSelection`** — this is the server-side curator store Tweak #1 needed and the released core couldn't provide. Values persist in `<state_dir>/preferences.json` (atomic, 0600). Unknown keys 404; the curator value is validated to the GUI's JSON list format. |
| `12c12c8` | (c) Grants API: `GET /v1/grants/shares`, `GET /v1/grants`, `POST /v1/grants`, `DELETE /v1/grants/{id}`. Core validates against `/etc/warroom/shares.tsv`; lists read the tool's registry files (credentials column never exposed). |
| `551502b` | (c-fix) Grants mutations proxied to the **`warroom-grants` sidecar** (root service, 127.0.0.1:9862, in the wake/receipts pattern) which shells out to `/usr/local/bin/warroom-grant`. Live proof showed the core cannot run the tool itself: `NoNewPrivileges` blocks sudo and the capability bounding set excludes CAP_SYS_ADMIN/CAP_DAC_OVERRIDE by upstream design. The fork does not weaken that hardening. |

## Proofs

- **Equivalence (pristine build, gmtek, copied state):** capabilities
  identical to production (codex 11, claude-code 18, antigravity 8,
  pi 0; opencode 13 vs 12 is gmtek's stale Gemma config entry, not a
  binary difference); READY sessions passed on claude-code, pi →
  OpenRouter, opencode → Qwen, antigravity.
- **Test parity:** `cargo test --release` 153 passed / 1 failed; the
  one failure (`co_author_hook_strips_real_repositories…`) fails
  identically on pristine upstream on gmtek (environmental).
- **Preferences:** PUT the five-model selection → GET verbatim →
  unknown key 404, bad shape 400, no token 401 → restart → value
  survived.
- **Grants (forked core on warroom, copied state):** POST
  asustor/public (ro/session) → 201 with full record, mounted per
  `warroom-grant list`; DELETE → 200, gone. Forever `qnap/work` grant
  untouched. Test rig removed afterwards.

## Notes for the Phase B GUI work

- The app can now store the curator selection on the core:
  `PUT /v1/preferences/warroom.openrouterSelection` with the same JSON
  list the GUI already uses; read back with `GET`. (Rebinding the
  curator UI to it is GUI work, not done here.)
- The in-app drive-access prompt + Settings → Drive access page call
  `/v1/grants*` on the core; no direct sidecar access from the GUI.
- `warroom-grants.service` is installed and running on warroom
  (token `/etc/warroom/grants-service-token`, root:cloudroom 0640;
  canonical source `hidden_files/warroom-grants-service.py`).

---

# Tweak #11: eliminate Cloudroom Connect (retire the `connect` plugin)

Paul (2026-12-12 20:09 CST, screenshot of Settings → Machines showing the
Cloudroom Connect page, "Built in · Always on", tunnel service Running
while signed out): "Is any of this Cloudroom Connect crap needed
anymore? If not, can we eliminate it?" Answer: no — nothing Paul uses
depends on it — and it's gone, via upstream's own retirement mechanism.

## What Cloudroom Connect is

The bundled plugin `connect` (npm `room-plugin-connect`, plugin id
`connect`, source kept at `gui/plugins/connect/`). Registered in
`apps/server/src/services/plugins/builtin-registry.ts` with
`defaultEnabled: true, alwaysEnabled: true` — it could not even be
switched off in the UI. On load its server entry (`src/server.ts`)
registers: settings, an RPC contract, the `room-cli connect` CLI, the
`share-server-links` agent skill, an agent-instructions contributor,
the "connect" server-access provider (below), and a **background
service named `tunnel`**. The service starts unconditionally at plugin
load: it runs `PhoneRelay`, which keeps a 60-second reconcile loop
against the Cloudroom account/relay (cloudroom.run). Signed out there
is no stored relay credential, so no tunnel connection is held — but
the service runs, polls, and shows as "Running" in the app exactly as
in Paul's screenshot. Its app bundle (`app.tsx`) registers three UI
surfaces: the settings section (the page in the screenshot, with
Phone / Shared servers / Settings tabs), a **sidebar-footer action**
("Cloudroom Connect"), and the `computer-pick` pending-interaction
renderer.

## Dependency check (why retiring the whole plugin is safe)

- **computer-pick — NOT load-bearing for Paul; no split needed.** The
  renderer draws one card: "Which computer should \<agent\> use?" It is
  created only by the app server's `ComputerPicks`
  (`apps/server/src/services/cloudroom/computer-picks.ts`), which
  answers the **Rust core's** Mac-command pick (`core/src/mac/pick.rs`,
  upstream #232): when a *cloud agent* wants to run a command on the
  user's own computer and **two or more** enrolled computers could run
  it (payload schema requires ≥2). That is upstream's "let cloud agents
  use this computer" flow. Paul's agents run on his warroom server, Mac
  access is off, and no computers are enrolled — the pick can never
  fire. Ordinary in-thread agent questions are the separate
  `ask-user-question` plugin, untouched. If a pick somehow did arrive
  with the renderer gone, `ComputerPicks.follow` catches the failure
  (warn log) and the core's 5-minute pick window simply expires
  unanswered — degradation confined to a flow Paul doesn't use. The
  now-dead references (`computer-picks.ts` PLUGIN_ID, the
  `connect:computer-pick` entry in `plugin-slot-resolvers.ts`
  CHAT_CARD_RENDERERS) are left in place deliberately.
- **Server-access provider — connect is the only one.** The plugin
  registers it via `room.experimental_serverAccess.register`
  (`plugins/connect/src/server-access.ts`, id `"connect"`). The app
  server's machines machinery (`apps/server/src/services/machines/
  server-access.ts`) lists it as the default provider; its
  `availability()` message — "Sign in to Cloudroom so other machines
  can reach this Mac" — is verbatim the banner text in Paul's
  screenshot. With the plugin retired the provider list is empty and
  the machinery falls back to the built-in `direct` provider only.
- **room-cli connect / share-server-links / agent instructions** —
  consumed only by the plugin's own flows (phone port shares). No
  other plugin, harness, or app code calls the connect RPC contract
  (grep-verified across `apps/`, `packages/`, `plugins/`).
- **The "Machines cannot reach…" banner** renders in exactly two live
  places, both defused: (1) `PluginMachineServerAccessNotice`
  (`apps/app/src/components/plugin/PluginSettings.tsx`) — shown on a
  plugin's settings page only when a machine provider's `pluginId`
  matches that plugin; after retirement no plugin owns a machine
  provider, so it can never render. (2) The new-thread composer banner
  (`NewThreadComposer.tsx`) — gated on the selected environment having
  a `machineProviderId`, i.e. an enrolled-machine environment; Paul's
  core/cloud threads have none, so it cannot fire in his flow either.
  The notice component and the (Tweak #3-hidden) machines section page
  stay in the tree, unreachable.
- **Not the plugin:** the desktop shell's own remote-server support
  (`apps/desktop/src/main.ts` "connect" targets, `ViewingMacBar`) is
  how the app reaches Paul's warroom core over Tailscale — a different
  feature, untouched. Paul's core connection (Settings → Account →
  "Connect your own Core") is likewise untouched.

## Why Tweak #3's Machines hide didn't work

Tweak #3 removed only `section("machines")` from the Machines nav
group in `settings-sections.ts` and **deliberately left
`plugin("connect", "Cloudroom Connect")` as the group's sole member**.
A nav group renders whenever any member resolves, and a plugin member
resolves while the plugin is installed — connect is alwaysEnabled, so
it always resolved. The sidebar therefore kept its "Machines" row, and
the row opened the group's only page: the Connect plugin page. The
hide removed the enrolled-machines list page (which Paul never saw)
and left the page he did see. Fixed properly here by retiring the
plugin and deleting the group.

## Changes

| File | Change |
|---|---|
| `gui/apps/server/src/services/plugins/builtin-registry.ts` | `connect` definition removed from `builtinDefinitions`; `"connect"` added to `RETIRED_BUNDLED_PLUGIN_NAMES`. On app-server start, `reconcileBundled()` (`plugin-registration.ts`) marks any installed copy **removed** — "nothing loads or lists it"; its settings/data stay on disk. The bundled-plugins build (`packages/bundled-plugins/build.ts`) and the official marketplace generator both iterate the registry, so Connect also disappears from the shipped bundle and the in-app marketplace. |
| `gui/apps/app/src/components/settings/settings-sections.ts` | The whole "Machines" group removed from `SETTINGS_NAV_GROUPS` (its only member was the connect plugin). The `machines` section id stays in `SETTINGS_NAV_SECTIONS`; its page remains direct-route-only, as since Tweak #3. |
| `gui/apps/app/src/components/settings/settings-search.ts` | The `entries("connect", …)` "Cloudroom Connect" settings-search entry removed. |
| `gui/apps/app/src/components/settings/SettingsSidebar.test.tsx` | Updated for the new nav: "connect" dropped from the fixture plugin entries, "Machines" dropped from the expected sidebar rows. |

Hide-don't-delete throughout: the plugin source under
`gui/plugins/connect/` is untouched. **Restore:** re-add the upstream
`connect` definition in `builtin-registry.ts`, remove `"connect"` from
`RETIRED_BUNDLED_PLUGIN_NAMES`, re-add the Machines nav group (member
list in the comment left in `settings-sections.ts`), and restore the
settings-search line.

Known inert remnants (documented, not removed): `CONNECT_PLUGIN_ID`
special-casing in `PluginSettings.tsx`, relay/machine gates naming
`"connect"` in `apps/server/src/routes/plugins.ts`,
`APP_ONLY_PLUGINS` in `routes/threads/interactions.ts`, the AppLayout
toast listener for connect's `session-connected` signal, the
ActivationChecklist "phone" step (first-run cloud onboarding card,
long past for Paul), and the orphaned `connect` block in
`plugins/room-official.json` (catalog metadata the marketplace
generator only reads for plugins in the registry). None can load,
list, or prompt without the plugin installed.

## What Paul should see after the rebuild

- Settings sidebar: **no "Machines" row**; settings search finds no
  "Cloudroom Connect".
- Installed plugins: Cloudroom Connect is **gone from the list**
  (marked removed at first start of the new build).
- No tunnel background service anywhere (the plugin never loads, so
  nothing starts it); no "Machines cannot reach this War Room server
  yet" banner; no Cloudroom Connect item in the sidebar footer.
- Everything else unchanged: core connection, harnesses, threads.

## Verification

Bun-transpiler syntax check of all 4 changed files — all pass.
End-to-end code-path trace (this section and the two above) is the
proof: registry → reconcile-at-start removal → no plugin load → no
background service / RPC / CLI / skill / settings entry / sidebar
action / server-access provider → nav group deleted and search entry
removed in the app. No full typecheck or packaging on this VM — the
Mac build is the first runtime check, as with all prior tweaks. Known
upstream-test impact: `builtin-registry.test.ts` asserts the upstream
bundled set (already divergent since earlier tweaks), and the
SettingsSidebar "every page in exactly one group" test was already
failing since Tweak #3 (cloud-environment/machines sections are
group-less by design); neither runs in Paul's build.

## Follow-up fix (2026-12-13, first Mac build attempt)

The first build with #11 in the tree failed at
`@cloudroom/server:generate:official-marketplace`:
`parseRoomOfficialCatalogFields` requires `gui/plugins/room-official.json`
to hold exactly one catalog block per `OFFICIAL_BUNDLED_PLUGINS` entry.
The `connect` block left in that file (noted above as an inert remnant —
it is not inert at build time) became an "unknown bundled plugin block"
once the registry entry was retired. Fix: the `connect` block is removed
from `gui/plugins/room-official.json` (set equality with the official
registry re-verified: 42 blocks, no extra, no missing). Restore path for
Connect now also includes re-adding that block.

# Tweak #12: bb-community snapshot-only, Skills Browse hidden, shared-projects default off

Paul (2026-12-12 20:10 CST, screenshots of the Plugins and Skills pages):
"There are a lot of Cloud Connect. Are they usable, or can we change
those to a different repository or something?" The audit
(`hidden_files/PLUGINS-SKILLS-AUDIT.md`) found: the 18+26 bundled
catalogue is his and works; the "Third-party compatible 498" section is
a remote catalogue his app server re-fetches from cloudroom.dev every
two hours; Skills "Browse" is a hardcoded skills.sh proxy with the
upstream founder's starter pack pinned on top; and `shared-projects`
defaults ON while being inert without Cloudroom accounts. This tweak
strips exactly those three surfaces. Hide-don't-delete throughout.

## Changes

| File | Change |
|---|---|
| `gui/apps/server/src/services/plugin-catalog/curated-marketplace.ts` | New `SEEDED_CURATED_MARKETPLACE`: the bundled snapshot's identity (name `bb-community`, display name, description) with `plugins: []`. The upstream 2-entry `BUNDLED_CURATED_MARKETPLACE` is kept untouched above it. |
| `gui/apps/server/src/services/plugin-catalog/plugin-catalog-service.ts` | New optional dep `curatedMarketplaceSnapshotOnly`. When on: `seedCuratedMarketplace()` always re-seeds the empty snapshot over whatever is stored (disregarding the already-fetched ~498-entry remote manifest in Paul's DB, and dropping its `statsJson`), and `performRefresh()` short-circuits the curated row — re-seed locally, no manifest/stats/icon fetch — covering the periodic 2-hour timer and manual refreshes alike. When the flag is omitted (tests, other embedders) upstream behaviour is bit-for-bit unchanged. |
| `gui/apps/server/src/server.ts` | The one production call site passes `curatedMarketplaceSnapshotOnly: true`. |
| `gui/apps/app/src/components/tools/SkillsLibrary.tsx` | `isRegistryBrowseRoute` pinned to `false` (was route-derived). Every registry query (`enabled:` on this flag), the featured-pack fetch and the `RegistrySkillsBrowsePage` content key off it, so none of them ever run or render; the mode toggle loses its "Browse" option (the "My skills" chip remains). The now-unused `matchPath`/`useLocation`/`getRegistrySkillsRoutePath` imports went with the old expression. |
| `gui/apps/app/src/components/tools/SkillsBrowse.tsx` | Comment only: `FEATURED_SKILLS` / the David Ondrej starter pack marked dormant in War Room. The component and pack stay in the tree, unreachable. |
| `gui/apps/app/src/components/tools/tools-navigation.ts` | Skills breadcrumbs: the skills root and the registry route both leaf-label "My skills" (was "Browse" unless `?view=library`). The registry *detail* breadcrumb keeps its "Browse" parent — deep-link-only remnant, like Tweak #11's leftovers. |
| `gui/apps/server/src/services/plugins/builtin-registry.ts` | `shared-projects`: `defaultEnabled: true` → `false`, with the reasoning in a comment. Tweak #11's `connect` retirement in the same file is untouched. |
| `gui/apps/app/src/views/SkillsView.test.tsx` | The browse-first `it.each` replaced with a hidden-surface test (`/skills` opens on My skills, no Browse option, zero `/api/v1/skills-registry` requests). Deleted the page-level tests of the hidden surface: five registry-enrichment tests, the all-time-ranking count test, and the "registry browse paging" describe — the browse component's own describe (`RegistrySkillsBrowsePage`, rendered directly) keeps its coverage, as does the registry-detail deep-link test. Orphaned helpers (`LocationStateProbe`, `NavigateButton`, `stubIntersectionObserver`) and the `useLocation`/`useNavigate` imports removed. |
| `gui/apps/app/src/components/layout/AppLayout.tools-breadcrumbs.test.ts` | Two expectations updated to "My skills" (skills root, registry path). |

## Why the flag, not a hard removal (12a)

The reserved marketplaces can't be removed via UI/API
(`removeMarketplace` throws for `room-official`/`bb-community`), so
this is done in code — but as a composition-root switch rather than by
gutting the service. The app server is the only production caller and
passes the flag; the service's refresh machinery, the
`ROOM_MARKETPLACE_URL` plumbing and the whole upstream catalog test
suite stay intact and green, and upstream rebases keep a one-line
diff. Paul's own marketplaces are unaffected: room-official still
seeds from its local path, and Settings → Marketplaces still accepts
his `git:` / `path:` / https sources, which refresh exactly as before
(the periodic timer still runs — it just can't fetch bb-community).

## Proof sketches (code-path level)

- **No fetch:** the only network paths for a marketplace row are
  `materializeFromSource`, `fetchMarketplaceIcons` and
  `refreshedStatsJson`, all inside `performRefresh` after the new
  curated short-circuit (or in `addMarketplace`, which rejects the
  reserved name). With the flag on, a curated refresh returns before
  any of them. The 2-hour timer (`startPeriodicRefresh` →
  `runPeriodicRefresh` → `refreshMarketplaces`) still fires, but its
  bb-community iteration is now a local re-seed.
- **Stored 498 disregarded:** `createPluginCatalogService` runs
  `seedCuratedMarketplace()` at construction, before
  `buildReservedCollectionIndex()` reads the rows — with the flag on,
  the stored row's `manifestJson` is unconditionally overwritten with
  the empty snapshot and `statsJson` nulled. `search()` therefore
  yields zero bb-community entries, and `BrowsePluginsTab` renders the
  third-party section only when it has rows (`thirdPartyGroups.length
  > 0`), so the section disappears entirely.
- **Browse hidden:** in `SkillsLibrary`, `isRegistryBrowseRoute =
  false` disables all five registry queries at their `enabled:` gates,
  forces `activeMode` to `"library"` in `SkillsOverview` (which renders
  `browseContent` only in browse mode), and empties `featuredSkills`
  (its query never fires). The toggle offers no Browse option, and the
  breadcrumb no longer names the page "Browse". Registry skill detail
  deep links still work: `registryEntryQuery` is gated on the route
  param, not this flag.
- **shared-projects off:** the registry entry is the only source of the
  factory default; it now reads `defaultEnabled: false`. Caveat (same
  class as Tweak #3's `bugReportsEnabled` note): if Paul's app-server
  DB already stores an explicit on-state for the plugin, the stored
  state wins over the new default — verify on the shipped build; he
  can switch it off in Settings → Plugins either way.

**Restore:** remove `curatedMarketplaceSnapshotOnly: true` from
`server.ts` (bb-community fetches and keeps its remote manifest
again); reinstate the route-derived `isRegistryBrowseRoute`
expression + the Browse toggle option in `SkillsLibrary.tsx`; flip
`shared-projects` back to `true`.

## What Paul should see after the rebuild

- Plugins page: "War Room plugins 18" + "Built into War Room 26"
  only — no "Third-party compatible" section, and no cloudroom.dev
  catalogue traffic every 2 hours.
- Skills page: "My skills" only — no Browse tab, no skills.sh trending
  list, no David Ondrej starter pack. His 27 app-side skills are
  untouched, as is the warroom skills-library his agents actually use.
- Shared projects shows **off** in Settings → Plugins (unless a stored
  on-state overrides — see caveat above).
- Settings → Marketplaces still lists room-official + bb-community
  (reserved, entry count 0) and still accepts his own `git:`/`path:`
  sources — adding his own catalogue (audit item 12d) is a Settings
  action, no build needed.

## Verification

Bun-transpiler syntax check of all 9 changed files — all pass.
Hand-checked: every consumer of the pinned flag and of the new dep;
unused-import fallout in both edited app files; the upstream server
catalog tests construct the service without the new flag, so their
behaviour (and the periodic-refresh test's fetch counts) is unchanged
by construction. No full typecheck or test run on this VM (no
node_modules) — the Mac build is the first runtime check, as with all
prior tweaks.

# Tweak #13: Settings "Account" section becomes "Analytics"; Core connection moves to the Analytics page

Paul (2026-12-13 09:47 CST, screenshot of Settings → Account on the
Analytics tab): "the account tab — the only piece of real value is the
analytics tab… can we remove the rest and maybe just call the tab on
left analytics?" Approved with the one safeguard Muse raised: the
"Connect your own Core" form lives on the Account tab and is
load-bearing, so it moves rather than disappears.

## How the section actually worked (pre-#13)

The left-nav "Account" row is a nav *group* (`settings-sections.ts`)
whose four members — account, analytics, leaderboard, referrals —
render as the pill tab bar at the top of the page (`SettingsGroupTabs`
in SettingsView). SettingsView dispatches content per section id:
account → `CloudroomAccountSettings`, analytics → `AnalyticsTabs`,
leaderboard → `LeaderboardSettingsSection`, referrals →
`ReferralsSettingsSection`. The Core form (`SelfHostedCoreForm`) renders
inside `CloudroomAccountSettings`' signed-out branch, fed by
`useCloudroomAccount()` (connected = `selfHosted`, plus `ready` /
`error`).

## Changes

| File | Change |
|---|---|
| `gui/apps/app/src/components/settings/settings-sections.ts` | The account group is now icon `ChartColumn`, id `analytics`, label **"Analytics"**, sole member `section("analytics")`. The `account` / `leaderboard` / `referrals` section ids stay in `SETTINGS_NAV_SECTIONS` — pages direct-route-only, the machines/cloud-environment pattern. |
| `gui/apps/app/src/components/settings/CoreConnectionSettingsSection.tsx` | **New.** A `SettingsSection` titled "Core connection" that renders the unchanged `SelfHostedCoreForm` under exactly the conditions `CloudroomAccountSettings` did (status loaded, signed out of Cloudroom), with the same connected/ready/error props; shows the upstream "Could not reach the local War Room backend." alert if the account query errors. Hides while signed in to a Cloudroom account (no self-hosted core to manage then). |
| `gui/apps/app/src/views/SettingsView.tsx` | The `analytics` branch now renders `<AnalyticsTabs />` + `<CoreConnectionSettingsSection />` (the page wrapper spaces them). The account/leaderboard/referrals branches are untouched — direct routes still render their pages. |
| `gui/apps/app/src/components/settings/settings-search.ts` | The `account`, `leaderboard` and `referrals` entry blocks are removed (entries for pages outside the nav groups are dropped by `buildDocuments` anyway — same reason as the machines entries in #3). The Core entry moved under `analytics` as **"Core connection"** with keywords `connect your own core self-hosted core url api token server disconnect`, so searching "core" or "connect your own core" lands on the Analytics page with the form at its foot. The Analytics page itself is findable as a page document via its group link. |
| `gui/apps/app/src/components/settings/SettingsSidebar.test.tsx` | Expected first nav row "Account" → "Analytics". The "every page in exactly one group" test now carries an explicit direct-route-only exemption set (`machines`, `cloud-environment`, `account`, `leaderboard`, `referrals`) — it had been failing since #3 for the first two; the exemption makes the intent executable instead of a known failure. |
| `gui/apps/app/src/components/settings/CreditsUsage.stories.tsx` | The story's decorative settings tab chrome drops its "Account" pill (story only, no shipped behaviour). |

Nothing was deleted: `CloudroomAccountSettings`, `AccountOverview`,
`LeaderboardSection`, `ReferralsSettingsSection` and the SettingsView
branches for them are all still in the tree and still render on their
direct routes (`/settings/account`, `/settings/leaderboard`,
`/settings/referrals`), so in-app links that point there —
`SettingsAccountMenu` (sidebar footer), `UncensoredGateDialog`,
`MachinesSettingsSection`, `PartnerCard`, `AccountOverview`'s cheque —
land on live pages, under the General group's tab bar (the group
fallback, same as the Machines page since #11). `SelfHostedCoreForm`
itself is byte-untouched; Onboarding's `useOwnCoreConnection` is
unaffected.

## Restore

Put the group back in `settings-sections.ts` (icon `UserRound`, id
`account`, label `Account`, the four members — the exact text is in the
comment there), drop `CoreConnectionSettingsSection` from the
SettingsView analytics branch (and the file, if tidying), and restore
the search entries from the comment in `settings-search.ts`.

## What Paul should see after the rebuild

- Settings left nav: **Analytics** (chart icon) where **Account** used
  to be; clicking it opens the Analytics page directly — no pill tab
  bar above it (single-member groups render none), just the Analytics
  sub-tabs (Tokens / Skills / Models / …).
- No Leaderboard or Referrals anywhere in the nav or in settings
  search.
- At the bottom of the Analytics page: a **Core connection** section
  showing "Connected to your own Core." with the Disconnect button —
  the same state and controls the old Account tab showed. If the core
  is ever disconnected, the URL + token form appears there instead.
- Settings search for "core" or "connect your own core" → "Core
  connection" on the Analytics page.

## Verification

Bun-transpiler syntax check of all 6 touched/created files — all pass.
Code-path trace: sidebar rows derive from `SETTINGS_NAV_GROUPS`
(`SettingsSidebar` → one row per group, target = first member link) →
`/settings/analytics` → `findSettingsNavGroup` returns the new group →
`SettingsGroupTabs` renders nothing for a single link → SettingsView
`analytics` branch renders AnalyticsTabs + the new section →
`CoreConnectionSettingsSection` reads the same `useCloudroomAccount()`
status and passes the same props `CloudroomAccountSettings` passed to
the identical, unmodified `SelfHostedCoreForm`. Search trace:
`buildDocuments` only keeps entries whose page is a nav-group link —
`analytics` qualifies, the removed pages no longer do. No full
typecheck or test run on this VM (no node_modules) — the Mac build is
the first runtime check, as with all prior tweaks.

# Tweak #16: wake + receipts service defaults point at the Tailscale address

Paul's acceptance walkthrough (2026-12-13) proved the locally-built app
cannot reach LAN addresses from the renderer (macOS Local Network
restriction): the wake gate failed with zero requests reaching warroom,
and the Receipt dialog failed identically ("Couldn't reach the receipts
service"). Switching the wake URL to the Tailscale address fixed it
instantly — Paul's route to his server IS Tailscale, so the shipped
defaults now reflect that. Two one-line changes:

| File | Change |
| --- | --- |
| `gui/apps/app/src/lib/deb-gpu-wake.ts` | `DEFAULT_DEB_GPU_WAKE_SERVICE_URL`: `http://192.168.2.123:9860` → `http://100.88.255.90:9860` |
| `gui/apps/app/src/lib/receipts.ts` | `DEFAULT_RECEIPTS_SERVICE_URL`: `http://192.168.2.123:9861` → `http://100.88.255.90:9861` |

Both services listen on 0.0.0.0 on warroom and answer on the tailnet
address (health-verified). Tokens and all other defaults untouched;
settings UI reads these constants, so displayed defaults follow. Grep
proof: `192.168.2.123` no longer appears anywhere in
`gui/apps/app/src`, `gui/apps/desktop/src`, or `gui/packages`.
Deliberately NOT changed: the Tweak #4 voice endpoint default
`http://192.168.2.121:8000/v1` (deb-gpu — a different box; the endpoint
engine is no longer Paul's default voice path since Tweak #10).
Note: an install that already stored the old LAN URL in its config
keeps it until the field is edited — the new default only governs
fresh installs and cleared fields. Restore: put the LAN address back
in the two constants.

# Tweak #14: the Core's full Claude model list reaches the picker (2026-12-13)

Paul's acceptance walkthrough of the v4 build: the Claude Code picker in
a Cloud thread still showed only 7 models (Opus 5.5, Fable 5.2, Fable
5.1, Opus 5, Opus 4.8, Opus 4.7, Sonnet 5), and searching "sonn" found
only "Sonnet 5" — so Tweak #9's presentation merge had nothing to merge.
The models were missing from the picker's props, not hidden by them.

## Root cause (traced end to end)

- The forked Core reports claude-code with a **flat list of 18 models**
  (`GET /v1/capabilities`, no primary/more split). The GUI reads them
  into the connection status (`cloudroomStatusSchema` →
  `cloudHarness(status, "claude-code")`) — but in
  `useThreadCreationOptions` that profile's models were converted into
  picker options **only for Antigravity, OpenCode (tweak #6), Hermes
  and Pi**. For Claude Code the selection resolver was fed `hostModels`:
  the **Mac app server's** execution-options catalog for the local host.
- That catalog is the provider-claude-code plugin's own list. Its static
  fallback — the registration's `models.fallback` in
  `gui/plugins/provider-claude-code/server.ts`, built from
  `CLAUDE_CODE_ACTIVE_CATALOG_DATA` — is exactly Paul's 7, and Mac-side
  CLI discovery contributes nothing on his MacBook. Either way the list
  describes the Mac, never the Core, so browse **and** search (which
  merges the same two props) lacked the other 11.

## The fix (one hook + its tests)

In `gui/apps/app/src/hooks/useThreadCreationOptions.ts`, following the
tweak #6 pattern:

- `claudeCloudProfile` / `claudeSelected`: a Cloud surface with
  `claude-code` selected against a **self-hosted** Core that lists
  models. Managed Cloud and Local threads are untouched.
- `claudeModels`: `cloudModelOptions(coreModels, "high", hostModels)` —
  the Mac catalog stands first (its labels, `[1m]` variants and default
  survive) and every Core model it lacks is appended **with the Core's
  per-model reasoning levels**. Core rows are filtered to named models
  (`claude-…`) first: the bare aliases (`default`, `sonnet`, `opus`,
  `haiku`, `fable`) stay out of the picker, as upstream itself keeps
  them selected-only — every named equivalent is present. Appended rows
  get catalogue-style labels from `claudeCloudModelLabel`, a port of
  the plugin's `claudeModelLabel` ("claude-sonnet-5-5" → "Sonnet 5.5",
  "claude-haiku-4-5-20251001" → "Haiku 4.5"); the full id remains the
  option value, so search by id works.
- The merged list feeds `resolveModelCatalogSelection` **and**
  `setSelectedModel`'s default-effort lookup, so picking a Core-only
  model adopts that model's own default reasoning level. Both picker
  surfaces (new-thread composer, in-thread `ThreadDetailPromptArea` /
  `EmbeddedThreadChat`) consume this one hook, so both are covered;
  the in-thread Cloud partition remains OpenCode-only, as before.
- Tweak #5's Pi curator path and tweak #6's OpenCode path are
  untouched (separate branches of the same ternaries).

Result against the Core's verified 18: the picker offers **17 distinct
named models** — the Mac catalog's 7 plus claude-opus-5-5,
claude-sonnet-5-5, claude-haiku-5-5, claude-haiku-4-5-20251001,
claude-opus-5, claude-fable-5, claude-opus-4-8, claude-opus-4-7,
claude-opus-4-6, claude-sonnet-4-6.

## What Paul should see after the rebuild

New Cloud thread → Claude Code → the model list is one long list:
the familiar 7 first, then Sonnet 5.5, Haiku 5.5, Haiku 4.5, Sonnet
4.6, Opus 4.6 and the rest. Searching "sonn" now finds Sonnet 5,
Sonnet 5.5 and Sonnet 4.6; searching "haiku" finds both Haikus. Same
in an existing Claude thread's picker. Local threads unchanged.

## Verification

Bun-transpiler syntax check passes on both changed files. The merge
itself was exercised with a Bun driver running the real
`cloudModelOptions` against the Core's verified 18 ids and a replica
of the Mac's 7: output is the 17 above, aliases excluded, default and
catalog labels preserved, per-model levels carried. The label port was
run against the real ids (outputs above). A hook test in
`useThreadCreationOptions.test.tsx` (same style as the Hermes/Pi
self-hosted tests) covers the merge, the alias exclusion, the label,
and the managed-Core no-op — it runs with the suite on the Mac/CI;
vitest cannot run on this VM (no node_modules), so the Mac build
remains the first full typecheck/test pass, as with all prior tweaks.

## Restore

Remove the `claudeSelected` branch from the two ternaries in
`useThreadCreationOptions.ts` (models source in
`resolveModelCatalogSelection`, model lookup in `setSelectedModel`),
the `claudeModels` memo and the `claudeCloudModelLabel` helper.


# Tweak #15: the in-thread picker's other-harness tabs read the Core, not the Mac (2026-12-13)

Paul's acceptance walkthrough of the shipped v4 build, in an existing
Cloud Claude Code thread: the Antigravity tab said "Not available" with
a toast "Request failed — Could not load models for Antigravity. Its
error: spawn agy ENOENT", and the Pi tab offered "Connect Pi in 2
steps — Sign in / Load models / Run pi, type /login". Both describe the
MacBook. The Core on warroom has Antigravity installed and signed in
(8 models in `/v1/capabilities`) and Pi signed in with Paul's
OpenRouter key — and Tweak #8's "Continue in \<Harness\>?" banner could
never fire, because no cross-harness pick was reachable.

## Root cause (traced end to end)

- The in-thread picker's provider tabs are **previews**: clicking one
  sets `previewProviderId`, and `ModelReasoningPicker` runs its own
  `useSystemExecutionOptions({ providerId: previewProviderId, …
  providerRouting })` — a query against the **Mac app server** — then
  builds the tab's model list from that response. `agy` isn't installed
  on the Mac (ENOENT) and the Mac's Pi was never signed in, so both
  tabs rendered the Mac's state. The Claude tab "worked" only because
  Claude Code exists in both places.
- The new-thread composer never had this problem: there, a tab click
  actually **selects** the provider in `useThreadCreationOptions`,
  whose selected path has sourced Cloud catalogues from the Core since
  tweaks #1/#5/#6/#14. The thread view passes no `provider.onChange`,
  so its tabs stay in preview mode and never touch that path. (The
  in-thread Cloud *partition* only ever special-cased the OpenCode
  sub-picker, tweak #6.)
- Tweak #8's hand-off was already wired and waiting: the picker's
  `commitModelSelect` dispatches the pick with the **previewed**
  provider id, and `ThreadDetailPromptArea.handleSelectModel` routes
  any pick whose provider differs from the thread's into the
  "Continue in \<Harness\>?" banner. Only the preview's data source was
  wrong.

## The fix (picker preview catalogue, thread surfaces only)

- `ModelReasoningPicker` gains an optional
  `previewCatalogForProvider` prop (a `ModelPreviewCatalogLookup`, new
  types in `model-picker-option.ts`), forwarded through
  `ExecutionControls`. When the lookup resolves a catalogue for the
  previewed provider, the picker builds the preview from it — options,
  loading and failure states included — and the local
  system-execution-options preview query is disabled for that provider
  (the popover-open sibling prefetch is skipped too, since the sibling
  tabs' catalogues ride the one Core status the lookup already holds).
  With no catalogue, behaviour is byte-for-byte the old local preview.
- New hook `gui/apps/app/src/hooks/useCloudPickerCatalog.ts`:
  `useCloudPickerCatalogLookup(enabled)` builds the lookup from the
  cloudroom connection status (`cloudHarness` per provider, the same
  source the composer uses) plus Paul's stored OpenRouter selection,
  and the pure `buildCloudPickerModels` mirrors the composer's
  per-harness catalogue rules for the **previewed** provider:
  Antigravity and OpenCode take the Core's model list as-is
  (`cloudModelOptions`); Claude Code is filtered to named `claude-…`
  models with catalogue labels (a port of tweak #14's
  `claudeCloudModelLabel`, kept in step by comment); Pi is Paul's
  curated OpenRouter selection when one is stored — synthesized with
  tweak #5's own `antigravityCloudModels` line format so the levels
  and defaults resolve identically — and otherwise just the Core's
  configured model (the Mac's own Pi models are deliberately not
  offered: the thread runs on the Core); Hermes on a self-hosted Core
  with no model list gets tweak #6's `default` fallback; any other
  harness the Core runs gets its Core list. A harness the Core doesn't
  run returns `undefined`, so its tab keeps the local preview.
- `ThreadDetailPromptArea` and `EmbeddedThreadChat` pass the lookup
  (enabled only for Cloud threads) through their existing Cloud
  execution override into `FollowUpPromptBox` → `ExecutionControls` →
  the picker. Local threads pass nothing and are unchanged; side chats
  keep their upstream in-place provider switching (ADR 0211) — only
  their preview data source changes.

Worked trace (Antigravity tab, Cloud Claude thread) — before: tab
click → `previewProviderId = "acp-antigravity"` → picker query to the
Mac app server → `spawn agy ENOENT` → "Not available" + toast. After:
tab click → same preview state → `previewCatalogForProvider(
"acp-antigravity")` resolves from the Core status → `cloudHarness`
profile `antigravity` → `cloudModelOptions(models, "high")` → the
Core's Antigravity models render; picking one dispatches
`onSelectModel({ providerId: "acp-antigravity", … })` →
`handleSelectModel` sees a foreign provider → Tweak #8's
"Continue in Antigravity?" banner.

## What Paul should see after the rebuild

In the existing Cloud Claude thread: the Antigravity tab lists the
Core's Antigravity models (Gemini 4 Neon first) with no ENOENT toast;
the Pi tab lists the curated OpenRouter models with no sign-in prompt;
the Claude tab lists the Core's named Claude models (the tweak #14
list). Picking a model on the Antigravity or Pi tab raises the
"Continue in Antigravity?" / "Continue in Pi?" banner; confirming
continues the thread on that harness, per tweak #8. Same-harness model
switching in a Cloud thread is unchanged, and Local threads behave
exactly as before.

## Verification

Bun-transpiler syntax checks pass on all six touched files. A Bun
driver exercised the real `buildCloudPickerModels` (with the real
`cloudHarness`, `cloudModelOptions`, `antigravityCloudModels` and
domain reasoning schema; only UI leaf modules stubbed, since this VM
has no node_modules) against fabricated Core profiles: Antigravity
returns the Core's models with default effort "high"; Pi returns the
Core's model alone with no selection, exactly the ticked models in
tick order with one stored (Core model keeps the default when ticked,
first ticked otherwise); Claude returns 13 named models from the
Core's 18 with labels "Sonnet 5.5" / "Haiku 4.5" / "Opus 4.6";
OpenCode returns the Core catalogue; Hermes gets the `default`
fallback; a harness absent from the Core returns `undefined`. All 12
checks pass. As with all prior tweaks, vitest/typecheck cannot run on
this VM — the Mac build is the first full pass. Known edges: a harness
whose Core profile reports `models: null` (and isn't Hermes) yields an
empty catalogue — the generic unavailable state, no Mac probe; Paul's
Core reports full lists for all four harnesses. The Antigravity
"missing models" note can still consult the Mac's CLI state in the
corner case where the Core's list lacks a `gemini-4*` id (Paul's Core
lists `gemini-4-neon`, so it should not appear).

## Restore

Remove the `previewCatalogForProvider` prop from `ModelReasoningPicker`
(and its preview branches), `ExecutionControls`, and the two thread
surfaces' Cloud execution overrides; delete
`gui/apps/app/src/hooks/useCloudPickerCatalog.ts` and the
`ModelPreviewCatalog` types in `model-picker-option.ts`.

# Tweak #17: the usage popover reads the War Room server's quotas (2026-12-13)

Paul asked for the sidebar-footer usage popover to show Antigravity and
Claude usage — used and left — for a given time. Investigation
(`hidden_files/USAGE-POPOVER-REPORT.md`) found the popover is upstream's
Provider Usage plugin and wants exactly that (per-provider 5h/7d quota
windows), but its sources are host-scoped: they measure logins on an
enrolled desktop host. Paul's logins live on warroom, which is not an
enrolled host and whose core speaks no `provider.usage` command, so the
card only ever measured the Mac (no logins there) and failed with
"Couldn't load usage."

The server half (built separately) exposes `GET /usage-quotas` on the
warroom-receipts service: Claude Pro and Antigravity windows, every
number provider-reported (Anthropic's OAuth usage endpoint and agy's
statusLine quota probe, both cached server-side). This tweak is the GUI
half: a new bundled plugin, **`warroom-usage`**, implementing the
existing `provider-usage.v1.listResources` / `getResource` contract as a
SHARED source. It declares one shared group, "War Room server", with two
resources — Claude (`providerId: "claude-code"`, label "Claude Pro")
and Antigravity (`providerId: "acp-antigravity"`, so the popover
resolves the real provider name/icon) — and maps each payload window to
`{kind, id, label, usedPercent, resetsAt, model, cost: null}`. Window
kinds are derived from the payload id/label (the popover's normalizer
then renders "Five-hour limit" / "Weekly limit"); a model-scoped label
in upstream's convention ("Weekly · Fable") has its model recovered so
it doesn't render as a duplicate "Weekly limit" bar. `accountKey` is
null (no provider-issued account identity is available; null is never
merged). A provider missing from the payload yields an `error`
measurement carrying the payload's error text; an unreachable service
yields an `error` measurement keeping the last good `observedAt`.

Why the Mac's failure no longer poisons the card (traced through
`provider-usage/server.ts` + `app.tsx`, not assumed): usage errors are
recorded PER MACHINE. The aggregator builds one machine entry per host
plus one `source:<pluginId>` entry per shared source; a source's
failure sets `error` only on its own entry. The renderer's feedback
(`loadFailed` / `refreshFailed`) is computed from the SELECTED machine
only, and `selectUsageMachine` prefers a `source:` machine with
providers (or no error) over the thread's machine and over any host —
so on open, the popover selects "War Room server" and shows the two
quota accounts; the Mac entry, with its own error, is one
machine-selector click away and never enters the computation. The
accounts plugin's merging also explicitly skips `source:` machines.

Connection config: the receipts config lives in a renderer jotai atom
(localStorage `room.receiptsService` in @cloudroom/app) — plugin
servers run in the app-server process, cannot read renderer storage,
and the usage contract has no config channel. The plugin therefore
carries the same defaults as its own plugin settings
(`DEFAULT_WARROOM_USAGE_SERVICE_URL` / `DEFAULT_WARROOM_USAGE_TOKEN` in
`src/usage-quotas.ts`, mirroring `lib/receipts.ts` including the
Tweak #16 Tailscale default `http://100.88.255.90:9861`). Paul enters
nothing new; if the receipts service URL/token ever changes, this
plugin's Settings page is the second place to change it.

Plugin mechanics: registry entry in `builtin-registry.ts` with
`defaultEnabled: true, alwaysEnabled: true` (mirroring the other
provider sources) and `official: false` (the backup-login precedent) —
so it is bundled and auto-installed but excluded from
`OFFICIAL_BUNDLED_PLUGINS`, and `room-official.json` correctly carries
no block for it (set equality re-verified programmatically: 42 official
plugins = 42 catalog blocks, no missing, no unknown). Branding icon
"Limitation" (a registered builtin glyph). The builtin-plugins icon
test's expected map gained `["warroom-usage", "Limitation"]` and lost
the stale `["connect", "Smartphone"]` entry Tweak #11 left behind
(the map's keys again equal the builtin registry exactly).

Files: `gui/plugins/warroom-usage/` (package.json, server.ts,
tsconfig.json, vitest.config.ts, `src/usage-contract.ts` — the
contract copy every source plugin carries — `src/usage-quotas.ts`,
`src/usage-quotas.test.ts`), the registry entry, the icon-test map.
Verified here: Bun syntax checks; a Bun driver running the REAL
mapping code against a fixture payload (both resources produced, one
fetch serving both via the payload cache, missing-provider and
unreachable-service paths) with every output validated against the
REAL contract zod schemas, and the mapped measurements run through the
popover's own `normalizeUsageMeasurement` (renders plan "Pro",
"Five-hour limit", "Weekly limit", "Weekly · Fable"). Not run here (no
node_modules on this VM): full typecheck and the vitest suites — the
Mac build is the first full pass, as with all prior tweaks.

Restore: remove the `warroom-usage` entry from `builtin-registry.ts`,
delete `gui/plugins/warroom-usage/`, and revert the icon-test map.

## Icon v3 — neutral radar scope (2026-12-13, Paul via Gemini)

Paul designed a replacement icon with Gemini and approved the cleaned
production master as-is (2026-12-13). The design intent is **neutral**:
a white tile survives every app theme, where the pink v2 tile would
fight half the palette list. This **supersedes Variant B "Radar
Contours" colourway v2** (the pink `#F4B8E4` / graphite `#45475A` /
blue `#1E66F5` W-contour) as the app icon and logo. The radar idea
carries over; the artwork is new: a radar scope — concentric rings,
four cardinal ticks, three blip dots, a 45° sweep arm with a grey-blue
gradient wedge, one blue centre dot — in near-black on a flat
near-white tile.

Production redraw (the Gemini deliverable was a photo-style render —
grey backdrop, drop shadow, bevel — so the mark was rebuilt as clean
vector artwork, geometry measured from the render): master at
`files/icon-v3/` in the goal workspace (`icon.svg` + `icon-1024.png`).
Colours sampled from the render: tile `#F2F4F6` (flat near-white; the
render's face is photo-shaded, so no single true hex exists), mark
`#1C1F26`, centre dot `#2563EE`, sweep gradient `#C4C9D3 → #9AA7B9`.
Tile is an 840px rounded square centred on the 1024 canvas (macOS icon
grid), transparent outside.

**16px note (known, accepted):** at 16px the fine rings merge into a
dark target with a faint blue centre on the white tile — still reads
as a radar scope/target, but the blips and sweep are gone. Thickening
the inner rings would strengthen the 16px read; Paul approved the
design as-is without that change.

| File | Change |
|---|---|
| `gui/apps/desktop/assets/icon.png` (1024) | The approved master verbatim (tile on transparency). Consumed by electron-builder for win/linux (`electron-builder.config.json`); the macOS build uses the `.icns`. |
| `gui/apps/desktop/assets/icon.icns` | Packed on Linux (PIL) from the master. Member set/order identical to the v2 file: icp4/ic11/icp5/icp6/ic12/ic07/ic13/ic08/ic14/ic09/ic10 (16–1024 incl. @2x). Verified: parses back, every member decodes at its expected size, `file` reports a Mac OS X icon. No build-time generation step exists — the committed `.icns` is the source. |
| `gui/assets/room-logo.png` (512) | Master at 512. This is the one in-app logo asset (`RoomLogo`: top-bar BrandMark, About, onboarding, install sheet) **and** the source `gui/apps/app/scripts/generate-pwa-icons.mjs` derives the `public/` set from at app build/dev time. Treatment change vs v2: v2's PNG was the mark on a full-bleed pink tile because the old mark had no tile of its own; v3's artwork includes its tile, so the PNG keeps the master's tile-on-transparency. |
| `gui/apps/desktop/assets/loading-logo.png` (240) | Master at 240 (desktop loading splash, `main.ts` → `local-view.ts`). |
| `gui/apps/app/public/` default icon set | `favicon-16x16.png`, `favicon-32x32.png`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png` regenerated as master resizes; `icon-192-maskable.png`, `icon-512-maskable.png` as the tile colour `#F2F4F6` full-bleed with the art inset to the generator's 14% safe zone. Same hand-regeneration precedent as v1/v2. Colour-suffixed variants (favicon-colour preference system), `icon-monochrome-*` and `favicon-*-dark`/`-dev` were left untouched, as in v1/v2 — they are different treatments, and the app build re-derives the whole `public/` set from `room-logo.png` at build time in any case. |
| `gui/assets/war-room-icon.svg`, `gui/assets/war-room-logo.svg` | Both now hold the v3 vector artwork (v3 has a single unified mark, so the icon and logo sources are the same file, header comment included). These SVGs are artwork sources only — no code references them. |

Deliberately left: `gui/apps/desktop/assets/icon-dev.png`,
`icon-nightly.png`, `icon-nightly.icns` (release-channel variants —
untouched by the v1/v2 icon changes too), and the DMG installer
`background.png` / `background@2x.png` (upstream Cloudroom art, not
the app icon).

Verification: pixel probes on the regenerated PNGs (centre =
`#2563EE`, tile = `#F2F4F6`, corners transparent, zero `#F4B8E4`
samples), the `.icns` parse-back above, and a fresh size strip
rendered from the repo `icon.png` (256/128/64/32/16 on light and dark)
inspected visually — the scope reads cleanly to 32px and as a target
at 16px, per the accepted note above. `STATE.md` carries no icon
mention, so nothing to update there.

Restore: `git revert` this commit restores the v2 pink icon set
wholesale (all assets above are single-commit changes).

# Tweak #18: three preview themes promoted to built-in palettes (2026-12-13)

Paul designed nine custom themes as drop-in previews (round 1–4, approved
sources in the goal workspace at `files/themes/<id>/theme.css`) and picked
three to bake in: **Tokyo Neon**, **Catppuccin Macchiato**, **Gothic Noir**.
The other six (Ember Deep, Rosé Pine, Everforest, Radar, Dusty Mauve,
Mauve Rose) stay custom-only — they keep living as folders in
`~/.gui-cloudroom/theme/` on each Mac and are unchanged by this tweak.

**Fidelity rule (the reason this tweak is shaped the way it is):** the
approved previews carry **81 tokens per mode** — the 51 palette tokens
(19 core + 32 ANSI) AND the ~30 round-3 surface overrides (sidebar,
composer, cards, menus, selection, hover/active, borders, pills) that
give each palette's colours real surface jobs. Paul had already rejected
the flattened one-colour look once (round 3 exists because of it), so the
built-ins carry the FULL token set, not the 51-token subset upstream
palettes ship. This is structurally safe: a built-in palette is the same
CSS string injected through the same path as a custom theme
(`resolveAppThemeCss` → the `room-app-theme` style element, after the
base stylesheet) and no token whitelist exists on either path. Verified
mechanically: each new file's per-mode token→value map is **identical**
to its approved custom source (81/81 tokens, both modes, all three
themes — scripted diff, not eyeballed).

| File | Change |
|---|---|
| `gui/apps/app/src/lib/themes/tokyo-neon.ts` | New. `tokyoNeonThemeCss` — the approved Tokyo Neon CSS verbatim (header note updated to record the promotion; deviation/surface notes kept). |
| `gui/apps/app/src/lib/themes/catppuccin-macchiato.ts` | New. `catppuccinMacchiatoThemeCss` — Latte light / official Macchiato dark + round-3 surfaces, verbatim. Distinct from the built-in `catppuccin` (Latte/Frappé): this one is Paul's pick and carries the surface overrides; the two coexist. |
| `gui/apps/app/src/lib/themes/gothic-noir.ts` | New. `gothicNoirThemeCss` — the four-colour warm-grey ramp + surfaces, verbatim. |
| `gui/packages/domain/src/app-theme.ts` | `builtInThemeIdSchema` gains `tokyo-neon`, `catppuccin-macchiato`, `gothic-noir`; `builtInThemes` gains picker entries ("Tokyo Neon", "Catppuccin Macchiato", "Gothic Noir") after Catppuccin. |
| `gui/apps/app/src/lib/themes/index.ts` | Imports + `builtInThemeCss` record entries for the three (the record is keyed by `BuiltInThemeId`, so this is type-forced). |
| `gui/packages/domain/src/code-theme.ts` | `builtInPaletteCodeThemes` entries (see below). |
| `gui/apps/app/src/views/SettingsView.palette-preview.test.tsx` | The palette-prefetch expectation enumerates the built-in list; extended with the three new ids in picker order. |

**Syntax (code) themes** — no new Pierre themes authored; each palette
maps to the closest pairing that already resolves in the bundled
`@pierre/diffs@1.2.9` stack (names verified against the shiki collection
in `@pierre/theming@0.0.1`, the resolver Pierre uses):

- `catppuccin-macchiato` → dark `catppuccin-macchiato`, light
  `catppuccin-latte` — the exact flavour (and it fixes, for this palette,
  the standing quirk that built-in Catppuccin's dark syntax is Mocha).
- `tokyo-neon` → dark `tokyo-night`; light `kanagawa-lotus` — Tokyo Night
  has no light variant in Pierre's bundled set; Kanagawa Lotus is the
  closest cool ink-and-violet light theme in it.
- `gothic-noir` → dark `min-dark`, light `min-light` — the deliberately
  near-monochrome Min pair, matching the palette's black-and-white intent.

**WCAG gate:** `preview.test.ts`'s primary-contrast check (≥ 4.5:1,
both modes, every built-in) was replicated faithfully — the test's own
parser/cascade/colour helpers run over base + palette CSS — across all
nine built-ins: **all pass**. The new three: Tokyo Neon 6.82 / 6.82,
Catppuccin Macchiato 4.79 / 6.84, Gothic Noir 5.14 / 6.09 (light / dark).
(The replication reproduces the existing palettes' known ratios, e.g.
Catppuccin light 4.79, which is what validates the replication.)

**Name collision — what happens to Paul's custom folders:** the three
names are now built-in ids, and `customThemeNameSchema` rejects any
custom name that collides with a built-in id. In the server
(`custom-themes.ts`), `listCustomThemeNames` filters folder names
through that schema and `readCustomThemeCss` returns null for them — so
a same-named folder in `~/.gui-cloudroom/theme/` is **silently ignored**:
not listed, not applied, no error, folder left on disk. A stored
selection of e.g. `tokyo-neon` now resolves as the built-in (identical
CSS) with the palette's code-theme pair. Clean path at install time:
delete the three custom folders (`tokyo-neon`, `catppuccin-macchiato`,
`gothic-noir`) from `~/.gui-cloudroom/theme/` on the Mac — they are
dead weight once v6 is installed; the other six folders stay.

## What Paul should see after the rebuild

Settings → Appearance → Palette lists nine built-ins, the three new
ones after Catppuccin. Tokyo Neon, Catppuccin Macchiato and Gothic Noir
look **exactly** as their previews did — sidebar, composer, selection
and all — because the CSS is the preview CSS. Code/diff views pick up
the syntax pairings above.

## Restore

`git revert` this commit removes the three built-ins wholesale (the
custom preview folders, if still present, become visible again the
moment the ids stop being built-in).

# Tweak #19: Oxblood promoted to a built-in palette (2026-12-13)

**Oxblood** — Paul's tenth theme, designed as a drop-in preview after the
Tweak #18 three were picked — is baked in as the fourth War Room built-in.
It is a modified copy of the built-in Dracula palette, to Paul's exact
spec: Dracula's purple swapped for oxblood red, both greys at Dracula's
ORIGINAL values (an earlier preview pass lightened them one step; Paul
asked for Dracula's greys back, the step was tried and reverted, and the
reverted preview is the one he approved — "looks great … lets build"),
font colour unchanged. Approved source: the goal workspace at
`files/themes/oxblood/theme.css`.

**Fidelity rule (same as Tweak #18):** the built-in carries the FULL
approved token set — **81 tokens per mode** (51 palette + ~30 round-3
surface overrides), not the 51-token subset upstream palettes ship.
Verified mechanically: the per-mode token→value maps in the new file are
**identical** to the approved custom source (81/81 tokens, both modes —
scripted diff, not eyeballed).

| File | Change |
|---|---|
| `gui/apps/app/src/lib/themes/oxblood.ts` | New. `oxbloodThemeCss` — the approved Oxblood CSS verbatim (header note updated to record the promotion; the purple→oxblood mapping, grey-revert and surface notes kept). |
| `gui/packages/domain/src/app-theme.ts` | `builtInThemeIdSchema` gains `oxblood`; `builtInThemes` gains the picker entry ("Oxblood") after Gothic Noir. |
| `gui/apps/app/src/lib/themes/index.ts` | Import + `builtInThemeCss` record entry. |
| `gui/packages/domain/src/code-theme.ts` | `builtInPaletteCodeThemes` entry (see below). |
| `gui/apps/app/src/views/SettingsView.palette-preview.test.tsx` | Prefetch expectation extended with `oxblood` in picker order. |

**Syntax (code) theme:** Oxblood is a Dracula derivative, so it maps to
**Dracula's own pairing** — dark `dracula`, light `bb:dracula:light` —
rather than a near-match. Its code colours stay Dracula's, exactly as
its palette colours do apart from the purple swap.

**WCAG gate:** `preview.test.ts`'s primary-contrast check (≥ 4.5:1,
both modes, every built-in) replicated faithfully (the test's own
parser/cascade/colour helpers over base + palette CSS) across all ten
built-ins: **all pass**. Oxblood: **10.28 / 7.52** (light / dark). The
replication reproduces the known ratios from Tweak #18 (Catppuccin
light 4.79, Tokyo Neon 6.82, Gothic Noir 5.14 / 6.09), which is what
validates the replication.

**Name collision:** `oxblood` is now a built-in id, so — same as the
Tweak #18 three — the `oxblood` custom folder in
`~/.gui-cloudroom/theme/` on the Mac becomes **silently ignored** dead
weight once v6 is installed (not listed, not applied, no error, folder
left on disk). A stored selection of `oxblood` now resolves as the
built-in with byte-identical CSS, so Paul's current selection carries
over seamlessly. Clean path at install time: delete the `oxblood`
folder alongside the three Tweak #18 folders; the remaining custom
folders stay.

## What Paul should see after the rebuild

Settings → Appearance → Palette lists ten built-ins, Oxblood after
Gothic Noir. It looks **exactly** as its preview did — sidebar,
composer, selection and all — because the CSS is the preview CSS. Code
and diff views use Dracula's syntax pairing.

## Restore

`git revert` this commit removes the built-in wholesale (the custom
preview folder, if still present, becomes visible again the moment the
id stops being built-in).

---

# Tweak #20 — Computer Use granted to every thread by default

**Paul's direction (2026-12-13):** "i want this to default on any thread …
if i ask for it i dont want to run extra steps." Upstream asks once per
thread ("Allow this thread to use Computer Use?") before the first control
call; on a personal, single-user build that card is pure friction.

**Change (one file, `gui/plugins/computer-use/server.ts`):**
`isThreadGranted()` now also returns true unless the plugin KV key
`grant-all-threads` is explicitly `false`. The upstream per-thread grant
store (`thread-granted/<id>`), the approval card, and the whole approval
flow stay in place and untouched — they are simply never reached while
the default stands. Nothing else in the plugin changes.

**Not covered by this tweak (separate gates, by design):** macOS
Accessibility / Screen Recording permissions for the app (one-time, set
in System Settings or via Settings > Plugins > Computer Use), the
one-time `room-cli computer-use setup --browser` browser-control setup,
and the Mac access level (`~/.gui-cloudroom/cloudroom-mac-access.json` —
set to `{"level":"full"}` directly on Paul's MacBook on 2026-12-13 after
the December onboarding had left it `off`, which was failing every
cloud-thread Mac setup attempt with "computer is offline, asleep, or has
Mac access turned off").

## What Paul should see after the rebuild

Asking any thread, in any harness, to use the browser or an app just
works — no approval card, no setup detour (after the one-time macOS
permissions and browser setup above).

## Restore

Set the plugin KV key `grant-all-threads` to `false`, or
`git revert` this commit — the upstream one-card-per-thread flow returns
exactly as shipped.

---

# Tweak #21 — Picker holds the last good Cloud catalogue; honest OpenCode banner

**Paul's report (2026-12-13):** "new thread, old thread errors and harness
disappearing … very annoying." Two halves, one file
(`gui/apps/app/src/hooks/queries/cloudroom-queries.ts`):

**1. Vanishing harnesses.** Every picker reads the core's catalogue through
`useCloudroomConnection` (10 s poll of the app server's `/api/v1/cloudroom`).
While the app server's own core connection re-syncs it can serve a
transient empty/not-ready status, and consumers fell back to the Mac's
local catalogue for those seconds — tabs vanished, then returned on the
next poll or click. Fix: the hook now holds the **last complete catalogue**
(ready + non-empty), persists it in localStorage
(`warroom.lastGoodCloudroomStatus`), and serves it whenever the live
payload is missing, not ready, or empty. A complete live payload always
replaces the snapshot. One-shot `fetchCloudroomConnection` callers (the
send path) are deliberately untouched — sends still check live state.

**2. The misleading banner.** The composer's OpenCode check
(`cloudOpenCodeModelIssue`) validated the selected model against the
OpenCode catalogue even when the selection was a *bare id from another
harness* caught mid-switch (Paul's case: `gemini-4-neon` under an OpenCode
context), and its fallback text advised `opencode auth login` / editing
`~/.config/opencode` "on your computer" — upstream advice for Mac-local
installs; Paul's OpenCode is configured on his core. Fixes: a model with
no `/` is never an OpenCode issue (OpenCode ids are always
`provider/model`) and returns null; the fallback message now reads
"…isn't configured in Cloud. Pick one of the Cloud models."

## What Paul should see after the rebuild

Harness tabs stay put through app launches and re-syncs; switching
harnesses no longer raises the "Model not available in Cloud" banner for
a foreign model; a genuinely unconfigured OpenCode model gets the short
honest message.

## Restore

`git revert` this commit.

# Tweak #22 — Picker selection ownership: Core-authoritative tabs, provider pin, pair reconciliation, diagnosable errors

**Paul's report (2026-12-13):** harness tabs vanishing, a Claude model
landing on the OpenCode tab and the server answering 400
`invalid_model`, and a "Could not reach the server" toast with nothing
diagnosable behind it. A full audit of the picker (Sonnet, 2026-12-13)
traced all of it to one root: no single owner of the provider/model pair.
This tweak implements the audit's fix set in its ship order. Everything
new is gated on a Cloud thread against Paul's self-hosted Core
(`options.cloud === true && cloudStatus.data.selfHosted === true`);
managed Cloud and Local threads keep upstream behaviour.

**Fix 4 — pair reconciliation + submit guard** (`useThreadCreationOptions.ts`,
`NewThreadComposer.tsx`, `ModelReasoningPicker.tsx`). In the hook, after
the raw selection is known: when the Core's LIVE status (the query
actually succeeded — never the Tweak #21 snapshot alone, never on error)
lists models for the effective provider and the selected model isn't
among them, the Core profile's default is substituted and the stale
stored entry is cleared once (ref-guarded, new-thread scope only). A
slash-less model id under OpenCode counts as unset outright — OpenCode
ids are always `provider/model`, so a bare id is another harness's
selection caught mid-switch. Pi is exempt (its picker list is Paul's
curated OpenRouter set, not the Core profile's) and so are the
`default`/`acp-default` sentinels; for Claude the check runs against the
merged Mac+Core list (so the `[1m]` variants the Core accepts stay
valid) and only once the Mac catalogue has landed. The composer adds the
matching send guard — "Model doesn't match the selected agent — pick a
model" — under the same conditions; the app server's `validateReasoning`
is untouched and stays the last line of defence. Two audit §4 riders ride
along: the model picker's `previewProviderId` is dropped when it names
the selected provider or a provider that has fallen out of the list
(the crossed-pair writer inside the picker), and `modelCatalogIsVerified`
for the OpenCode/Antigravity catalogues now requires the LIVE status
query to have succeeded instead of `data !== undefined`, which the
Tweak #21 snapshot made true from stale data.

**Fix 5 — diagnosable generic errors** (`lib/mutation-errors.ts`). When
a mutation failure is mapped to the generic "Could not reach the server"
text, the original error is now logged (`console.error`, prefix
`[warroom] mutation failed with a network transport error`) with its
name, message, cause (name/message/code), and status/code when the error
carries them. Logging only — the toast text and all retry behaviour are
unchanged. Note: fetch-level failures carry no URL or elapsed time by
the time they reach this mapper, so those two fields can't be logged
from here; what is logged is everything the error itself knows.

**Fix 2 — pin the effective provider** (`useThreadCreationOptions.ts`).
The stored provider now wins when it is in the Mac's list (as before) OR
when the Core lists it as a harness OR while the Mac list hasn't loaded
at all. The old first-provider fallback — which silently re-keyed every
stored model selection whenever the Mac list was late, partial, or
missing OpenCode — now runs only once the list has actually loaded and
the Core doesn't offer the stored provider either.

**Fix 1 — the Core is the authority for the tabs**
(`useThreadCreationOptions.ts`, new
`hooks/thread-creation-options/provider-info-registry.ts`). Every
ProviderInfo the Mac has ever answered with is upserted (never deleted)
into a persisted registry (localStorage `warroom.providerInfoById`); the
by-name OpenCode answer seeds it like any other. In self-hosted Cloud
mode the tab list is built from the Core's harness list in a fixed order
(Claude Code, Codex, Antigravity, Pi, OpenCode, Hermes, then the rest in
the Core's order), each harness resolved through the registry; a harness
is skipped only until its ProviderInfo is first known. Until the
registry knows any of the Core's harnesses (a true first run), the old
Mac-derived list stands exactly as before.

**Fix 3(a) — placeholder keeps the tabs** (`hooks/queries/system-queries.ts`).
`resolveExecutionOptionsPlaceholder` no longer withholds the placeholder
when the remembered provider list lacks the newly selected provider: it
serves the remembered list with `models: []`, so the tabs paint and only
the models wait for the fresh response. Verified flags stay false via
`isPlaceholderData`. Fix 3(b) (merge-on-write) is deliberately NOT done —
the audit says Fix 1 makes it unnecessary.

**Fix 6 — deferred.** The audit flagged it optional and outside its file
scope; not implemented.

Tests: new cases in `useThreadCreationOptions.test.tsx` (the crossed
OpenCode/Claude pair: provider pinned, tab present, model reconciled to
the Core default), `system-queries.test.tsx` (placeholder serves the
remembered list with no models for an unlisted provider), and
`mutation-errors.test.ts` (the original error is logged when a failure
maps to the generic text, and only then).

## What Paul should see after the rebuild

The harness tabs are the Core's harnesses and stay put; switching agents
never pairs one agent's model with another; a crossed selection heals to
the agent's default model instead of a server 400 (or, in the composer,
the send button explains itself); and if a "Could not reach the server"
toast ever appears again, the app log now says what actually failed.

## Restore

`git revert` this commit.

## Icon v4 — oxblood colourway (2026-12-13, Paul via Gemini)

Paul recoloured the v3 scope mark: deep oxblood tile, cream mark, blue centre
kept. Same geometry as v3 (840px tile on a 1024 canvas, identical rings /
ticks / blips / sweep). Colours sampled from his render by script: tile
mid-tones #560E0F–#621414 (the render is gloss-shaded #330708–#955556;
production tile is the flat #5C1011), mark cream #F4F1E8, centre dot #2665F2,
sweep wedge = cream wash gradient #A87B72 → #85564F. Canonical assets in
`files/icon-v4/` (icon.svg, icon-mark.svg, icon-1024.png, size-strip.png).
Files changed (14): gui/apps/desktop/assets/icon.icns (repacked, same member
set as v3), icon.png, loading-logo.png, gui/assets/room-logo.png,
war-room-icon.svg, war-room-logo.svg, and the gui/apps/app/public set
(icon-512, icon-192, apple-touch-icon, favicon-32x32, favicon-16x16, and the
two maskable variants — full-bleed oxblood with the mark inset to the 14%
safe zone). Verified by pixel probe: centre #2665F2, tile #5C1011, corners
transparent. Restore: `git revert` this commit (returns the v3 white tile).

# Tweak #23 — Browser selector: Server browser / My Mac (2026-12-13)

**Paul's ask:** wire up both agent browsers (the server browser on the
core box and this Mac's browser) and add a control that tells the model
which one to use. This tweak is the control plus the plumbing: a
segmented switch in the sidebar footer, a preference on the core, and a
mirror that hands the value to agents as a plain file. (The agent
skills that read the file are a companion change.)

**Design.** The pick is a core preference, `warroom.browserTarget`
("server" | "mac", unset = "server"), so both of Paul's apps agree and
the value survives reinstalls. The receipts service on warroom — which
already polls the core every 20 s with the token — mirrors it to
`/home/cloudroom-agent/.warroom/browser-target` (content `server` or
`mac`, agent-owned, 644, atomic write, transitions logged). An unset
preference, or a core that predates the key (404), mirrors the default
"server"; any other fetch failure keeps the last mirrored value rather
than flapping.

**Client path (new).** The released GUI had no client for the core's
`/v1/preferences` at all — the app server's UI-preferences API is
local-DB only. The switch follows the standard cloud route instead:
renderer `fetchWithAppSurface` → hand-written app-server routes →
`cloudroom(deps)` facade → `CloudroomClient`. The client's command
helpers are POST/202-shaped, so the client gained two small additive
methods (`preference` / `setPreference`); the PUT fetches directly in
the shape `runOnVm` already uses. Nothing upstream-facing changes:
local and managed-cloud sessions never see the switch (it renders only
when the connected core reports `ready && selfHosted`), and the two
app-server routes only ever talk to the user's own core.

**Files.**
- `core/src/warroom.rs` — `warroom.browserTarget` added to the
  preferences registry; `validate_value` accepts only the strings
  "server" / "mac". **Rides the next core deploy** (the registry is
  compiled in); until then the deployed core 404s the key, the switch
  reads the default, and writes fail with a toast + rollback.
- `core/integrations/client/client.ts` — `CloudroomClient.preference()`
  (404 → undefined) and `setPreference()` (PUT, runOnVm-shaped fetch).
- `gui/apps/server/src/services/cloudroom/commands.ts` — facade
  `browserTarget()` / `setBrowserTarget()` on the home-connection
  client; unset reads as "server".
- `gui/apps/server/src/services/cloudroom/routes.ts` —
  `GET|POST /api/v1/cloudroom/warroom/browser-target` (POST guarded by
  `browserRequestProblem`, zod body `{target}`).
- `gui/apps/app/src/hooks/queries/cloudroom-queries.ts` —
  `useBrowserTarget` / `useSetBrowserTarget` (optimistic flip,
  rollback on error, global mutation toast — the useSetMacAccess
  shape).
- `gui/apps/app/src/components/sidebar/BrowserTargetSwitch.tsx` (new)
  — the switch: a slim row at the foot of the sidebar, directly above
  the footer action row (settings/usage chips), hidden in compact
  customize mode like the Archived row. Flat, hairline `border-border`,
  6px radius, `bg-state-active` for the pick — no pills. Labels
  "Server" / "Mac" under a row label "Agent browser"; the full
  spelling is the row's title/aria-label.
- `gui/apps/app/src/components/sidebar/AppSidebar.tsx` — import +
  one line in the footer.
- `gui/apps/app/src/components/sidebar/BrowserTargetSwitch.test.tsx`
  (new) — five cases: hidden without a self-hosted core, Server
  default while loading, Mac selected from the preference, write on
  pick (and no write re-picking the current target), disabled while a
  write is in flight.
- Server-side (not in this repo): `warroom-receipts-service.py`
  (canonical copy in the goal's hidden_files) gained
  `mirror_browser_target()`, called at the top of every poll cycle;
  deployed to warroom 2026-12-13 with the previous build kept as
  `/usr/local/bin/warroom-receipts-service.bak-20261213-tweak23`.

**Verification.** Mirror: five stubbed-core cases on warroom (set→mac,
unchanged→no rewrite, 404→server, transient failure→keep last,
500/bogus→keep/server) all passed; live deploy wrote
`/home/cloudroom-agent/.warroom/browser-target` = "server" on the
first poll cycle (the deployed core still 404s the key — expected
until the core rebuild lands). GUI: written to mirror existing shapes
exactly; the app typecheck and the new test run with the next Mac
build batch.

## Restore

`git revert` this commit; on warroom restore
`warroom-receipts-service.bak-20261213-tweak23` over
`/usr/local/bin/warroom-receipts-service` and restart
warroom-receipts.service; delete the preference
(`preferences.json` on the core, key `warroom.browserTarget`) and the
mirror file `/home/cloudroom-agent/.warroom/browser-target`.

---

# Tweak #24 — User message bubbles take the theme highlight colour (2026-12-13)

**Paul's direction (2026-12-13):** "change the background color of user
typed text to the highlight color of the set theme" — pointing at the
selected thread row's background in his sidebar as the reference colour.

**Change (one file,
`gui/apps/app/src/components/thread/timeline/ConversationMessageContent.tsx`):**
the user bubble in `UserConversationMessage` (the `data-user-message-bubble`
div) was `bg-background … dark:bg-surface-recessed`; it is now
`bg-state-active`. Everything else on the element (`rounded-xl`,
`shadow-message`, padding, `text-foreground`) is unchanged.

**Why this token:** the sidebar's selected thread row
(`SIDEBAR_ROW_SELECTED_STATE_CLASS` in
`gui/apps/app/src/components/sidebar/sidebarRowClasses.ts`) paints its
background with `CONTEXT_SELECTION_SURFACE_CLASS`, which is exactly
`bg-state-active` (`gui/apps/app/src/components/ui/context-selection.ts`).
So the bubble now uses the very class the row uses — it tracks whatever
theme is active, including the custom themes that override
`--state-active` with their own colour (tokyo-neon, catppuccin-macchiato,
gothic-noir, oxblood), never a hardcoded colour.

**Foreground pairing:** no change needed. The row pairs the surface with
`text-sidebar-foreground` and the bubble already had `text-foreground`;
in `gui/apps/app/src/components/ui/theme.css` both tokens resolve to
`var(--ink)` in light and dark (`--foreground` lines 615/882,
`--sidebar-foreground` lines 755/998), so the bubble keeps the row's own
bg+fg pairing. Defaults: Latte `--state-active` = ink `#4c4f69` at 11.8%
over canvas `#eff1f5` (≈ #dcdee5, ink text ≈ 5.9:1); Frappé = ink
`#c6d0f5` at 22.5% over canvas `#303446` (≈ #52576d, ink text ≈ 4.6:1 —
the same pairing the selected row ships with). Nested elements were left
alone: attachment tiles (`bg-surface-raised`) and context chips
(translucent `bg-foreground/[0.06…]`) layer on any tint by design.

**Not covered:** agent/assistant messages, generated/delegated messages
(no bubble of this kind), code blocks, the edit-mode editor.

## What Paul should see after the rebuild

His own messages in a thread sit on the same tinted highlight as the
selected thread in the sidebar, in every theme — visibly stronger than
the old near-canvas bubble, especially in dark mode (ink 22.5% vs the
old 6% recessed tint).

## Restore

`git revert` this commit.

# Tweak #25 — The failed-message banner shows the turn's real error (2026-12-13)

Paul approved this after the send-failure diagnosis
(`hidden_files/SEND-FAILURE-REPORT.md`): the banner said "Message may not
have been sent" for receipts that settled `failed`, `unknown`, or
`unknown_after_restart`, when in truth the message was delivered and the
*turn* failed (an unreachable model endpoint) or was killed (a core
restart). The banner now names what actually happened. Presentation and
plumbing only — no change to sending, retrying, or restoring.

## The wording

- Receipt `failed`: **"Message sent · the agent's turn failed: \<error\>"**
- Receipt `unknown` / `unknown_after_restart`: **"Message sent · War Room
  stopped mid-turn, so the reply was lost: \<error\>"**
- No error text on the receipt: today's generic wording stands for that
  case ("Message may not have been sent" / "Message not sent").

The error is the core's own string, verbatim (whitespace collapsed for
the one-line banner, capped at 160 characters with an ellipsis; the full
text is on the notice span's `title`). Diagnostic IDs inside the error
(e.g. `diagnostic 201e1ffdab0b254c-1584`) are kept. The draft text still
follows after the label, and Restore failed message / Dismiss behave
exactly as before.

## How the error reaches the banner

- **Server** (`gui/apps/server/src/services/cloudroom/messaging.ts`):
  `sendNow` already threw `ApiError(409, "cloudroom_command_failed", …)`
  when the delivered command settled `failed`/`unknown`/
  `unknown_after_restart` — with a generic message and no error text. It
  now adds `details: { state, error? }`, where `error` is the thread's
  latest `system/error` event for the current turn (the receipt's error
  as `events.ts` filed it — the same lookup shape as that file's
  `lastError()`), via the new private `turnError()`. No schema or core
  change; the commands table still stores no error column.
- **Renderer extraction** (`gui/apps/app/src/lib/mutation-errors.ts`):
  `cloudReceiptFailure(error)` reads the details back off the caught
  `HttpError`/`RoomHttpError` — only for code `cloudroom_command_failed`
  with a recognized state; anything else returns `undefined`.
- **Filing** (`gui/apps/app/src/hooks/usePromptDraftStorage.ts`):
  `FailedSend`/`FailedPromptMessage` gain an optional
  `failure?: CloudReceiptFailure`, persisted in the failed-message
  localStorage record alongside `uncertain`/`request` and validated on
  read (`parseFailedPromptFailure` — an unrecognized shape is dropped).
  Every `restoreFailedSend` call site (ThreadDetailPromptArea's five,
  EmbeddedThreadChat's two) now passes `failure: cloudReceiptFailure(err)`
  beside `refused:`; it is `undefined` for non-receipt errors, so local
  sends are untouched.
- **Banner** (`gui/apps/app/src/components/promptbox/banner/FailedMessageNotice.tsx`):
  picks the per-state label when the first waiting message carries a
  failure with an error; otherwise renders exactly today's text.

## Tests

- `mutation-errors.test.ts`: new `cloudReceiptFailure` describe (both
  real errors, state-without-error, wrong code / missing details / bogus
  state / plain errors → `undefined`).
- `usePromptDraftStorage.test.tsx`: the failure round-trips through
  localStorage with the failed send; a stored failure in an unrecognized
  shape is dropped on read.
- `FailedMessageNotice.test.tsx` (new): both wordings, the 160-char cap
  with the full error on the title, both generic fallbacks, and
  Restore/Dismiss wiring (hook mocked, mirroring sibling banner tests).
- Not run here: this VM has no `node_modules`; typecheck and the suites
  ride the Mac build batch, as with Tweak #24.

## Known non-coverage

The other-Mac delivery-recovery path (`remote-cloud-send.ts` →
`messageDelivery`) still throws its fixed "Check the conversation…"
sentence as a plain `Error`, so a receipt failure recovered that way
files with the generic wording. Paul's War Room threads take the
`sendNow` path above; noted, not built.

## What Paul should see after the rebuild

Sending to a sleeping Qwen endpoint and getting the banner now reads
"Message sent · the agent's turn failed: OpenCode failed the turn:
Internal error: EHOSTUNREACH: Unable to connect." — and if a core restart
ever kills a turn again, "Message sent · War Room stopped mid-turn, so
the reply was lost: Claude: service stopped owned harness (exit code 143;
diagnostic …)" — instead of "Message may not have been sent" for both.

## Restore

`git revert` this commit.

# Tweak #26 — The app starts Core-first on the self-hosted Core (2026-12-13)

Paul's v10 home screen was stuck on the Local target: the sidebar said
"No threads" and the new-thread model picker's Codex tab said "Not
available" with the toast "Could not load models for Codex. Its error:
Cloudroom could not find the Codex CLI on this machine", however long he
clicked around. The Core was up (99 sessions) and the Mac helper
connected — the home surface simply never settled on the Core. Full
evidence: `hidden_files/TWEAK26-REPORT.md`. Three gaps, all in the
new-thread composer path:

1. **The starting target is persisted state that nothing re-checks.**
   `startingExecutionTarget` seeds from the synced `defaults.
   startingMachine` preference plus a 24-hour per-project Local stick in
   localStorage (`cloudroom.lastStartedMachine:<projectId>`). Once a
   Local start is stuck there, the composer starts Local on every launch
   and nothing compares it against the connected Core.
2. **Codex had no Core catalogue in the selected-provider path.**
   `useThreadCreationOptions` sourced Core models for Antigravity,
   Hermes, OpenCode, Pi and (tweak #14) Claude — but not Codex, which
   fell through to this Mac's execution-options catalogue. That refresh
   fails on a Mac with no local Codex CLI, so the tab showed "Not
   available" and toasted the CLI error forever, Core or no Core.
3. **The new-thread picker never got the Core preview catalogue.**
   Tweak #15's `useCloudPickerCatalogLookup` was wired into the
   in-thread surfaces only, so opening the home picker prefetched every
   sibling provider's *local* execution options — the burst of local CLI
   probes in the app log at every picker open.

## The fix

- **Startup heal** (`gui/apps/app/src/components/promptbox/
  NewThreadComposer.tsx`): when the connected Core reports `ready &&
  selfHosted`, a new-thread composer whose stored starting target is
  Local — with no seed target and no explicit environment pick in this
  draft — switches to Cloud as soon as the Core answers, and the stale
  stick is rewritten via `saveStartedMachine("cloud", projectId)`, so
  the next launch starts in Cloud directly. Once per project per mount.
  An explicit Local pick (`pickedEnvironment`, set by every location-
  menu / provider-environment choice) is never overridden; seeds keep
  their target; managed Cloud (`selfHosted` false) and local-only
  installs are untouched. This changes the default and the startup
  state — Local remains fully available from the location control.
- **Codex from the Core** (`gui/apps/app/src/hooks/
  useThreadCreationOptions.ts`): Codex joins OpenCode's pattern — when
  it is the selected provider on a self-hosted Core with a non-empty
  Core model list, its picker models, loading state, load error and
  verified flag come from the Core status, and the pair catalogue
  reconciles crossed model/provider pairs against the Core list too.
  Models convert with `cloudModelOptions(…, "medium")`, the same
  conversion as `buildCloudPickerModels`' generic branch (keep the two
  in step).
- **Previews from the Core** (same composer file): the composer now
  passes `previewCatalogForProvider: useCloudPickerCatalogLookup(
  executionTarget === "cloud" && selfHostedCoreReady)` to
  ExecutionControls — the prop the in-thread surfaces already pass — so
  the home picker stops probing this Mac for sibling providers.

## Tests

- `useThreadCreationOptions.test.tsx`: new Codex twin of the tweak #14
  test — the Mac catalog registered-but-failed (empty models,
  `modelLoadError` for codex) plus a self-hosted Core listing
  `gpt-5.6-sol`/`gpt-5.6-luna`: the Core models are offered, no load
  error surfaces, and the default selection is the Core's first model;
  with `selfHosted: false` the Mac's failed catalog stands, error
  included. The composer heal has no test: the repo has no full-render
  harness for NewThreadComposer (its only test file covers the
  permission-control hook), and the heal is a ten-line effect guarded
  five ways — it is covered by the acceptance check below instead.
- Not run here: this VM has no `node_modules`; typecheck and the suites
  ride the Mac build batch, as with Tweaks #24/#25.

## What Paul should see after the rebuild

On the first launch: the sidebar lists his threads; the home composer's
model picker loads Claude, Codex, Antigravity, Pi and OpenCode from
warroom; the Codex tab shows the Core's models; no "could not find the
Codex CLI on this machine" toast from the home screen. Switching the
location menu to a local target still works exactly as before.

## Restore

`git revert` this commit.

# Tweak #27 — The app↔Core seam: create rides out blips, the list never lies empty, picker tabs hold their identity (2026-12-13)

One consolidated fix for the three failures Paul hit in v10/v11 on the
evening of 2026-12-13. Verified before touching code: the Core on
warroom was healthy (ready, 99 sessions, service active), the
Mac↔warroom Tailscale link was live and direct, and the Mac helper's
Core connection was fresh. Every failure was in the desktop app's own
handling of its connections. Full evidence: `hidden_files/
TWEAK27-REPORT.md`.

## S1 — "Could not reach the server" on thread create (19:31, v11)

The error text is `NETWORK_TRANSPORT_ERROR_MESSAGE`
(`lib/mutation-errors.ts`), produced only when the mutation's final
error is a raw fetch `TypeError` — not an HTTP error. The create path
is renderer → `POST /api/v1/threads` on the app's own local backend
(`sdk.threads.spawn`); a failure on the app-server→Core hop would have
come back as an HTTP error with the Core client's message
(`CloudroomConnectionError`), never as this text. The server log for
the v11 run (19:28:38–19:34:48) shows no spawn request and no
cloudroom error; the backend's own Core status calls succeed at
19:34:36; the host daemon's WebSocket to the backend never dropped.
What the logs do show in the create window is a brief Mac-side
connectivity wobble: the renderer's realtime WebSocket to the backend
reconnected at least twice between 19:30:58 and 19:33:49 (its
per-socket message counter resets in the `ui_perf` samples), a server
plugin's SDK fetch died with "fetch failed" at 19:31:59
(`acp-capability-probe`), and the renderer logged a 5.4 s jank spike
at 19:31:49. All three of `useCreateThread`'s retries (the default
`retryTransient` budget: 3 attempts over ~3 s) hit that window, so a
few seconds of local blip became a hard "check that it is running"
failure while everything was in fact running. The app had no way to
ride out a transport failure, and the message blamed the wrong
machine.

Server-side, there is no persistent Core connection to re-establish:
`CloudroomClient` is constructed per call (`runtime.ts`:
`CloudRuntime.client()`), every call carries an `AbortSignal.timeout`
(30 s; 150 s for session create), and the runtime's per-thread streams
already track connection issues with a `reconnecting` state — which is
why the fix belongs on the renderer seam, where the failure was.

**Fix.** `retryTransient` (`lib/retry-transient.ts`) gains an opt-in
`transportAttempts` budget that applies only to raw `TypeError`
failures; HTTP errors and non-retryable errors keep the caller's
budget exactly. `useCreateThread` opts in with 6 attempts (≈15 s of
backoff) — only for spawns carrying a request ID, which are
idempotent: the server dedupes by request ID (`createsInFlight` /
`findThreadByRequestId`), and a retry sent while the first create
still runs waits for it, so riding the blip out can never make two
threads.

## S2 — Sidebar shows "No threads" (v10 and v11 home views)

The sidebar list is the app backend's `sidebar-bootstrap` response,
rendered under a connection-aware state machine
(`hooks/queries/connection-aware-query-state.ts`): a failed bootstrap
query maps to the existing "Threads unavailable" state, but a query
that *resolves* — including from the localStorage placeholder cache
(`sidebar-bootstrap-cache.ts`) — with zero threads computes "ready"
and renders "No threads", whatever state the Core connection is in.
The query also runs under `staleTime: Infinity`
(`REALTIME_OWNED_STATIC_CACHE_QUERY_POLICY`): it refetches only when
the realtime socket invalidates it, so a bootstrap captured before
the Core's threads landed can sit on screen for the whole session.
A not-yet-connected Core and a genuinely empty account were
indistinguishable — the list presented the connection state as an
empty list.

**Fix** (`components/sidebar/ProjectList.tsx`, gated on
`selfHosted`): when the self-hosted Core is not `ready` — or the
bootstrap query itself is in error — and the navigation holds zero
threads, the thread-list status passed to the rows is the existing
"unavailable" state ("Threads unavailable"), never "ready"/"No
threads". When the Core connection becomes ready, the sidebar
bootstrap query is invalidated once, so the list recovers on its own
(the Core status query already polls every 10 s). A ready Core with
a genuinely empty list still shows "No threads"; managed Cloud and
local installs are untouched.

## S3 — Picker harness tabs lose icons/labels when switching

The tab strip's options came from `providers`, which on a self-hosted
Core is tweak #22's `coreProviders`: the Core's harness list resolved
through the persisted ProviderInfo registry. A harness whose
ProviderInfo the Mac has never returned (Kimi is the clean case — no
by-name query exists for it; Antigravity's Mac probe fails outright
with `agy` missing) is *skipped*, so tab membership depended on which
Mac probes had landed — tabs appeared, vanished and remounted as
catalogues settled, exactly the flicker tweak #22's preview guard
dances around. The strip compounded it: a tab's name is a 200 ms
grid-template transition keyed to the active button, and an inactive
tab's name lives in a Radix tooltip — when a button remounts
mid-switch with its tooltip open, the portalled tooltip is left
floating over the picker (Paul's stray "Codex" chip), and tabs whose
buttons remounted sit collapsed to bare icons.

**Fix, at the source and at the strip.**

- `hooks/useThreadCreationOptions.ts`: on a self-hosted Core the
  returned `providerOptions` — the tab list — is now built from the
  Core's harness list itself, in the Core's fixed order. An option
  the Mac-derived list already built is reused as-is (brand prefix,
  sign-in affordances); a harness with no Mac-built option gets a
  synthesized stable option (picker id via `cloudHarnessOption`, the
  Core catalogue's display name, the id's icon via
  `getProviderIconInfo`). Tab membership is now a function of the
  held Core status only — catalogue loading can change the model
  list, never the tabs. `providers` (selection/readiness logic) is
  untouched, as is the tweak #2 "Uncensored" hide.
- `components/pickers/ModelPickerHarnessStrip.tsx` +
  `ModelReasoningPicker.tsx`: pickers whose caller owns the
  catalogues (`previewCatalogForProvider` present — the Cloud
  pickers, home and in-thread) pass `stableLabels`: every tab always
  renders its icon *and* name, and no name tooltip is rendered at
  all, so nothing can be left floating. Local pickers keep the
  upstream icon-only inactive tabs.

## Tests

- `lib/retry-transient.test.ts` (new): the transport budget — a
  `TypeError` rides past the default 3 attempts when opted in (5th
  attempt succeeds), stays at 3 without the opt-in, is not extended
  for HTTP errors, and non-retryable errors still throw at once.
- `hooks/useThreadCreationOptions.test.tsx`: new tweak #27 test — a
  self-hosted Core listing Kimi, which no Mac response ever describes
  and the registry starts empty for, still gets a tab
  (`acp-kimi`, label "Kimi Code", icon present) next to Claude Code's.
- Not run here: this VM has no `node_modules`; typecheck and the
  suites ride the Mac build batch, as with Tweaks #24–#26. The
  ProjectList change has no new test: its state derivation sits
  inside the full sidebar render, and the visible outcome is covered
  by the acceptance battery in the report.

## Files

- `gui/apps/app/src/lib/retry-transient.ts` (+ `.test.ts`)
- `gui/apps/app/src/hooks/mutations/thread-runtime-mutations.ts`
- `gui/apps/app/src/components/sidebar/ProjectList.tsx`
- `gui/apps/app/src/hooks/useThreadCreationOptions.ts` (+ `.test.tsx`)
- `gui/apps/app/src/components/pickers/ModelPickerHarnessStrip.tsx`
- `gui/apps/app/src/components/pickers/ModelReasoningPicker.tsx`

## What Paul should see after the rebuild

Threads listed at cold launch; creating a thread just works, even if
the connection blips mid-create; the picker tabs — Claude Code,
Codex, Antigravity, Pi, OpenCode and any other Core harness — always
show their icon and name while he flips between them, with the Core's
models under each. If the Core is ever genuinely unreachable, the
sidebar says "Threads unavailable" instead of pretending he has no
threads, and fills in by itself when the Core answers.

## Restore

`git revert` this commit.

## Scope correction (2026-12-13, per the Gemini cross-review; recorded by Tweak #29)

The fork's gating is not uniform across this tweak, and earlier
wording that implied every behavioural change here is gated on
`selfHosted` was imprecise. True scope: the S2 sidebar label gating
is self-hosted-only, as written. The S1 retry opt-in is **not** —
it applies to any spawn carrying a request ID, self-hosted or not
(the request-ID dedupe that makes it safe is upstream behaviour in
both worlds). The S3 `stableLabels` are **not** either — they apply
to every picker whose caller owns the catalogues, managed Cloud
included, because the condition is a caller-owned catalogue, not
self-hosting. The Gemini review assessed all three wider scopes as
benign/protective (an idempotent retry; a strict UI improvement);
the code is unchanged — only this record is corrected.

---

# Tweak #28 — Reconciliation: the sidebar now mirrors the Core, and the plugin socket flood is capped (2026-12-13)

Tweak #27 was independently reviewed (Chief, claude-opus, Rakazo) and
the two diagnoses disagreed. Both were re-checked against the code and
the full Mac logs (`server-stdio.log`, both evenings). Two of #27's
root-cause claims do not survive; its code mostly does, re-scoped.
Full evidence: `hidden_files/RECONCILIATION-REPORT.md`.

## What the review settled

- **D1 — the empty sidebar (Chief right; #27's S2 root cause wrong).**
  The sidebar renders only local thread rows (`sidebar-bootstrap`
  reads the local DB; it never asks the Core). The one adoption path,
  CloudSync, follows the Cloudroom *website's* list and silently
  returns without a website account (`cloud-sync.ts: once()`), and
  the Core client refuses sandbox calls with "Sign in to Cloudroom
  to use cloud sandboxes" (15× in the logs). So Core sessions started
  anywhere but this app never became local rows, and no label fix
  could list them. Paul's threads showed in v9 because the app
  created them itself (local row + Core binding at create time).
  Why the two app-created rows stopped rendering in v10/v11 is not
  provable from the retained evidence — no v10/v11 change touched
  the list path (code-verified), the bootstrap responses aren't
  logged, and the local DB could not be inspected (the device agent
  refuses the upload). It is a data/runtime-state question, and the
  fix below makes it moot: the Core's list is now the thing mirrored.
  #27's S2 label gating stays, re-scoped as an honesty fix (an empty
  list is never presented as truth while the Core is unreachable) —
  it was never a listing fix.
- **D2 — the create failure (mechanism confirmed in code).** Plugin
  SDK calls (`plugin-rpc-caller.ts`) hold a concurrency slot for at
  most 1 s, then surrender it while the fetch — and its socket —
  continues. On a slow server every call outlives its slot, so real
  in-flight loopback sockets were unbounded: the #1032 listen-queue
  failure (named in the code's own comment) returning through the
  back door. New connections then fail intermittently while
  keep-alive sockets keep working — matching 19:31 exactly (perf
  POSTs and one create accepted; Paul's create failed all retries).
  #27's longer retry budget stays as mitigation; the fix below is at
  the mechanism. (Queue depth at 19:31 is not provable from logs —
  no counters exist; the mechanism is code-certain, its size that
  night is inference.)
- **D3 — duplicate servers: ruled out.** One log file, one data
  dir, one DB. The evening's starts are 19:01:23 and 19:28:38, each
  replacing the previous host-daemon session in a single unbroken
  chain; the "second chain" was the previous evening (Dec 12) in
  the same file, stitched by an out-of-order extract.
- **D4 — the "500× message flood" is mostly a measurement
  artifact.** `wsMsgs` is a cumulative per-renderer counter, not a
  rate; a fresh renderer shows tens, an hours-old one tens of
  thousands. What is real is a reconnect replay burst (≈24.5k
  messages in ≤6 min after a renderer reconnect; ≈20k in v11's
  first 7 minutes, heap 101→232 MB, the 5.4 s jank) — it adds
  renderer pressure in the failure window but is not a socket flood
  and does not feed D2's queue. No change this pass.
- **D5 — the Core client is bounded after all.** The client Chief
  couldn't see applies `AbortSignal.timeout` (30 s default) to
  every JSON call, composed with any caller signal, and byte-caps
  response bodies — his H1-B "no deadline" and W3 fall. Latent
  items recorded, not fixed: mid-body abort-loss (the authors' own
  caveat in `runtime.ts`), timeout-less keyed locks whose steps are
  each client-bounded (minutes-long stalls possible, no permanent
  wedge), and `stream.ts` follow()'s timeout-less preamble over
  local inputs. None is evidenced in the 19:31 failure.

## Fixes

1. **Core-session adoption (D1).**
   `CloudroomService.syncSelfHostedCoreSessions` (new, `commands.ts`),
   run by `startCoreSessionSync` (`core-session-sync.ts`, wired in
   `routes.ts` beside the auto-delete sync: first pass 2 min after
   start — 45 s originally, moved by Tweak #29 — then every 2 min).
   The adoption pass is gated: only when the saved connection is a
   self-hosted Core (token, no website account); managed/sandbox
   installs see no change from it. (The socket cap in fix 2 below is
   **not** gated — see the scope correction after this section.) Each
   pass lists the Core's sessions and adopts every live, top-level
   session with no local binding into the personal project — a local
   thread row plus a `cloudroomThreads` binding to the session —
   through the same local functions as CloudSync's own adoption
   (`createThread`, the binding insert, the thread-state mark, the
   plugin event). Bound sessions are untouched except filling in a
   Core title that arrived later. Adoptions are logged with a count
   (the silence of the old no-op path was part of the problem). This
   covers the Core's existing sessions, not just future ones:
   archived sessions stay archived, child sessions stay with their
   parents, and untitled API/test sessions arrive honestly labelled
   "Core session" until they earn a title.
2. **Plugin SDK socket cap (D2).** `pluginSdkFetch` now also passes
   a hard cap of 48 *actual* in-flight fetches that never surrenders
   its slot early; calls beyond it wait for a real completion. The
   upstream soft guard (16 counted, 1 s surrender) is unchanged
   inside it. Every fetch is bounded by the SDK's 75 s request
   timeout, so the hard queue always drains.

## Files

- `gui/apps/server/src/services/cloudroom/commands.ts` (adoption pass)
- `gui/apps/server/src/services/cloudroom/core-session-sync.ts` (new)
- `gui/apps/server/src/services/cloudroom/routes.ts` (starter wiring)
- `gui/apps/server/src/services/plugins/plugin-rpc-caller.ts` (hard cap)

## Tests

No test pattern exists for either touched server module (checked:
no `*.test.*` beside the cloudroom services or the plugin services;
#27's tests cover renderer modules). The adoption pass mirrors
CloudSync's adoption call-for-call and the socket cap is additive
around an untouched code path. Typecheck cannot run on this VM (no
`node_modules`); it rides the Mac build, as with #24–#27.

## What Paul should see after the rebuild

At launch the sidebar lists his Core threads — all of them, older
ones included, not just ones this app created. Creating a thread
rides out a connection wobble (#27) and the loopback pressure that
caused the wobble is capped at the source (this tweak). Picker tabs
keep icon + name (#27, undisputed).

## Restore

`git revert` this commit. The adoption pass only ever added local
rows; reverting stops future adoptions — rows already adopted stay
(they are ordinary local threads bound to their Core sessions).

## Scope correction (2026-12-13, per the Gemini cross-review; recorded by Tweak #29)

Fix 1 (adoption) is self-hosted-gated exactly as written. Fix 2
(the plugin SDK socket hard cap) is **not** gated: it wraps
`pluginSdkFetch` for every install, managed and local included.
The Gemini review assessed the wider scope as benign/protective —
the cap prevents the #1032 socket exhaustion everywhere, and its
failure mode if wrong is slower plugin calls, not lockouts. The
code is unchanged; only this record is corrected. (The same
correction for Tweak #27's retry and picker-label scope sits at the
end of the #27 section.)

---

# Tweak #29 — Prompt sends ride out transport blips too; the adoption's first pass moves out of the launch window; adopted rows follow Core archives (2026-12-13)

v12 acceptance split: Tweak #28's adoption **passed** from Paul's
chair (the log shows "adopted 42 Core session(s)" at 20:23:06), but
his first prompt send in an existing Cloud thread, at ≈20:23,
failed with the toast "Cloud message was not confirmed / Could not
reach the server" and the generic failed-message banner. The app
server started at 20:22:21; its first minute carried the D4
stream-replay burst (`wsMsgs` 26,998 by `uptimeMin` 1, jank
1,173 ms, heap swinging), the catalogue prewarm, and the adoption's
first pass — Paul's send landed in the middle of that window, and
no server-side error was logged for it: the failure is the
renderer→local-app-server transport `TypeError`, the same string
family Chief pinned to `mutation-errors.ts`. Tweak #27 gave thread
*creation* a transport budget; the prompt-*send* path never got one.

## Fixes

1. **Send-path transport retry** (`hooks/mutations/
   thread-runtime-mutations.ts`, `useSendThreadMessage`). A send
   carrying a request ID now wraps its attempt in `retryTransient`
   with the same budget as #27's create (base 3 attempts, raw
   `TypeError` extended to 6, ≈15 s of backoff). The budget is safe
   here because the ID is fixed for the whole mutation — the `send`
   closure re-sends the identical payload and ID on every attempt —
   and every layer below dedupes on it:
   - the app server resolves the ID deterministically
     (`runtime.ts` `requestId`: install-tagged from the client's
     raw ID; a retry of a saved send keeps its own);
   - `sendNow` (`messaging.ts`) looks the ID's command up first: a
     repeat with the same content returns the already-saved
     command's outcome and never re-enqueues; different content is
     a 409 `request_conflict`;
   - `CloudQueue.enqueue` (`queue.ts`) independently no-ops on an
     identical repeat (same thread, command, content), which also
     covers the steer branch;
   - the Core dedupes prompt receipts by `request_id`
     (`Manager::command_from` → `Self::retry`), returning the
     existing receipt for a repeat.
   The remote-Mac recover sub-path (`recoverRemoteCloudSend`) rides
   inside the same wrapper; it already keys its confirm/replay on
   the same ID and only replays after the server explicitly reports
   no saved command.
   **Not covered, deliberately:** sends with no request ID (local
   composer sends, embedded chat, the Oracle button) keep the
   single attempt — with no client ID the server mints a fresh one
   per attempt, so a retry there could deliver twice. The
   queued-message mutations are a different surface and untouched.
   HTTP errors keep `retryTransient`'s standing behaviour, exactly
   as with #27's create.
## Fixes

1. **Send-path transport retry** (`hooks/mutations/
   and prewarm have settled instead of inside them; the 2-minute
   cadence after is unchanged, so the sidebar still fills shortly
   after launch — just not in the same minute Paul is most likely
   to send his first message.
3. **Archive state propagates to adopted rows** (`commands.ts`,
   `syncSelfHostedCoreSessions`). The #28 adoption was additive-only
   (its own comment: "It only adds rows"): a Core session archived
   after adoption was skipped by every later pass, so its local row
   would sit in the sidebar forever. A top-level session the Core
   reports as archived now archives the local row too — with the
   app's own archive write, `@cloudroom/db`'s `archiveThread`
   (sets `archivedAt`, fires the `archived-changed` notification),
   so the row moves into the local Archived section and the app's
   normal unarchive reverses it. No Core-facing archive effects
   run: the Core already archived the session, so there is nothing
   to stop or put to sleep.
   **Scope — strictly rows the adoption created:** the session must
   be bound to the thread (a `cloudroomThreads` row) AND the
   thread's persisted Cloud state (`cloudroom-thread-state.json`,
   via `CloudThreadStates`) must carry the adoption's `adopted:
   true` mark, which only an adoption sets. (Cloud-sync sets the
   mark too, but it cannot run under this sync's
   no-website-account gate, so here the mark means this pass.)
   App-created threads are never touched, even when their Core
   session is archived; already-archived or deleted rows are
   skipped. The pass first awaits the persisted states being
   loaded, so the mark check is reliable.
   **Semantics:** for these mirrored rows the Core is the source
   of truth — unarchiving one locally while the Core session stays
   archived is re-applied on the next pass (~2 min). Unarchiving
   sticks when the Core session is unarchived too. The pass now
   returns adopted + archive-propagated counts (so the sync's
   notification buffer flushes when only archives changed) and
   logs propagations separately ("War Room tweak #29: archived N
   adopted thread(s)…").

**Observability (Chief's note) — not done.** The renderer's
mutation-error diagnostic (`mutation-errors.ts`
`logGenericNetworkError`, added by #22) still goes only to the
renderer console. The one existing renderer→server channel,
`/api/v1/perf`, takes a schema-fixed batch of perf metrics;
routing a free-form diagnostic through it means schema, route and
reporter changes — new plumbing, not a few lines. Recorded as
future work; this tweak does not grow to fit it.

## Files

- `gui/apps/app/src/hooks/mutations/thread-runtime-mutations.ts`
  (+ `.test.tsx`: two Tweak #29 cases — a request-ID send rides out
  two transport failures reusing the same ID on every attempt; a
  send with no request ID is not retried)
- `gui/apps/server/src/services/cloudroom/core-session-sync.ts`
- `gui/apps/server/src/services/cloudroom/commands.ts`
  (archive-state propagation in the adoption sync)
- `PATCH-NOTES.md` (this section; scope corrections in the #27 and
  #28 sections; the #28 first-pass timing line updated)

## Tests

The two new cases sit beside the existing send tests in
`thread-runtime-mutations.test.tsx` and mirror the #27
`retry-transient` test shapes. Not run here: this VM has no
`node_modules`; typecheck and the suites ride the Mac build batch,
as with #24–#28.

## What Paul should see after the rebuild

Launch, let the sidebar fill, and send in a thread straight away —
the worst window there is. The send should go through: if the
window blips mid-send, it now retries quietly for up to ~15 s on
the same request ID instead of failing into "Cloud message was not
confirmed". (A send whose turn genuinely fails at the Core still
shows the #25 banner with the turn's real error — that path is
unchanged and is not a transport failure.) Also: archive a Core
session that the sidebar shows as an adopted "Core session" row —
within one sync cycle (~2 min) the row moves into the Archived
section.

## Restore

`git revert` this commit.

---

# Next build, Item 2 — Sidebar view for the G5 server browser (2026-12-14)

**Paul's definition (binding).** "War Room browser" = the browser built
into the app's sidebar, backed by the G5 core server browser. The Agent
browser switch stays on Server. When the agent opens a page on the server
browser, the page must appear in a tab in the app's sidebar browser view.
A watch/VNC link pasted in chat does not count (that is what happened in
the v13 chair test, and Paul rejected it).

**What existed.** The sidebar browser surface is the right-panel browser
tab deck (`gui/apps/app/src/components/right-panel/tabs/browser-tab.tsx`,
`BrowserTabDeck`/`BrowserTabContent`), rendering native desktop views
through `@cloudroom/desktop-contract`. Tabs are created through the
desktop browser broker: `room-cli browser create --reveal`
(`gui/apps/cli/src/commands/browser.ts`) → app-server service
(`gui/apps/server/src/services/desktop-browsers.ts`, persists the stored
thread tab + `tabs-changed`) → host-daemon broker
(`gui/apps/host-daemon/src/desktop-browser-broker.ts`) → desktop app,
whose reveal IPC the renderer answers with `useDesktopBrowserReveal`
(`gui/apps/app/src/lib/use-desktop-browser-reveal.ts`). The deployed Mac
route wraps that chain in `~/.gui-cloudroom/warroom-browser.sh`. The
server browser had NO equivalent: Chrome on warroom (CDP
127.0.0.1:9222, noVNC watch view) was driven by a core-side skill outside
this repo, and nothing connected "page opened there" to "sidebar tab
revealed", so agents pasted the watch link.

**Design.** Reuse the Mac route's final leg verbatim — it is the only
reveal machinery that exists, and it is target-agnostic: a broker tab is
a native view that loads any https URL. The server route creates the
broker tab with the server browser's live-view (noVNC) URL, so the
sidebar tab IS the server browser, live and clickable, in the calling
thread's own scope. A new core-side wrapper performs both halves in
order: (1) open the page in the server Chrome via CDP and verify the
page target; (2) reveal the live view via `room-cli mac run` +
the deployed Mac wrapper, then release the viewer tab's control lease
(the tab is a view, not a Mac-side page to drive). A target guard
refuses to run when the Tweak #23 mirror (`~/.warroom/browser-target`)
says "mac".

**Files (this change only).**
- `skills/server-browser/SKILL.md` (new) — agent-facing skill: read the
  browser-target mirror first; on Server, use the wrapper; the reveal is
  the delivery, never a pasted watch link; close pages when done.
- `skills/server-browser/warroom-server-browser.sh` (new) — the wrapper:
  `open <url>` (CDP open + verify + reveal), `view`, `close <url>`,
  `close-view <tabId>`. Overrides: `WARROOM_CDP_URL`,
  `WARROOM_SERVER_BROWSER_VIEW_URL`, `WARROOM_BROWSER_TARGET_FILE`.
- `skills/manifest.json` — `server-browser` added to the built-in
  skills list, so it is copied to agents with the other shared skills.

**Verification.** `bash -n` clean. Stubbed-tool runs (fake `curl` CDP +
fake `room-cli` on PATH): `open` issued CDP `PUT /json/new` with the
URL-encoded target, polled `/json/list`, invoked the Mac wrapper's
`open` with the autoconnect live-view URL, parsed `TAB_ID`, and released
the lease; `close` hit `/json/close/<id>`; `view`/`close-view` routed
correctly; the `mac` mirror guard exited 2 with zero tool calls; a
non-http(s) URL was rejected. Existing chain tests all pass (18/18):
`use-desktop-browser-reveal.test.tsx`, CLI `browser.test.ts`,
desktop-contract and host-daemon-contract browser tests. NOT yet
verified live: the full loop needs the core's Chrome + noVNC and Paul's
Mac app — that is the chair test for this item.

**Remainder outside this repo.** (a) The core-side agent instructions /
server-browser skill deployed on warroom (the one that drives Chrome via
CDP today and produced the pasted watch link) must be pointed at this
skill/wrapper, or superseded by it, when the build deploys — the
built-in skill reaches agents through the normal skills copy, but any
hand-deployed core skill that still teaches "paste the watch link" will
compete with it. (b) The Mac-side wrapper
`~/.gui-cloudroom/warroom-browser.sh` must be present on Paul's Mac (it
is the deployed Mac route; canonical copy in the goal's hidden_files).
(c) Known limit of the live-view design: the sidebar tab's title/URL
stay the noVNC view's — the tab shows the server screen, so in-tab
navigation state is the server Chrome's own chrome, not the tab strip's.

## Restore

Remove `skills/server-browser/`, drop the `server-browser` line from
`skills/manifest.json`, and revert this PATCH-NOTES section.

# Tweaks #50–#52 — Reactions, child-spawn model resolution, Zendo rename + ensō icon (2026-12-16)

**#50 Thread reactions.** Hovering an agent message shows a smile button in its
action bar; it opens a row of quick reactions (👍 👎 ❤️ 🔥 👀). Picking one
queues a short user message into the thread — `Paul reacted 👍 to your message:
"…"` (first 140 chars of the message, whitespace-collapsed) — with the queue's
normal semantics: on a busy thread it lands at the next turn boundary; on an
idle thread it starts a turn, like typing the message would. Files: timeline `types.ts` /
`index.ts` (new `ThreadTimelineReactMessageHandler`), `ThreadTimelineSurface`,
`ThreadTimelineRows`, `ConversationMessageContent`, `MessageActionBar` (new
`ReactionButton`; the trigger takes one slot in the row layout on desktop and
mobile), `ThreadDetailView` (`handleReactMessage` via `useCreateThreadQueuedMessage`,
success/error toasts), plus a MessageActionBar test. Verified: app typecheck
clean; MessageActionBar / ConversationMessageContent / ThreadTimelineRows /
ThreadTimelineSurface suites pass (89 tests).

**#51 Child-spawn model resolution (core).** A parent agent that spawns an
Antigravity child with the picker's display name ("Gemini 4 Hydrogen") instead
of the model ID stored it verbatim, and the child could never start
("Antigravity no longer offers the selected model"). `spawn_child` now resolves
a non-default Antigravity model against the live `agy models` list
(`runtime::antigravity::resolve_model`): an exact ID passes through; a slugified
display name matching an offered ID or family resolves to that ID/family; no
match (or an unreadable list) keeps the request unchanged. Covers both the API
and `room-cli thread spawn`, which share `spawn_child`. Verified: `cargo test`
antigravity suite passes, including new `match_offered` / `slugify` unit tests.

**#52 Zendo rename + ensō icon.** Paul renamed the app. The name lives in the
release channel, not the builder config: `applicationName` in
`scripts/desktop-release-channel.mjs` (which `run-electron-builder.mjs` copies
over `productName`) and in `src/desktop-update-provider.ts` (which `main.ts`
feeds to `app.setName`) now say Zendo, as do `productName`, the DMG title, the
protocol name and the privacy usage strings in `electron-builder.config.json`,
the BrandMark wordmark, the Electron window and server-browser titles, and the
Settings typeface label. Because the bundle and menu-bar name follow
`applicationName`, `main.ts` pins Electron's userData to the old
`Application Support/War Room` folder (packaged builds, before `setName`), so
window state, renderer localStorage and cookies carry over the upgrade. The
appId (`com.pjcroft.warroom`), the `~/.gui-cloudroom` data path, the `cloudroom`
URL scheme and all internal names are unchanged. Deep copy strings (toasts,
prompts, palette entries) still say "War Room" — a later sweep. The Mac launcher icon is now the ensō-and-Buddha mark
(black brush ring and seated Buddha on sand paper): `apps/desktop/assets/
icon.icns` and `icon.png` regenerated from the approved 1024px art.
`build-on-mac.sh` gate markers updated in step ("typeface for Zendo",
"plugin_frontend", "Paul reacted") and its install text names Zendo.

## Restore

Revert the batch commit. The rename is cosmetic: restoring `productName`
restores the "War Room" app name; no data migration is involved either way.

# Build 53 — Server threads sync across Macs, Zendo copy sweep, themes (2026-12-17)

**Cross-Mac sync for server threads.** The G5 Core now owns the shared view
of every server-backed thread, and each Zendo app is a client of that view.
Titles, pins, archive and delete state, parent/child structure, model and
reasoning, and running or queued state travel through the Core, so Paul sees
the same threads whichever Mac he's on. Edits made while the Core is
unreachable wait in a durable outbox (`core_thread_pending`) and push on the
next pass; a pull never reverts a field that still has a waiting edit.
Existing titles backfill once per thread, which repairs the Studio's
"Core session" rows in place once the MacBook runs this build. Local Mac
threads have no Core binding and never enter any of this. The new pass only
runs against a Core that carries `thread_sync`; an older Core keeps tweak
#28's adoption behaviour exactly, so the G5 needs this build's core before
sync does anything.

**Zendo copy and logo.** The rename #52 started now covers the copy Paul can
see: titles, loading screens, Settings, dialogs, command palette,
onboarding, manifests, and the Core's agent-facing notices. `RoomLogo`'s
single asset, the favicons, and the PWA icons are the ensō-and-Buddha mark.
Internal names didn't move — appId, data path, storage keys, the `cloudroom`
scheme, and message markers are unchanged, and the error matchers accept all
three historical names so saved history still renders correctly.

**Themes built in.** Dune, Sandbar, Parchment, Ember Deep, Rosé Pine,
Everforest, Radar, Dusty Mauve, and Mauve Rose are promoted verbatim from
Paul's runtime folders, so both Macs carry the same list without copied
folders. The beige set keeps its serif chrome on the Default font. A
same-named custom folder is ignored — built-in IDs win — and a saved
selection like Dune resolves to identical tokens.

**Pi picker and Receipts.** Pi's hosted models no longer wait on the Mac's
execution-options catalog, so a sleeping deb-gpu can't hold the picker on
"Loading models..." for a minute; wake-on-pick is unchanged. Receipts
config parsing migrates the exact old home-LAN service URL to the tailnet
default, while blank and custom URLs survive untouched.

**Installer.** `build-on-mac.sh` is now the hardened installer: a unique
BUILD_ID per delivery, a fresh destination, source sentinels, automatic
Python selection, only re-verified runtime caches reused, a fresh core
compile, and the packaged-bundle gate.

## Restore

Revert the batch commit. The sync tables (`core_thread_sync`,
`core_thread_pending`, `core_project_map`) are additive; an older build
ignores them, and the Core keeps whatever metadata it already took.

Sonnet 5.5 cross-reviewed the batch and then the delta. Her three must-fixes
landed with tests: a fallback-only title can't wipe or block a real one on
either side (spawn names sit at a floor of 0), one invalid patch can't jam a
thread's outbox, and the Core clamps client timestamps to its own clock on
receive and replay. Verified before packaging: sync tests 26/26 across the
four core-sync files, themes and Receipts 9/9, Core session tests 78/78, and
clean app, desktop, and server typechecks. The G5 journal was snapshotted
before the core deploy, because an older binary reading the new journal would
treat archives and tombstone-only deletes known only to the new metadata as
live again.

Project placement travels as a descriptor (name, credential-stripped git
remote, GitHub repo ID) and only binds where a Mac can prove the project is
one of its own; a project it can't prove leaves the thread in Personal rather
than guessing. Local Mac threads, their paths, and their history stay local.

---

# Build 54 — Humanize button, boot colours, overwrite installer, window rescue (2026-12-17)

**Humanize, per message.** A quill joins the hover action row on each
finished agent reply in the main thread view, beside the reactions and
right after Copy, with the tooltip "Humanize this message." One tap queues
a single message into the same thread, the way a reaction does: Paul sees
the short line "Humanize that draft — revision only, please.", and the
agent also gets an agent-only block carrying the Humanizer skill, the
exact text of the tapped reply, and a wrapper that asks for the revision
and nothing else — no preamble, no notes about what changed, no code
fence — so the existing Copy button pastes just the text. The wrapper
also tells the agent to revise the draft itself when the reply wrapped it
in explanation, and to leave code, commands, file paths, and quoted
output exactly as they are. Nothing picks a model, a harness, or a
permission mode, so the revision runs on whatever the thread is already
on. There's no button on a reply that's still streaming, none on Paul's
own messages, and no whole-thread toggle; he ruled that out. A mid-turn
tap waits in the queue where he can edit or cancel it, and editing a
queued request now reattaches its agent-only parts instead of silently
stripping the skill and the tapped draft (that fix covers side-chat reply
references too). The skill is blader/humanizer v5.0.0, bundled in the GUI
and loaded on the tap, with the frontmatter off, the MIT attribution kept,
and the line permitting the editor to add "a fact you know to be true"
removed before it shipped. An invented detail in an outreach email is
worse than a dash too many.

Scope, stated plainly: the button is wired only in
`ThreadDetailView.tsx`, so it appears in the main thread view. Side chats
in their panel don't get it, and neither do other embedded chats. The
side-chat plugin renders its thread through the plugin SDK's `ThreadChat`
(`gui/plugins/side-chat/app.tsx` → `PluginThreadChat` →
`EmbeddedThreadChat` with a composer → `ThreadTimelinePanelContent`), and
none of those layers carries a Humanize handler. The same thread opened
as a full page would show the quill, because `isSideChatThread` doesn't
gate it, but the panel is where Paul actually uses side chats. This build
didn't widen scope to cover the panel; if he wants the quill there, that's
its own small change. One more honest limit: the skill adds about 23 KB,
so a reply over roughly 230 KB would exceed the core's 256 KiB prompt
limit and be refused with a visible error.

**Boot colours.** The lime `#bfff00` dark-mode loading dot in
`local-view.ts` is gone. The dots are Dune bronze and sand in both themes
(light `#8a6b4a`/`#b49b7f`, dark `#c9a876`/`#5a4a38`), and the page title
finally says Zendo instead of Cloudroom. The boot logo needed no change:
`loading-logo.png` has been the ensō-and-Buddha mark since tweak #52, and
it was checked visually this time. The old War Room logo Paul saw on
2026-12-17 came from launching the Dec 14 War Room app by accident, which
is exactly what the installer change below is meant to make impossible.

**The installer overwrites, then cleans up.** Paul's words: "whenever you
make a new version just overwrite the old one. I hate having garbage
everywhere." `build-on-mac.sh` now takes him from package to installed app
in one command. It checks early that /Applications is writable, builds
the app directory directly with electron-builder `--dir` — no DMG, no zip,
no drag step, which also drops about 1.5 GB of artifacts nobody used —
and verifies the build output's markers before /Applications is touched.
Then it quits Zendo and War Room, waits up to 30 seconds, and refuses to
install if either is still running rather than installing over a live
app. The new app is copied beside the destination and swapped in with
renames; the previous Zendo.app stays put until the bundle that's
actually in /Applications passes the same marker gate, so a bad install
rolls back instead of leaving him with nothing. Only after that does the
script delete any War Room.app (and a duplicate Zendo in ~/Applications),
then clean up its own build tree, tarball, and script, plus older
`zendo-build-*` and `war-room-build*` leftovers in ~ and ~/Downloads. The
sweep sticks to those known patterns in the places our builds actually
put them, removes symlinks as links rather than following them, prints
everything it removed, and never touches
`~/Library/Application Support/War Room` — that's Paul's data, settings,
and threads, and the shared folder is deliberate. The last line names the
build that's now installed. One trade-off worth knowing: deleting the
build tree also deletes the bundled-runtime caches the old script reused,
so the next build downloads the Pi, Python, git, and Whisper runtimes
again. That's the price of no garbage, and it's paid once per build.

**R08: a window saved off-screen comes back to the primary display.**
Paul hit this live on 2026-12-17, after the rest of build 54 was already
cut: Zendo restored its window at x=5144, y=1488, inside a hidden virtual
display, so he got a Dock dot and no window while the app sat there
healthy. Nothing had been pushed or packaged yet, so the fix went into
this build as its own commit on top, rather than waiting for build 55 or
rewriting the history to pretend it was planned.

Restoration happens in one place, `restoreWindowState` in
`gui/apps/desktop/src/window-state.ts`, and the clamp lives there. The old
check wasn't defenceless — bounds with no overlap at all fell back to a
default window at 80,80, maximized — but it measured overlap as area
alone, so a tall 20px strip or a few pixels of corner counted as visible,
and a rescued window lost the size Paul had chosen. Now the overlap needs
real width and height (100×60, or the whole window if it's smaller than
that) on a display worth trusting. Bounds that pass are returned exactly
as saved, second monitor included; this fix doesn't rearrange windows
Paul placed on purpose. Bounds that fail keep their saved size and land
centered on the primary display's work area, shrinking only if they're
larger than that work area. The rescue writes one diagnostic line
beginning `window-clamp: rescued off-screen window`, with the saved and
clamped bounds, so the next incident leaves evidence instead of a guess.
That string is also the installer's source sentinel and bundle marker for
R08 — a string literal, not a comment, because esbuild strips comments —
so a build 53 tarball or bundle can't pass as build 54.

Electron exposes more than bounds, and the two fields that are real
signals now get used. `displayWorkAreasFromDisplays` drops any
non-primary display the system isn't currently detecting (`detected:
false`; Chromium keeps such an entry around when displays drop), and any
with a negative id, since Electron documents -1 as invalid or unknown
and -10 as a virtual display for a unified desktop. The primary always
stays, whatever it reports, because it's the rescue target and a headless
or curtained session may offer nothing better.

The limit, stated plainly: this can't tell a macOS virtual display from
real hardware while that display is still enumerated. A virtual display
another app creates — the CGVirtualDisplay kind — comes back from
`screen.getAllDisplays()` as an ordinary external monitor: detected,
positive display id, plausible size and refresh rate. Electron doesn't
expose the vendor, model, or serial CoreGraphics knows, `internal` is
false for every real external monitor too, and `label` is free text the
creating app or the user chose, so guessing from it would misfire on real
monitors. That matters here, because the old code would already have
caught x=5144, y=1488 if nothing had been enumerated there at launch.
The likely reading of Paul's incident is that the hidden virtual display
*was* still enumerated, or the window ended up there after launch, and
in either case an intersection test at restore time sees a window that
looks legitimately placed. So the honest claim is narrower than "fixed":
the clamp covers a display that has gone away, a display the system has
stopped detecting, and corners and slivers nobody can grab. It doesn't
cover a display that's present but invisible. If that bites again, the
real remedy is a user-triggered rescue — something like bringing the
window to the primary display on a Dock click or a menu item — or native
CoreGraphics vendor checks through a helper. Neither was built here, and
the diagnostic line will at least show whether the clamp fired.

## Restore

Build 54 is two commits: the original cut, then R08 on top after Paul
hit the lost window live. Revert either one on its own, or both. There
are no core changes, no migration, and
no sync field, so nothing on the G5 needs undoing and no core restart
belongs to this build. An installed build 54 app isn't rolled back by a
revert, though: the installer deletes the previous app and its own
package once the new bundle verifies, so going back means rebuilding from
an earlier commit.

## How this build was checked

This was the first build under Briefproof discipline. The brief opens
with Paul's exact sentences, quoted and numbered (R01–R07), and Sonnet
5.5 graded the finished tree blind — the quotes, the tree, and the diff,
nothing else. The blind check returned partials rather than passes,
because nothing live was proven: her container had no Node 22, pnpm, or
`node_modules`, so she couldn't run a single project test, and no live app
or live model ever saw the button. Nothing came back missing, and the
partials shouldn't be read as passes. R07, the installer requirement,
and R08, the window clamp, both arrived after the blind check, so Sonnet
never saw either of them. Her grading doesn't cover the installer or the
clamp, and nobody should read it as if it does.

What was run here, on this VM, after her report: the five Humanize test
files pass 91/91, and `gui/apps/desktop/test/local-view.test.ts` passes
4/4 — it never pinned the old lime or the old title, so no expectation
needed updating, though its fixtures still use "Opening Cloudroom" as an
input string. The installer's cleanup functions were exercised against a
fake home directory (dry run first, then for real): the sweep removed
exactly the build trees, tarballs, and installers it should, unlinked a
symlink trap without touching its target, and refused protected paths,
including the War Room data folder. The build 54 source sentinels pass on
this tree and fail on the unpacked build 53 package, so an older tarball
can't pass as this one. For R08, `window-state.test.ts` passes 10/10,
including Paul's exact x=5144, y=1488 bounds, a corner and a thin strip
treated as off-screen, an oversized window shrunk to fit, a second-display
window left exactly as saved, and undetected and negative-id displays
dropped while the primary is always kept. The desktop typecheck is clean,
and the `window-clamp` marker was confirmed in the esbuild output
(`dist/main.js`, which ships inside app.asar), not just in the source.

Still unproven, and only Paul's Mac can prove it: that the quill appears
where he expects, that a real harness honours the agent-only block and
returns clean revision-only text on more than one model, that Copy pastes
just the email, and the whole install path end to end — quitting a running
Zendo, the `--dir` package shape, the swap and rollback, Gatekeeper's
mood about an unsigned app copied into /Applications, and the cleanup on
a real home directory. The chair checks are his: draft an email in a
Claude thread and in a Pi or Antigravity thread, tap Humanize in each, and
confirm the revision arrives clean. The window clamp is his to prove too:
with the virtual display gone, a window saved out there should come back
centered on the main screen at its old size, and a window he parks on a
real second monitor should stay exactly where he left it. If the virtual
display is still present but hidden and the window vanishes into it again,
that's the known limit above, not a surprise — the `window-clamp`
diagnostic line, or its absence, will say which case it was.

---

# Build 55 — Real delete, Oxblood type, Enter to send dictation, honest errors (2026-12-17)

Paul's words, because they're the requirement: "When I delete something,
I want it gone forever. That's the purpose of delete." / "I don't mind
having an archive and a delete. But when I delete, it should go." / "if
there's 127 sessions then the ones I'm deleting are not being deleted
because right now I've got like five. So I don't want this to just build
up into a dumpster." He was right. Build 53's `gone` tombstone hid a
thread reliably and removed nothing; the core journal is append-only, so
every delete stayed on disk in full, and most of those 127 sessions were
our own scripted probes besides.

**What delete does now.** The dialog asks every time — there's no "don't
ask again," because there's no undo to fall back on — and it names the
reach before it does anything: a server thread "will be deleted
permanently from the server and every Mac, including its history and
attachments," children counted in the same breath, with "Archive
instead" offered unless the thread is already archived. Archive itself
didn't change. Its sidebar line gained a count ("Archived · N") so the
archive's size is visible without opening it, and the blind check fairly
called that a small break of "archive stays as-is" — it's a label, not a
behaviour, and it stayed because Paul's complaint was invisible buildup.

On the Mac where Paul clicks, the content goes at once, online or off:
database rows, history journal, search index, cloud cache, cached chat
images, and attachment files nobody else references (references are
counted first, so a fork's shared attachment survives). The database runs
`secure_delete = ON` and a WAL checkpoint follows the purge, since zeroed
pages in a WAL that hasn't truncated aren't finished on disk. Two things
can outlive the click and neither is readable: the outbox tombstone, an
ID, so the core and the other Mac learn about it, and for a thread with a
host environment a blanked skeleton row that keeps asking the daemon to
remove its storage folder. Threads soft-deleted before this build get the
same treatment from the sweep that used to retry their cleanup.

On the core, a delete lands as it always did — the journaled `gone`,
terminal — and now cascades to the thread's children and to the sessions
an agent switch or project move continued it into or from, because those
hold the same conversation. Within minutes, debounced so five deletes
rewrite once (60 seconds quiet, five minutes at the cap), the core
rewrites the journal without the dead sessions: survivors renumbered from
1, a fresh snapshot, a new generation ID, verified by replaying the new
journal against a manifest of the live state before anything swaps. The
swap runs under a phase marker, so a crash at any point leaves the old
journal or the verified new one, and startup finishes or cleans up
whatever it finds. No per-delete backup is taken. A safety copy of
something Paul said should go forever defeats the purpose. A cascade
whose agents haven't settled waits whole rather than purging a parent out
from under a running child.

What stays behind is a tombstone of about a hundred bytes — session ID,
when, which generation, nothing that could reconstruct what it was — kept
indefinitely, because a Mac offline longer than the tombstone lives is
exactly the resurrection case. The session list carries the generation,
the tombstones, and storage counts; the GUI's `core-purge-sync.ts` drops
tombstoned copies, discards queued edits for dead threads, and reconciles
wholesale when the generation moves. A thread deleted on the other Mac
closes here with a brief "That thread was deleted on another Mac" instead
of leaving an error where the conversation was. Settings shows what the
server says it's holding — live threads, archived, deleted markers (IDs
only), megabytes of history — so Paul can see the dumpster isn't quietly
refilling. Sessions created with `origin: "test"` never appear in any list
a GUI reads, and the core purges them after a week of quiet. Most of the
127 were our probes; that's the rule that stops them coming back, provided
our scripts actually mark themselves from now on.

The copies outside the journal go too, where they can be proven to belong
to the session: attachment files no survivor references, per-session side
files, teleport transfers, the harness's own transcript where the harness
keeps a file or folder per session, and that session's lines in the harness
stderr diagnostics. The offline `cloudroom purge-sessions` command wraps
the same rewrite for the one-time cleanup — dry run by default, `--yes` to
act, a running core refuses it by lock, unknown IDs refuse the whole run —
so routine deletes and bulk surgery share one tested path and no hand-run
script ever touches a live journal.

**Receipts live outside this repo, so this is a deploy step, not a commit.**
The updated service and its tests sit beside the working notes, ready to
install in the same window as the core. Each poll now consumes the core's
tombstones and strips a deleted thread's receipt to what Paul chose to
keep: the spend numbers stay, so his totals stay true, while the markdown,
the workspace copy (its filename is a slug of the title, which alone gives
away what the thread was about), and the sidecar's title, workspace, and
paths all go. The sidecar is rewritten from an allowlist rather than a
denylist, so a field some future version adds can't leak by default. The
cleanup is idempotent, and a core too old to send tombstones reads as
having none, which is what makes deploying Receipts first safe.

**The canary.** Each side was checked by doing it, not by reading code. The
core test plants one unique string in a thread's title and fallback, its
child, an attachment's name and body, a Claude transcript with a subagents
folder, state side files, a stderr diagnostics line, and a snapshot, then
purges and reads every byte under the tree — filenames included, gzip
segments opened, because a plain grep would miss those. The string is
nowhere, and the tombstone ledger doesn't hold it either. The Mac side does
the same across rows, serialized database bytes, attachment, snapshot, and
outbox content. Receipts puts its canary in the title, the markdown, both
workspace slugs a retitle left behind, and several sidecar fields including
one no current code knows about; after a tombstone it appears in no file's
bytes and no name, while the spend survives exactly.

**The limits, honestly.** Harnesses that keep every session in one shared
database — OpenCode, Devin, Hermes, OpenClaw — can't be purged per session
without guessing at their schema, so the purge report names them plainly
instead of deleting by pattern. A thread that ran on one of those loses its
journal, its Mac copies, and its attachments, and keeps rows in that
harness's own database. Agent Zero's content lives on its own server and is
likewise named, not touched. Oracle sidecars are a real gap: the convening
markdown under `.warroom/oracle/` and its mirror aren't stripped by the
Receipts cleanup, so a deleted Oracle thread can leave its sidecar behind.
Deleting a child doesn't unhear its parent — whatever the parent already
read of the child's report is the parent's history now — and forks survive
by design, since a fork is a thread Paul made on purpose; the blind check
noted he never said that was fine, and it's recorded here rather than
assumed. Backups are outside all of this: the nightly restic set keeps 14
dailies, so deleted content ages out of backups on that schedule, not on
the click, and Time Machine is Time Machine. So is the SSD. `secure_delete`
and file removal are filesystem promises; wear levelling decides when the
flash itself forgets, and nobody should sell this as forensic erasure.

One more gap, and Sonnet found it blind: **deleting a project doesn't purge
its server threads.** That flow was never in this build's scope, and it still
archives Cloud threads on the core — the project dialog says exactly that,
"Archives N Cloud threads on every computer," so Paul isn't being misled at
the moment he clicks. But it doesn't match "when I delete, it should go,"
and turning a project delete into a permanent purge of every server thread
in it is a destructive change of meaning that deserves his explicit say-so
and its own tests, not a quiet rider on this build. It stays as it is, named
here, until he calls it.

**Oxblood type.** The one-size-larger type that came with the cream on
Dec 14 was a single `:root { font-size: 17px }` rule, and no other built-in
theme sets a root size, a line height, or a type scale at all. Removing the
rule rather than writing 16px is what makes Oxblood identical to the others,
including if the app ever changes its scale. The cream stays. A test now
asserts no theme CSS carries a `font-size:` declaration, so this can't creep
back in through another theme.

**Enter stops dictation and sends.** Paul: "the built-in voice is working
good, but it only works with the buttons in the chat box. Can we wire it
somehow to the Enter button?" He picked stop-and-send. This is safe to wire
precisely because the built-in path has no partial text to lose: the recorder
captures the whole take, Enter stops it and waits for the bundled Whisper
transcript of all of it, and only then does the final text insert and submit
— the same path the send button already used, so there's no truncation race
and no stale draft. The voice bar's "transcribing" phase is the pending state.
Plain Enter only: Shift+Enter keeps making a new line, the modifier submits
keep their own jobs, an IME confirmation isn't a send, and Enter inside a
dialog or a text field stays its owner's. While transcribing, Enter is
swallowed rather than submitting the box without the words still on their way,
and a second Enter can't double-send. An empty or failed transcript sends
nothing and keeps the audio for Retry, exactly as the button did. With
dictation off there's no listener at all, so Enter is untouched. One honest
edge: if a button in the prompt box has focus while Paul dictates, Enter sends
instead of clicking that button. That fits what he asked for, and it's unproven
from his chair.

**Error honesty, and what's queued.** A provider behind the server answering
401 used to reach the app as raw text ("Codex auth file not found at …") or a
bare "Unauthorized," and neither told Paul the one thing to do. Known auth
codes, or a bare 401, now read "Codex needs sign-in. Connect it in Settings →
Agents, then try again," with the service named by the server when it knows
it. "Could not reach the server" stays reserved for a fetch that didn't land
at all, because an auth failure means the server answered fine. The matching
is keyed off the error code rather than status alone: plenty of 403s aren't
sign-in, and calling those a sign-in problem would be its own mislabel.

A dead model used to show the provider's JSON twice. Pi retries a
`model_not_found` inside its own CLI, so a thread got the retrying attempt and
then the final failure, each carrying `404 {"error":…}`. Both now fold to one
"Model isn't available" row that names the model when the text names one and
says to pick another; the newest row replaces an identical one since the last
user message, while sending again on the same dead model is a new failure and
earns its own row. Pi's error tagging also learned `model_not_found`, which is
what lets the server refuse to replay a dead model on a retry it controls.
Pi's internal retry can't be stopped from here — it happens inside Pi's CLI —
so this build stops showing it twice, not making it happen once. The blind
check's caution stands: the matcher also catches wording like "model …
retired," so a different error phrased that way would be relabelled. And one
non-claim, because it would be easy to make: title and purpose inference
failures were already log-only in this tree. This build didn't remove a toast
that wasn't there.

Queued, with estimates, none of it in this build: a cloud manual-retry that
doesn't replay what's known dead (1–2 hours), refreshing Pi's model store so
retired ids stop being offered (3–5 hours), marking dead endpoints from real
failures and showing that in the picker (6–10 hours), and moving title
inference to the core so it doesn't depend on whichever Mac is awake
(1–2 days).

**The cleanup itself hasn't run.** Stage A is approved and listed — exactly
62 sessions, 59 of our scripted probes plus the three orphaned Amazon
children, 37.60 MB of journal — and it waits for Paul's go and a window when
he isn't in the app. The three Amazon children already carry `gone` tombstones
from his own click on Dec 17 at 15:10; a tombstone removes no bytes, so they're
still Stage A, and the purge handles already-tombstoned sessions and keeps
their tombstones. That detail also fixes the deploy order below, because the
new core would happily compact those three on its own within minutes of first
start. Stage B, the 50 sessions our tidies archived, isn't judgeable yet: only
2 of the 50 have a recoverable title on the core, since the Mac that synced
held most of those rows blank. It waits until the MacBook has run a current
build and synced, then the list gets re-pulled. Nobody should promise 50 titles
after that — more than 2, probably, and we'll know when it lands.

The numbers need reconciling before anyone runs anything, because the journal
moved while Paul worked. The audit read 127 sessions, so Stage A's arithmetic
was 62 purged and 65 survivors. Paul started "Everest" at 15:16 on Dec 17,
which makes 128 sessions and 66 survivors, and anything he's started since
adds to the survivor side only. The dry run is the check: the cascade must
read exactly the 62 named sessions — no child or continuation joining
unexpectedly — and the survivors must equal the inventory minus 62, with every
survivor past the audit's 65 accounted for by name as Paul working. If the
cascade isn't 62, stop.

**Deploy sequence, when Paul says go.** Receipts first, in the same window:
install the updated service with a dated backup of the old file, restart only
`warroom-receipts.service`, and confirm its health endpoint — an old core sends
no tombstones, so it idles correctly until the core catches up. Then stop
`cloudroom.service`, take the stage snapshot of the history directory, and
install the new core binary beside a dated backup of the old one. The snapshot
holds everything Paul wants gone, so its seven days have to be enforced by a
scheduled deletion set in the same session; nothing in the code expires it, and
the blind check was right to flag that. With the core still stopped — this is
the load-bearing part, since a first start would auto-compact the three Amazon
children and turn a 62-session dry run into 59 plus three already-purged — run
`purge-sessions --inventory`, then the dry run against the Stage A list, and
reconcile the numbers above before `--yes` is ever typed. After the purge,
sweep the same IDs through the Receipts service's `--sweep-deleted-ids` so
probe receipts that never got tombstones go too, start the core, and verify
ready, the session count, and a storage line that matches. The Macs install
build 55 with the usual one-command installer, which works the same on either
machine and never touches `~/Library/Application Support/War Room`.

## Restore

Revert the build commit for the code, with the usual caveat that an installed
app isn't rolled back by a revert — going back means rebuilding from an earlier
commit. The core is the part that needs care. An old binary does read a rewritten
journal: it's the same record shapes, renumbered contiguously, with a fresh
snapshot, and the generation and tombstone files are additions it ignores. What
rollback loses is the protection. Without tombstones, a Mac that still holds a
purged thread can offer it back at sync, `gone` stops meaning the bytes follow,
test sessions stop expiring, and the dumpster starts refilling — quietly, which
is how it filled the first time. Purged content doesn't come back on any rollback;
that's the point of it. The stage snapshot is the only copy of Stage A's 62, and
only for its seven days. The nightly restic set is the deeper fallback while its
14 dailies last. Receipts rolls back by restoring its dated backup and restarting
that service alone.

## How this build was checked

Sonnet 5.5 graded the finished tree blind, before these notes existed: Paul's six
quotes, the tree, the diff, the Receipts service, and the build machine's test
output, nothing else. No spec, no audit, no worker summaries. She returned one
done and five partials, and the partials shouldn't be read as passes. R04, the
Oxblood type, is done in code and unseen rendered. R01 and R02 are partly done
because shared-database harnesses, forks, and the project-delete flow leave
content behind. R03 is partly done because the code stops new buildup and the
cleanup has never run on the real sessions. R05 is partly done because real focus
and real Whisper timing weren't tried. R06 is partly done by design, since the
deeper fixes are queued above. Her container has no cargo, Node 18, and no
`node_modules`, so the only test she could run herself was the Receipts canary,
13/13. Everything else she said rests on reading code plus someone else's test
output, and she said so.

Her check changed two things here. The Enter tests all dispatched on `window`, so
the target was never an Element; they now also cover the keypress Paul will
actually make — Enter from the focused contenteditable composer — and Enter on a
button inside a dialog. And the project-delete gap and the unenforced seven-day
snapshot are both named above instead of being left for someone to discover. The
archive count stayed, for the reason given. A 15-second window that mutes the
"deleted elsewhere" notice right after Paul's own click also stayed: this window
never knew the children's IDs, so their echo would otherwise announce his own
delete back to him, and the cost is that a genuinely foreign delete inside those
15 seconds closes quietly.

What was run on this VM: core purge tests 11/11, including the canary, crash at
any point, failed verification leaving the journal untouched, tombstone blocking
resurrection, busy families waiting without blocking others, test-session expiry,
and the offline command's dry run, refusals, and purge. The core client passes
27/27, with generation, tombstones, and storage passing through and older cores
staying clean. Server real-delete and inference tests pass 16/16, the app files
56/56 before the two new Enter tests (voice now 21/21 on its own), thread-view
87/87, provider-pi 78/78, and Receipts 13/13 both here and in Sonnet's container.
The installer's build 55 sentinels pass on this tree and fail on the unpacked
build 54 package, and its four new bundle markers were confirmed in minified
esbuild output before they were chosen, not just in source.

Still unproven, and only Paul's chair can prove it: deleting a real thread and
finding it gone from both Macs and the server count, the storage line telling the
truth about his data, Oxblood looking right at the shared size, dictating a real
sentence and sending it with Enter, and whether the honest errors match what
Everest actually showed him. Stage A hasn't run, the core hasn't deployed, and
neither Mac has this build. This build is code and a package, and it shouldn't be
described as more than that until he's used it.

# Build 56 — The hang gets bounded on every side, and delete stops crying wolf (2026-12-17)

Paul's reports that evening, numbered because the fixes refer back to
them: **R01** "zendo is really slow right now"; **R02** "i type a simpl
'testing' and it spins thinking for 1-2 minutes before replying"; **R03**
"definately hanging"; **R04** "it just came back with working … but it
took way too long … like cpu is pegged type of feel"; **R05** "i get this
a lot when deleteing a thread … it will come up 3 or 4 times before it
acutaully deletes."

**What was actually wrong, honestly.** Nobody found one proven loop, and
this build doesn't pretend otherwise. The perf counter summed every
websocket message into one number, so the evidence couldn't name a single
emitter — which is itself fixed below. The likely mix had four parts.
Core streams were the biggest: urgent delivery starts were uncapped on a
1.5-second tick, a stream that connected and then threw during replay
reopened every tick with no backoff, and catch-up notified per record, so
an adopted thread at cursor zero replayed its whole history through the
renderer. Opens of 18–51 seconds were observed from exactly that. Plugin
reconciliation could keep itself continuous: a permanently skipped plugin
left "work undone" true forever, every broadcast reset the retry ladder
to one second, and a queued rerun ran immediately, bypassing the debounce.
Workspace watchers remain possible. And HTTP writes broadcast without a
diff — tabs, preferences, title, read state, all of them. Underneath all
four, the renderer shares six HTTP/1.1 connections to one local server,
critical reads had no deadlines at all, and a skeleton could stand forever
while the websocket stayed connected. That's the R02 shape: the socket is
fine, nothing else moves.

**Streams go quiet, then back off.** A replay now holds its news until it
reaches the core's head sequence and sends one notification, instead of
one per record. An unknown head leaves the stream live rather than holding
news without a bound, and a replay that breaks still flushes what it
saved. The head comes from a snapshot the connect already took — a
fresh or adopted thread, an error or status check — because an extra
session read just for the head delayed every reconnect while the
stream held its records, which the cloud integration tests caught;
the hub's coalescing bounds the reconnects that don't have one. Reconnects back off from two seconds to a minute with jitter, and
connecting alone doesn't clear the backoff, because the stuck shape
connects successfully and throws partway through. Urgent starts cap at 16
a tick, with the user's own work first. In simulation — simulation, not
Paul's Mac — a 5,000-record catch-up produces one notification, and 100
threads failing instantly on every tick reconnect 505 times in the first
minute and 106 in the second, against 4,000 a minute before.

**Broadcasts coalesce, and unchanged writes don't broadcast at all.** The
hub merges messages inside a 400 ms window per target, first message still
immediate, window fixed rather than sliding so nothing waits longer than
the window. Server-side listeners still hear everything at once, because
they invalidate caches and a delayed listener could hand back the stale
data the broadcast was about. Ten thousand `plugins-changed` broadcasts
spread over a second become four socket messages in the test. Tabs and
preferences compare canonical JSON inside their transactions, title and
section diff properly, and marking an already-read thread read again
keeps the newer time for the divider without telling anyone.

**Plugin reconciliation has a floor.** Five seconds between starts, twenty
after a failure, queued reruns through the same check, and a duplicate
trigger inside a minute doesn't restart the follow-up ladder. Only
transient skips count as undone now — still starting, or bundle not built
yet. A broken plugin's own broadcast, when it recovers, is what brings it
back. Fourteen minutes of triggers every 250 ms, with two-second passes,
produce exactly 168 passes in the fake-timer test; the old immediate
rerun kept it back to back for the whole fourteen minutes. Computer-use
`getActive` coalesces the same way.

**The renderer protects its own connection pool.** Reads carry deadlines
by class — ten seconds for bootstrap and thread, twenty for timeline,
fifteen for cloudroom, seventy-five for execution options — and a deadline
surfaces as transient, whether it came from the wrapper or from a body
read it cut off. Sends, uploads, transcription and installs keep no
deadline on purpose. Background work shares a two-slot lane: plugin RPC
and settings with their body reads, prefetches, bundle imports with the
deadline inside the lane so a hung import frees its slot even though the
import itself can't be cancelled. Perf posts go serially with a timeout,
since instrumentation holding several connections was a special kind of
silly. A skeleton gets ten seconds, then the surface says it didn't load
and offers a real Retry — thread and timeline both, and the model picker's
retry re-asks whether the core is reachable too. Cloud status is
single-flight on the server, and a configuring POST never shares an
attempt that started before it. A three-second cache on top didn't
survive testing: it served a stale "ready" after storage blocked.

**Delete (R05).** The core logs proved only two deletes reached the G5
that night, once each, with no false failure there. The toast was a raw
"Failed to fetch" to the Mac's own local server, and this mutation was the
one neighbour with no retry. There's a latent bug beside it: a delete that
worked but lost its response answered the next click with 404. The local
server now keeps a deleted-IDs ledger (migration 0147, IDs and times,
nothing readable), recorded before the purge for every target — children,
auto-deletes, core-driven removals, legacy sweeps — and the route consults
it before the row lookup, so a repeat gets "already deleted." That makes
retries safe, so the mutation retries transport failures six times with a
ten-second deadline per attempt, pauses new background work while it runs,
and asks the server whether the thread is actually still there before it
reports failure. Gone is success. Still there is a real failure, reported
as one, and a refusal the server meant — children unconfirmed — isn't
retried or second-guessed.

**OpenRouter catalogue through the core.** The core serves
`/v1/warroom/openrouter-models` from a six-hour cache in its state
directory, stale indefinitely when a refresh fails, one refresh at a time,
failures remembered for a minute, `?refresh=1` bypassing both. The local
server asks the core on a self-hosted install and fetches OpenRouter
itself on a 404, an unreachable core, or local-only mode, so deployment
order doesn't matter. The renderer never fetches OpenRouter any more. The
settings page opens with the last good catalogue, shows a stale line when
that's what it's serving, and only says "No models match your search" when
a catalogue actually loaded. A failure gets a banner and a Retry that
forces a refresh. Selection sync between Macs is still queued: the core
knows the key, but moving the renderer's selection off local storage is a
migration of its own, and Copy/Import stays until then.

**Telemetry, so the next hang has a name.** The renderer buckets every
non-pong message exactly once — entity with its sorted changes, plugin
signal by plugin and channel, pane action, invalid — and the health entry
carries it as a proper field. The hub counts received and sent by type and
logs both beside each health entry, so coalescing shows up as a gap
between the two. The test asserts the buckets sum exactly to the total.

**Installer.** The uncommitted runtime work is folded in: the script starts
from `$HOME`, stops reading caches out of Trash (Terminal never had
permission), recovers missing runtime items even when `.bundled-runtimes`
already exists, downloads pinned runtimes one at a time from the G5 mirror
or the internet with resume, retries and checksums, and verifies Pi's
SHA-512 before trusting it. That work had left two steps both calling
themselves 5/7; the script runs 1/8 to 8/8 now. Build 56 sentinels and
three bundle markers pass on this tree and can't pass on build 55, whose
renderer fetched OpenRouter directly and has none of the new files.

**Limits, plainly.** Every number above is a simulation or a unit test.
Nothing here was measured on Paul's Mac, and whether the hang is gone can
only be answered from his chair after he installs it — the by-type counts
exist precisely so a recurrence names its emitter instead of starting
another investigation from zero. Workspace watchers weren't bounded
because nothing proved them guilty; the telemetry will say. A hung bundle
import may hold its connection until the browser gives up, though its lane
slot frees on time. The core change is the catalogue only — streams,
coalescing, the ledger and the lane are all local — and the 404 fallback
means the app and the core can deploy in either order.

**The white window (R06).** Later the same evening: "randomly had this
out of the blue a few times now too ….. need to close and reopen." The
renderer died three times that night while the main process stayed up —
2,029 MB then zero renderers at 18:08, spikes stopping at 1,480 MB at
18:30, 1,804 MB five and a half minutes after a launch at 18:36, with
macOS showing 34.36 GB of file-backed dirty pages over 45 minutes and
no GPU or jetsam evidence. The flood fixes above are the bet on why it
grew; recovery no longer depends on that bet being right. The old guard
only reloaded a page that had finished loading, wasn't loading, and
hadn't been recovered in the last minute, and it logged nothing — so a
reload that died again during loading, or inside that minute, left a
white window with no timer and no second chance. A per-window
controller replaces it: the last valid route, recent exit times,
attempts and one timer, with every exit logged to desktop.log (reason,
code, window, whether it was loading, recent memory) beside the crash
report. A crash, kill or OOM reloads the route at once even mid-load;
repeats back off to five and twenty seconds; five minutes alive clears
the slate; a window that keeps dying lands on a local page that says
the agents and server weren't stopped, with Try again and Open logs.
Launch-failed and integrity failures go straight to that page, a clean
exit that isn't a quit gets one reload, and Cmd+R or Try again resets
the guard because Paul is in charge. Fifteen seconds unresponsive
brings a native Keep waiting / Reload dialog that closes itself if the
window comes back, the reloaded app says once that the window crashed
and the agents kept running, and the macOS window background isn't
white any more, so a dead renderer at least looks like Zendo. Fake-clock
tests cover death during loading, a second death inside a minute, the
backoff, the recovery page, manual reset, the excluded reasons,
quitting and a destroyed window. What only the chair can prove is the
real thing: a renderer that actually dies on Paul's Mac coming back on
its own.

**The audit fixes (same build, repackaged).** A different-family audit ran
while 56 was being committed, and it found five things worth fixing before
the build reached a Mac. Four of them were new in 56 itself, which is
exactly why the review exists. The installer sentinels and bundle markers
now include audit-fix literals, so the first 56 tree can't be reused as
"verified" and shipped under the same name.

1. **Coalescing was eating notifications.** The hub treated every plugin
   signal as current state and kept only the latest per channel inside a
   window. Three threads finishing within 400 ms meant the middle
   notification never appeared — and a loop's "needs you" wouldn't
   re-alert, because the plugin records it as alerted the moment it
   publishes. An automations signal for another project could overwrite
   yours the same way and leave the view stale. Only channels that really
   carry a snapshot (the computer-use active list, connect status, bare
   refetch signals with nothing to filter on) coalesce now. Everything
   else, including channels this build doesn't know, is discrete: distinct
   payloads go out in order, 32 per 400 ms window per channel, with a
   512-deep queue behind that rate. An exact repeat inside a window still
   collapses, since `{projectId, kind}` said twice asks for one refetch,
   while a notification carries its own UUID. Bounding a flood and never
   losing an event can't both hold when the flood is sustained, so a full
   queue drops its oldest signal and counts the drop in the hub telemetry
   instead of overwriting silently.
2. **The loading ceiling missed fast failures.** Its timer only ran while
   a fetch was out, so 502s that exhausted their retries inside a second
   stopped the timer too, and a recoverable error beside a healthy socket
   mapped straight back to "loading" — tonight's symptom through a
   slightly different door, on the timeline, the thread and the sidebar.
   The clock now measures time without resolved data. A settled error gets
   ten seconds from the start of its attempt; a fetch still out gets
   thirty, because one timeline attempt may legitimately take twenty and
   calling it failed at ten was a lie whose Retry button only joined the
   work in flight. A manual Retry starts its own clock.
3. **Two hung skill prefetches could kill the background lane.** The
   blanket `/content` deadline exemption covered SKILL.md reads, and hover
   prefetches run those in the lane, so two wedged reads held both slots
   for the session. Skill reads carry a real twenty-second deadline now,
   prefetches don't retry inside the lane, and the lane itself bounds every
   occupant whatever a future caller forgets. Queue time is bounded too —
   it never was, since a request's timeout starts when it leaves the
   queue. Plugin RPCs ride the interactive side, because "Sign in", an
   account switch and a scan start are plugin RPCs, and the first version
   queued a click behind two 75-second prefetches. Background work alone
   fills two slots and never the third, so a click always has somewhere to
   run, even while a delete is pausing the background. Polls get the same
   treatment, since nothing at that layer can tell them from clicks; the
   lane's three-connection ceiling is what keeps that honest.
4. **A delete could still resurrect through sync.** The purge leaves no
   row for the soft-delete check to refuse, so a tombstone push that
   failed transiently — or a delete landing mid-pass, after the list was
   fetched — brought the thread back as a fresh adoption seconds later.
   `place()` consults the ledger before adopting now. The ledger also
   records the canonical and session IDs at delete time, which the audit
   didn't ask for but the code needed: a thread adopted under a local ID
   is known to the Core by another, and the purge removes the mapping row
   that connected them.
5. **An empty OpenRouter catalogue cached as fresh.** Every layer accepted
   `data: []`, so one empty upstream answer poisoned the core for six hours
   and left both Macs saying "Loading…". The core, the local server and
   the renderer each reject a catalogue with no parseable model now, which
   lets stale-beats-empty work at the core and gives the page its banner
   and Retry. A cache poisoned before this check doesn't load, and a
   `fetched_at` in the future no longer reads as fresh for as long as the
   clock skew lasts.

Two queued items were cheap enough to take with them. The perf queue's
plugin-frontend entries have a 300-entry cap of their own instead of an
exemption, and a flush stops at its first failed chunk rather than spending
five seconds apiece learning the same thing. The recovery backoff waits
show a local page that says when the reload is coming, with Try again to
skip the wait, and a recovery page whose own renderer keeps dying backs
off instead of looping as fast as it can die.

What wasn't taken, plainly: stream backoff still resets when a stream
reaches the head, client sockets still have no `bufferedAmount` ceiling,
the reconcile floor is still start-based, and the telemetry attribution
still folds two windows into one. Those are real, they're in the audit in
priority order, and none of them belonged in a fix pass on a build that
hasn't reached a Mac yet.

# Build 57 — A thread can only write where Paul said, one browser for everyone, Short and Lean, Gothic in Paul's hexes (2026-12-18)

Build 57 carries all of build 56, which never reached a Mac, plus four
pieces built in parallel and merged into one tree. Paul's call on
2026-12-18 was one install rather than an interim 56, so the hang
bounds, the idempotent delete, the core OpenRouter catalogue and the
renderer recovery all arrive here for the first time.

**Each server thread has an edit boundary, and the kernel enforces
it.** A pill in the composer says where a thread's agent may write:
the project folder plus its own scratch, that plus folders Paul
picks, or full access. The core puts a Landlock ruleset on the agent
process before it starts, so the boundary covers file-write tools,
scripts and compilers, not just the shell. Reads stay broad on
purpose — a thread reading Kim's share to answer a question is
useful, and writing there is what was never intended. New threads
start on Project, existing threads stay Full until Paul touches the
pill, because quietly narrowing a thread that's mid-job on a share
would look like the share breaking. Children inherit their parent's
boundary, and a bounded thread can't spawn OpenClaw or a gateway
Hermes at all, since their tools run in a gateway shared across
threads where no per-thread ruleset reaches. That second half came
from the audit: children inherited the boundary on paper, so these
notes originally claimed a bounded thread couldn't spawn its way out
while a gateway child could still write to Kim's share. Widening
takes a signed human click; an agent that could reach that route
could grant itself Kim's share. The rules were probed on the G5
before any of this was written, including the QNAP CIFS grants and
gmtek's SSHFS grant, where a granted folder wrote normally and its
sibling stayed denied.

Changing the boundary takes effect before anything else runs. The
turn in flight finishes under the old ruleset, then the agent restarts
— queued messages and background jobs don't hold that restart off,
which is what the audit found an ordinary sleep doing, indefinitely,
while the pill claimed the restart had happened. The pill now reports
what the core actually did, and a background task may stop in the
restart. Folders resolve to the real directories behind the names
picked before they're stored, so a symlink can't pass as one folder
and grant its target at launch; a folder on an unmounted NAS can't be
added until the grant returns, because a path that doesn't resolve
can't be checked.

The honest limits. Hermes and OpenClaw aren't enforced, because the
core starts them outside a session, and both the pill and the agent's
own note say so instead of claiming a boundary that isn't there. The
agent home stays writable in a bounded thread, all of it, so a bounded
agent can still edit `~/.claude` hooks and skills or `~/.ssh` even
though it can't write to ungranted project and NAS folders. Narrowing
the home is a design decision Paul hasn't made, and these notes
shouldn't imply the boundary already covers it. Local Mac threads get the
command checker only, since Landlock is Linux-only and a Mac boundary
that only the shell hook enforced wouldn't be one. Landlock also
doesn't cover chmod, timestamps or the network — an agent can still
ssh somewhere else, which is what the guard watches. A folder that
isn't there at launch, usually an unmounted NAS, is skipped rather
than bricking the thread until the NAS returns. The pill names those
folders and so does the agent's note, because a NAS that comes back
mid-thread still isn't in the running agent's ruleset, and only a
restart picks it up.

**The command guard knows where a command lands.** One checker now
parses shell properly, knows the thread's workspace, scratch and
boundary, and answers allow, ask or block with a plain reason. That
context is the whole point: `rm -rf node_modules` in the project is
ordinary work and passes, the same shape aimed at a NAS grant or
`.git` doesn't. Across the corpus, none of the 107 ordinary commands
drew an ask. The audit's gaps are in there too: `docker compose down
-v`, moving a tree off a NAS grant, `rm -rf .git/objects`, `crontab
-r`, a download piped straight into a shell, and one file deleted from
Kim's share. One file on Paul's own grants stays ordinary work, since
an agent clearing up a file it just wrote shouldn't need permission.
A folder called `kim-work` inside an ordinary project isn't Kim's
share any more either, and the checker runs under a deadline, because
a wedged Node process used to be able to hang the core's receive
path. ACP permission requests get checked instead of waved
through, the hook fails closed, and the server's hook file now lives
where only the core can write it — it used to sit in the agent's own
home, which made it a hook the agent could edit between launches.

Asks aren't shipped as prompts. No harness hook offered a prompt we
could prove was real, so an ask presents as a block with its reason.
That's less convenient than a yes/no card, and it's better than a
prompt that might not be the one Paul thinks he's answering. One more
consequence worth knowing: a hardcoded `/tmp` path is refused inside
a bounded thread. The core points `$TMPDIR` at the thread's scratch
and tells the agent so up front, but a tool that insists on `/tmp`
will get EACCES and say why.

**One core browser, and every harness can actually use it.** The
browser service died on Wednesday because Chrome quit gracefully and
`Restart=on-failure` called that a success. The units now restart
always, and they live in the repo instead of only on the box. An
agent that finds the browser down can start the real service — a
polkit rule allows exactly those units, start only — instead of
improvising a second Chrome, which is the hole that split Paul's
bookmarks and a customer login across two profiles. Stopping or
masking the browser stays root's business, so an agent still can't
take it away from him.

Until now no harness had a browser tool at all; the thread that
succeeded on Dec 18 did it by hand-rolling control calls. One MCP
stdio server now covers Claude Code, Codex and everything that
attaches over ACP, Antigravity included, and Pi gets the same tools
through its extension because Pi has no MCP. Tool calls show in the
thread as ordinary activity rows, which is how Paul sees a thread
reading the browser. The tool only talks to 127.0.0.1:9222 and starts
one systemd unit, so a thread with a tight edit boundary can still
browse: the boundary denies the profile on disk outright and nothing
breaks. Screenshots go to `$TMPDIR`, with the agent's home as the
fallback for a harness that spawns its MCP servers with a cleaned
environment.

Two things here aren't proven yet, and the notes shouldn't pretend
otherwise. The ACP browser tool needs a live check on the G5 — the
wiring compiles and every ACP harness passes through the one attach
point that offers it, but no ACP thread has called it for real. And
the profile migration is staged, not run. Paul is logged in to a
customer dashboard in the improvised Chrome, and adopting that
profile whole takes a graceful restart of about ten seconds, because
systemd can't supervise a Chrome it didn't start. A "remember me"
login survives and his tabs come back; a login that lives only in a
session cookie doesn't survive any Chrome restart, this one
included, so he'd sign in once more through the live view. We can't
tell which kind that dashboard uses without touching his cookies.
The merged bookmarks are prepared outside the repo and the old profile
moves aside whole. The audit rewrote the script's safety side before
anyone ran it: Chrome is found by its processes rather than by whether
CDP answers, since a wedged CDP used to skip the quit and `mv` of an
open profile succeeds; Preferences that won't parse stop the run
instead of being replaced with an empty object; the unit is masked
while the profile moves, so the polkit rule can't let an agent start
Chrome mid-move; and a failed run resumes from a state file without
overwriting the original backups. The bookmark merge keeps the mobile
root now too, which the first version quietly dropped, so the merged
file needs regenerating before the migration runs. It still hasn't
run. Paul picks the moment.

**A thread that desynced repairs itself.** The cursor error and the
stale queue were one problem. When the core renumbered its journal, a
Mac's cursor could end up past the end of the history; no stream
connects from there and no receipt ever lands, so finished messages
stay queued forever and the turns they produced never appear. The app
now treats that refusal as a cue to resync quietly. The core's
receipts settle the outbox by request ID, delivery pauses while that
happens so nothing goes out twice, history rebuilds and replays the
finished turns, and the thread carries on. A reconstruction test
rebuilds the exact state Paul was looking at in Everest: the turns
appear, the queue clears, and the resend count is zero. A thread
that's already desynced gets picked up by the session list too, not
just by its next failed stream. The blind review caught one branch that
still didn't: a teleported or imported thread, whose local half rules
out a rebuild, settled its receipts and jumped the cursor to the end,
so the queue looked right while every turn that finished during the
desync stayed missing — Paul's symptom with the evidence tidied away.
That branch merges now. Turns are the unit, because a turn is what the
core owns outright: a core turn with no local completion loses its
fragments and replays whole, turns already shown aren't touched, and
records belonging to no turn aren't replayed, so nothing doubles. The
generation pass had the same hole one step earlier and now parks those
threads one past the end on purpose, which hands them to the same
merge. One honest limit remains: a thread-scope card the core emitted
during the desync, outside any repaired turn, stays missing. The
conversation comes back entire.

**Short and Lean are real toggles now.** Short governs how much the
agent says; Lean governs how much it builds. The concise lines used
to sit unconditionally in the shared system prompt, which meant a
Short toggle that left "Be very concise" in the base prompt wouldn't
have been a toggle at all, so those lines moved into the modes
themselves. Lean's never-cut list comes first and verbatim — tests
around deletion, recovery paths, verification, security,
accessibility, validation at trust boundaries, customer-complete
work — so an agent skimming for permission to do less meets the
limits before it meets the licence. Projects carry standing defaults,
new threads resolve them once at creation, and the modes sync between
Macs as their own metadata field, gated on a capability check so an
older core can't jam an outbox by refusing a field it doesn't know.

New threads start with both Short and Lean on unless the project's
default says otherwise. Existing threads stay off until Paul flips
one. An open thread never changes quietly. Two sync limits are design
calls rather than bugs, and neither is decided here: Short and Lean
travel as one `modes` field with last-writer-wins, so concurrent edits
on two Macs don't merge toggle by toggle, and a project's defaults
live in each Mac's local project record and don't sync at all. Children inherit the modes their parent started
with, through the starting prompt, and their own toggles read as
unset until Paul touches them — a child spawned after he flips a
toggle mid-thread may therefore carry the older setting. Harnesses
that get their starting prompt prepended to every turn get the modes
block with every message, where it lands last and wins; the rest get
it on the first message, after a change, after a compaction, and
every twenty messages. Short governs what the agent says to Paul, not
the work: book prose, customer documents and emails keep the length
they need.

**Gothic Noir gets Paul's two hexes.** The dark main window is
`#26241E` instead of true black, and the text on it is warm cream
`#F7EFDA`, 13.5:1. The panels that sat just off black are re-anchored
to the canvas so none of them turns into a dark hole, and the text
tiers now derive from the cream toward the canvas rather than staying
cooler greys, with every tier clearing AA on canvas, card, composer,
menu, sidebar and code. The taupe identity stays, because he likes
the theme. The sidebar separates by hue now, more quietly than it did
from true black — that's expected, not a panel failing to render. The
light half is untouched. One caveat: the first cold launch may flash
the old black once, because the app pre-paints the palette cached
from the previous build. Every launch after that paints brown-grey
from the start.

**The installer overwrites, and it can tell 57 from 56.** Paul,
2026-12-17: "whenever you make a new version just overwrite the old
one. I hate having garbage everywhere." The script builds the app
directory directly, replaces `/Applications/Zendo.app`, removes any
War Room.app, and cleans up its own tree, tarball and script only
after the installed bundle verifies. It never touches the data
folder. Bundled runtimes come from the G5 mirror first, with checksums
checked either way. The source sentinel and the bundle gate each carry
a marker per feature, checked where that feature actually ships — the
boundary pill, the Short description, "New threads start Lean" and
Gothic's hexes in the renderer, the cursor resync, the modes text and
migration 0148 in the unpacked server. A build 56 tree fails the
sentinel and a build 56 bundle has none of the markers, so an older
package can't be reused as verified under this name. The browser tool
runs on the G5 rather than in the Mac bundle, so its proof is a source
sentinel, not a bundle marker.

What this build doesn't claim: nothing here has run on Paul's Mac or
against the live core yet. The core compiles with the browser wiring
in it for the first time, the app typechecks clean across all hundred
tasks, and the modes, cursor-resync, real-delete, sync, theme and
guard suites pass. The failures that remain are the ones build 56
already had, verified against that tree rather than assumed. The
stress suite passed 51 of 51, and the audit's must-fixes are folded
into the paragraphs above rather than listed as a separate victory:
each one has a test, including the migration, which was tested against
temporary directories and a fake Chrome and still hasn't touched a
real profile. Deployment comes next, and acceptance is still what
Paul sees from his chair: Everest's finished turns showing in Zendo
with no stale queue, a delete that works in one try and stays deleted,
threads opening fast, and no hang in normal use.

# Build 74 — A share isn't a Mac folder, a thread can change its folder, and the pill shows up (2026-12-20)

Builds 58 to 73 are recorded in their commit messages and in
build-on-mac.sh's header, which is where the history went while the
builds came fast. This entry picks the notes back up rather than
pretending that gap isn't there.

Build 74 answers one bad evening. Paul wanted a thread working in
gmtek's /mnt/storage, so he picked it the way his MacBook sees it,
/Volumes/Storage. Zendo linked a network share as though it were a
folder on the Mac, made an empty project on the server, and the sync
then refused some 45,000 files against a 20,000 cap every time he
opened the thread, while the bot worked around it by running commands
on his MacBook. The thread that landed there couldn't change its
folder, because Add a folder was add-only and Move to project only
lists what already exists. And a brand-new thread's boundary pill
never appeared at all, which is exactly where "Allow another folder"
lives. Three pieces, built separately and merged into one tree.

**The pill keeps asking until the thread has a session.** The GUI
server rightly answers null while a thread provisions, and the pill
mounts during provisioning, so it cached that null and never asked
again for the whole sitting. Switching away and back was the
accidental workaround. Null isn't an answer worth keeping now: the
pill asks again on the same beat the cloud thread state polls on until
a real boundary lands, a real one keeps its fifteen seconds, and a
failed request backs off rather than hammering a server that isn't
answering. The spot never sits empty either, because an empty footer
reads as "this thread has no boundary control". Waiting and
couldn't-read both say so in the pill's own shape, and couldn't-read
retries on a click.

**A thread with a folder can change it.** The footer chip and the +
menu both open the same dialog an add uses, through the same routes
and the same Core continuation, because a second move path is a second
set of bugs. What changes is the honesty around the choices. No
project files move: the old folder may be shared by other threads, so
Zendo doesn't copy, delete or overwrite any of it, and it doesn't
offer a tick list that would let a .env or a stale tree ride along by
accident. Reads stay broad, so Paul can ask the agent to bring a named
file across once it's settled. The linked record belongs to the old
project rather than this thread, so it stays put for the project's
other threads and only this thread stops syncing with it. The boundary
follows, extras named, and Full stays Full. Identity decides whether
a change is even offered — a checker's copy filed under a project
isn't that project's folder, however the sidebar labels it, and the
dialog names both folders instead of guessing. Nothing in the move
asks the App sidecar anything. It's stopped as a trial, and an old App
record naming the old folder must not be able to strand an ordinary
thread; the dialog says that record still names the old folder, so App
runs won't grade the new one.

**A share under /Volumes isn't a Mac folder.** Every place a Mac
folder can be picked now asks macOS what a /Volumes path really is
before anything gets created, and the Core says what its grants are in
the same terms through a read-only GET /v1/grants/mounts — kernel
mounts, with fstab filling in the idle automounts that mountinfo only
calls autofs. Mount options never travel, because an fstab CIFS line
names its credentials file and a boolean is all the Mac needs.
Matching has two honest proofs and nothing weaker gets offered: the
same host and share on both sides, or the folders at the top of both
roots, which is what recognises gmtek's storage across SMB on the Mac
and SSHFS on the server. A similar name only picks which grants are
worth checking. It never decides.

Where a thread exists, taking the grant is one click, and it lands
back in the same dialog as its own choice rather than moving the
thread on the spot. That matters at the seam between the two halves:
Paul's actual thread already has the empty project the share pick
made, so taking the grant arrives as a change, with a change's rules.
No files copy, there are no ticks to promise, and the boundary
sentence owns the one widening he actually picked. Where no thread
exists yet, Zendo makes the small server project and names the exact
grant and the pill step, because a boundary belongs to a thread and a
button that pretends otherwise would be lying. Both grant routes need
a signed human click, the same decision as the pill, so an agent can't
grant itself a share by asking nicely in JSON. A USB drive stays a
legitimate Mac folder throughout, which is why the guard is always a
warning with a way past it.

An older Core doesn't break any of this. Without the mounts route the
guard can't offer a server copy, and it says so instead of inventing
one, so the GUI can land before the Core does.

The suite grew a case per failure, and the merge added the cases the
halves couldn't write alone. The pill gets a component test that mounts
once, answers null while the thread provisions, and never remounts,
because a suite that polls the route over HTTP would have passed while
Paul stared at an empty footer; the live case covers the server half.
A folder change gets a three-stop tour — new server folder, Mac
folder, away from the linked folder to a project he already had —
plus a change with the sidecar down, on the real app thread the suite
just built. Taking a grant runs live with the agent writing inside the
grant itself, which no fixture can prove about Landlock. The stranded
thread has its own tests in both the dialog and the routes. The proof
now requires every case the suite runs, too: three of build 73's cases
ran without being required, so a truncated proof could have lost them
quietly.

What this build doesn't claim: the /Volumes guard hasn't met Paul's
MacBook yet. The matching is tested against the mount shapes Paul's
fleet actually has, and the live case proves the half after the click, but
no test here can mount /Volumes/Storage the way macOS does. Acceptance
is still what he sees from his chair — a fresh thread with its pill, a
stranded thread that can leave, and a share pick that offers the
grant instead.

# Build 75 — The Zendo share is the server itself (2026-12-21)

Paul wanted the obvious thing: pick a folder from the War Room/Zendo
Samba share in the normal macOS picker, on either Mac, and have Zendo
treat it as the server folder it is. Build 74 couldn't do any part of
that. Samba vetoed `grants`, so the customer folders weren't in the
share to pick at all — his screenshot showed the share with no grants
folder. And a pick from the share met the unknown-network-share
warning, because grant matching can't recognise `/code` itself: the
share root matches no grant root, and no grant's host is warroom. The
only way past the dialog was "Link it anyway", which would have synced
the server to itself through his Mac and made a duplicate project
beside the real one.

**The share proves itself by its folders.** A share named Zendo or data
is only a candidate, because any box can have a share called Zendo and
macOS may call the mountpoint Zendo-1 besides. The folders at the top
of both sides decide, with the same strict rule the grant matching
uses, and with Samba's vetoed names left out of both sides — grants
before this build unhid it, the copy markers always, Kim's work and the
Time Machine share under a device. The data share only counts through
`zendo/`. A share mounted below the root proves itself against that
folder instead, and a listing too thin to prove anything falls back to
the ordinary warning rather than guessing. The translated folder then
has to exist on the Core, which also wakes an idle automount; a grant
that isn't mounted gets a plain refusal, not a Link-it-anyway trap.

**A proved pick needs no dialog.** A grant folder becomes the small
server project it always needed, except the project now remembers the
grant (`grant_folder`, migration 0150). That's the piece build 74 left
as a thirty-second toast telling Paul to finish the job in the boundary
pill after his first message. Every plain thread in the project starts
with the grant already in its boundary — the Core accepted a boundary
on a plain start all along, for the app-thread gates, so this build
needs no Core deploy and no restart — and the system prompt names the
folder, so an agent doesn't explore an empty-looking project folder and
stall. Forks and continuations inherit their source's boundary, as the
Core insists. The descriptor carries the grant across Macs, so a new
thread on the other Mac starts bounded the same way, whether or not
that Mac mounts the QNAP directly. Picking the same grant folder again
finds its project. A name another project holds gets the grant named
beside it — "Everest (QNAP Work)" beside the Everest project of
hand-copied files — because merging two folders on a shared name would
point a customer thread at the wrong tree. Storing the standing grant
takes a human click, and the action joined the signed list too, or the
desktop would never sign Paul's real click.

A project folder simply selects the project, by the Core's workspace
registry and never by folder name; a subfolder selects the project that
holds it. `/code` itself, the grants root or a whole device, Zendo's own
folders, and folders somebody made by hand each get a plain refusal
with nothing to click through — Zendo still can't adopt a hand-made
folder, and the dialog says to make the project first and drop the files
in from Finder. Recording this Mac's copy of a project is the one
context that can't take a server folder, so it refuses in plain words
instead of setting up a sync of the server to itself. Other network
shares and USB drives keep build 74's warning exactly.

**Everest can't sync itself any more.** The Studio's project record
names `/Volumes/Work/_Customers/Everest`, adoption turned that into a
linked folder with no manifest, and nobody ever chose it. If Work
remounted and Paul opened the thread, the first sync would have
reconciled a 5.4 GB customer tree against five hand-copied files,
through his Mac, without asking. Adopted, no manifest, under /Volumes
now means no silent first sync: the pill and banner name the choice —
keep the project on the server only, or link a folder on purpose.
Linking by hand clears the adopted mark, because then it's his choice
and the guard warned him first. The source-delete route also stopped
refusing the last source of a server-only or grant project, which was
stranding exactly the dead checkout row he needs gone. Server side,
`/code/Everest` gained AGENTS.md and CLAUDE.md guidance: copies and
scratch only, a December snapshot that may drift, real files read-write
at `/code/grants/qnap/work/_Customers/Everest`, work there in place by
absolute path. Neither Everest tree was deleted, merged or moved, and
the thread keeps its Full access boundary.

**Samba.** The Zendo share stopped vetoing `grants` and nothing else;
`.env*`, `.cloudroom`, `.warroom`, `.system` and the copy markers stay
hidden. Kim's work and the MacBook Time Machine share joined the veto
list by name, because neither should be a casual Finder delete — threads
still reach kim-work server-side, where the boundary decides. The unhide
happened after the build 75 installer was staged, because picking a
grant in build 74 would have walked Paul into the Link-it-anyway trap.

The suite grew the cases the failure asks for. The matching tests cover
a Zendo-1 mDNS mount, the data share through `zendo/`, a share mounted
below the root, another box's Zendo whose folders differ, subfolder
identity, every refusal, deduplication and an unmounted grant. The
component test proves a proved server folder returns with no dialog at
all. The route tests sign a real human click, refuse an unsigned one,
check "Everest (QNAP Work)" and the twin that doesn't happen, and run
the Everest record through adoption, a blocked sync, server-only and
the source delete. Live, the suite fakes only what it can't mount — the
mount table and a share listing hard-coded from what it seeds, never
copied from the Core's answer — then proves the pick against the real
isolated Core's `/code`, takes it through the HTTP routes, and has the
agent write in the grant from its instructions alone, since the prompt
deliberately doesn't name the path. A fresh database then adopts the
project and starts a thread that's bounded to the same grant.

What this build doesn't claim: no test here mounts Samba the way macOS
does, and nobody has Paul's Samba password, so the share itself was
verified from the config, testparm and a running smbd. Acceptance is
still his chair — warroom, Zendo, grants, qnap, work, _Customers,
Everest in the normal picker, with no dialog on the way.

# Build 76 — App is gone, and project delete works again (2026-12-21)

Paul liked Zendo better with App switched off, and he asked for the
feature itself to go: "I like that we removed the app function...
let's remove that for the next build and let's clean everything up."
The trial stop becomes a deletion, and it takes the whole feature at
once. The checkbox and pills in the composer, the bar and the card,
Full gates and Tester, the Mac-local engine and its skills, the
sidecar on warroom, and the Core's proxy, its capability and its
brief command are all out of the tree. Half a feature is what kept
breaking ordinary work, so nothing here leaves a route answering or
a setting waiting.

**One visible fix falls straight out of it.** Project delete used to
refuse outright while the sidecar wasn't answering, because the Mac
wanted the sidecar's record before it would touch anything. With the
sidecar stopped, Paul couldn't delete a server project at all. It
turned out the record wasn't load-bearing: placed gate sessions are
bound threads in the project on this Mac, and the Core's cascade
follows the parent in thread metadata anyway, Checker copies in
their own workspaces included. A thread that's still working still
stops the delete by name. The Core test now proves the harder half —
a Checker nobody names in the delete, reached only through its
metadata parent, whose copy and registry entry both go.

**What App built stays.** Its threads are ordinary threads, and its
placed agents stay as ordinary children under their Lead, without
the second line that named a slice and a verdict. Two small pieces of
data compatibility keep that true. The origin test in
`legacy-app-gates.ts` stops unplaced pre-build-66 sessions arriving
as anonymous top-level threads, and it stops placed ones taking the
sidecar's cleanup archive at face value and vanishing from under
their Lead. The Core still saves a reply for a session App started,
so those threads stay readable after a sleep or a restart. Old
timelines keep their finished-gates message, and `room-cli app-brief`
now tells an old thread's agent plainly that App was removed and
there's no brief to keep, instead of leaving it to guess from an
unknown-command error. Nothing deletes Paul's leftovers either: a
`.warroom/app` record in his folder, a pending lineup on his Mac and
the old localStorage keys are inert, and this build doesn't get to
tidy his files to prove a point.

Shared machinery stayed shared. Generic child threads and the
sidebar tree aren't App's, and `room-cli thread spawn` still uses
them. A boundary on a plain start is what build 75's grant projects
depend on. Wake-on-pick for the local models, Short and Lean,
receipts, the sync identity guard and the plugins didn't move. What
did go with App is the dead API surface only it called: the Core's
session result and transcript reads, its bounded spawn, the
gate-triggered linked sync and the upload hold that sync needed, and
the brief tool and gate role in the thread runtime.

**This build changes the Core**, so warroom gets a new binary and a
restart before the capability and the proxy are actually gone there.
Removing the live sidecar unit, its bind mount, its token and its
state is the server side of the same job. The tree drops the fstab
bind, and the server-config README now says plainly that the two
backup scripts aren't mirrored in the snapshot — only their units
are — which is why this build couldn't fix them here.

The suite can't re-live "Paul's old App thread still works" honestly
any more, because nothing can make one. So the cases split the way
the boundary pill's did. Live, against a real Core with no sidecar
anywhere in the setup, the status carries no `app_threads` key at
all rather than a false one, the old thread and project routes
answer 404, the agent runs `room-cli app-brief` itself and hears what
happened, and a server project deletes with its folder confirmed
gone by an agent. The regression seeds App's old shapes by hand — a
record and brief in the folder, a pending lineup — and proves the
thread still opens and renames. The installer joins in with absence
sentinels and a banned-strings gate over both bundles, proved in both
directions: the sentinel passes on this tree and fails on build 75's.

What this build doesn't claim: an unplaced gate or Checker copy that
no Mac adopted and no metadata parent reaches isn't in any cascade,
so a project delete can't find it. The sidecar's own state — briefs,
ledger, snapshots — isn't cleared by code any more either. Both are
the live cleanup's call, with Paul's eyes on what's actually there,
not something this build deletes silently.

# Build 77 — Refresh model lists, in the picker's footer (2026-12-21)

Paul: "definitely need an update button or something", "and
antigravity". The model picker's popover now ends in an
always-visible footer button, **Refresh model lists**. Clicking it
asks the Core to re-probe every harness — `POST /v1/catalog/refresh`
on the Core, forwarded by the app server's
`POST /api/v1/cloudroom/warroom/catalog-refresh` — and when the
answer lands the popover stays open and the button area is replaced
by the report: one line per harness with its model count and time.
Claude's line adds a waiting update when the Core's version state
says one is held. Pi's line is honest about what refreshed — the
whole OpenRouter catalogue, N available — while the picker still
shows only Paul's ticked models. Antigravity's line is two-part:
the CLI half checked just now, and the sign-in list from the saved
file's date, with the plain note that signing in again is what
refreshes that half. A harness that fails shows its error on its
own line and keeps its old list; nothing ever blanks the picker.

The refresh path bypasses the two GUI-side caches that would have
served the old list anyway, both in the cloud server
(`gui/apps/app/src/cloud/cloud-server.ts`): its 60-second catalogue
cache and its 30-second saved-response reuse for the
execution-options and cloudroom-status copies. The fresh lists
arrive by invalidating the picker's queries, never by clearing
them first.

The GUI parses the Core's answer as the Core sends it (its half of
this build: `refresh_catalog` in the Core, answering 202 with
`{version, refreshed_at, claude_version, harnesses}`): harness keys
`claude`, `codex`, `opencode`, `pi` (duplicated under `openrouter`,
reported once), `antigravity`; per harness `{models, at, error?}`,
with `stale` honoured — a stale Pi entry reads as the last good
catalogue, not a fresh fetch. Claude's version state arrives both
top-level (`claude_version`) and on its entry (`version`): `state`
in the sync's own vocabulary — `waiting` is the update-waiting
state — plus `installed`/`target`. Antigravity's saved-list stamp
is `saved_models_at` (epoch ms or null) with `saved_models_age_ms`
alongside. The parser still tolerates camelCase and relayed
variants; see `gui/apps/app/src/lib/catalog-refresh.ts`.


# Build 80 — Skills on the main page and colour in the model picker (2026-12-25)

- **Skills:** The main-window dropdown reads the connected Core’s skill state, grouped into Tier A, Tier B, also active, and parked cuts. It shows on/off badges and wake commands for parked Tier B skills; it never changes state. The Skills library is unchanged.
- **Picker:** Harness marks keep their sidebar brand colours whether selected or not. Labels and selection highlights are unchanged.
