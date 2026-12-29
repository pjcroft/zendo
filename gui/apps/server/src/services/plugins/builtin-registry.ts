import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface BundledPluginDefinition {
  name: string;
  pluginId: string;
  autoInstall: boolean;
  defaultEnabled: boolean;
  alwaysEnabled?: boolean;
  official?: boolean;
  refuseMachineCli?: boolean;
  refuseMachineCliSubcommands?: readonly string[];
  refuseMachineRpcsExcept?: readonly string[];
  relayRefusedRpcs?: Readonly<Record<string, "machine" | "all">>;
  relayRefusedSettings?: Readonly<Record<string, "machine" | "all">>;
  /** Windows hid this plugin once and marked installed copies removed; on Windows, start restores them. */
  restoreOnWindows?: boolean;
}

export interface BundledPluginRegistration extends BundledPluginDefinition {
  rootDir: string;
}

interface ResolveBuiltinPluginRootPathArgs {
  moduleDir: string;
  name: string;
}

export const BUILTIN_PLUGINS_DIRECTORY_NAME = "builtin-plugins";

export const ALWAYS_ENABLED_PLUGIN_ERROR = "This built-in plugin is always on.";

const REPO_PLUGINS_DIRECTORY_NAME = "plugins";

/**
 * Built-in plugins that changed id. On start, an install that still has the old
 * id is moved to the new one, with its on/off state and settings.
 */
export const RENAMED_BUILTIN_PLUGINS = [
  // No BB naming in the app (ADR 20261111-160828).
  {
    from: "bb-guide",
    to: "cloudroom-guide",
    settingKeys: { bbCli: "roomCli" },
  },
];

// Windows ships computer-use (browser control and desktop Cua); `restoreOnWindows` brings back copies it hid.
export const WINDOWS_HIDDEN_PLUGIN_NAMES: readonly string[] = [];

const builtinDefinitions: Omit<BundledPluginDefinition, "autoInstall">[] = [
  {
    name: "cloudroom-guide",
    pluginId: "cloudroom-guide",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "accounts",
    pluginId: "accounts",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "backup-login",
    pluginId: "backup-login",
    defaultEnabled: false,
    official: false,
  },
  {
    name: "ask-user-question",
    pluginId: "ask-user-question",
    // Zendo build 78: on, and always on like secrets. Its
    // pending-interaction form is one of only two plugin forms the
    // composer can render; shipping it off by default meant every
    // AskUserQuestion call dead-ended at "The plugin form is
    // unavailable". alwaysEnabled matters for existing installs: a
    // persisted enabled=false from the old default would otherwise win
    // over the new default forever (plugin-registration only falls back
    // to defaultEnabled when no row exists).
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "automations",
    pluginId: "automations",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  // War Room tweak #11: "connect" (Cloudroom Connect) is retired — see
  // RETIRED_BUNDLED_PLUGIN_NAMES below. Paul runs fully self-hosted with no
  // Cloudroom account; the phone relay, its always-on tunnel background
  // service and the cloudroom.run machine access are dead weight and an
  // unwanted outbound surface. Restore by re-adding the upstream definition
  // here and removing "connect" from the retired set.
  {
    name: "environment-project-checkout",
    pluginId: "environment-project-checkout",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "environment-git-worktree",
    pluginId: "environment-git-worktree",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "environment-personal-workspace",
    pluginId: "environment-personal-workspace",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "custom-instructions",
    pluginId: "custom-instructions",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  // RepoSync (docs/scopes/repo-sync.md): off until the user turns it on.
  {
    name: "repo-sync",
    pluginId: "repo-sync",
    defaultEnabled: false,
  },
  {
    name: "inline-vis",
    pluginId: "inline-vis",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "monaco-editor",
    pluginId: "monaco-editor",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "pdf-preview",
    pluginId: "pdf-preview",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "provider-codex",
    pluginId: "provider-codex",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "provider-claude-code",
    pluginId: "provider-claude-code",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "provider-pi",
    pluginId: "provider-pi",
    defaultEnabled: true,
  },
  // Off until the user turns it on (David, 2026-11-18, docs/scopes/cloudroom-agent.md).
  {
    name: "provider-cloudroom-agent",
    pluginId: "provider-cloudroom-agent",
    defaultEnabled: false,
  },
  // Build 65: upstream's paid provider plugin is deleted, not hidden.
  // Hiding it from the pickers wasn't enough -- its bridge still fetched
  // upstream's model list when asked, signed out. The name lives on in
  // RETIRED_BUNDLED_PLUGIN_NAMES below, which is what marks an installed
  // copy removed on start instead of leaving it orphaned.
  {
    name: "provider-usage",
    pluginId: "provider-usage",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  // War Room tweak #17: a shared provider-usage source fed by the War
  // Core's proxied /usage-quotas endpoint (Claude Pro + Antigravity
  // quotas collected on warroom). Paul's logins live on the server,
  // which is not an enrolled desktop host, so the host-scoped sources
  // can only measure the Mac and the usage popover always failed.
  // official: false (like backup-login): it is Paul's own plugin, not
  // an upstream catalog entry, so room-official.json carries no block
  // for it and the marketplace set-equality check stays satisfied.
  {
    name: "warroom-usage",
    pluginId: "warroom-usage",
    defaultEnabled: true,
    alwaysEnabled: true,
    official: false,
  },
  {
    name: "organization",
    pluginId: "organization",
    defaultEnabled: false,
  },
  // Shared projects (docs/scopes/shared-projects.md): upstream default is on
  // for everyone, so "Share project" is in every project's menu.
  // War Room tweak #12: default off. Sharing reads other people's Cloud
  // threads and presupposes Cloudroom accounts on both sides; Paul runs
  // fully self-hosted with no Cloudroom account, so the plugin is inert for
  // him and shouldn't ride along on. He can still turn it on in Settings →
  // Plugins. Note: a stored on/off state in the app-server DB overrides
  // this default, same as any other plugin.
  {
    name: "shared-projects",
    pluginId: "shared-projects",
    defaultEnabled: false,
  },
  {
    name: "time-in-cloudroom",
    pluginId: "time-in-cloudroom",
    defaultEnabled: true,
  },
  {
    name: "wallpaper",
    pluginId: "wallpaper",
    defaultEnabled: true,
  },
  {
    name: "provider-acp",
    pluginId: "provider-acp",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "computer-use",
    pluginId: "computer-use",
    defaultEnabled: true,
    alwaysEnabled: true,
    // Windows once hid it and marked installed copies removed (fd20d972d, #1453); upgraded installs kept that.
    restoreOnWindows: true,
  },
  {
    name: "gpu",
    pluginId: "gpu",
    defaultEnabled: true,
    alwaysEnabled: true,
    refuseMachineCliSubcommands: ["push", "pull"],
  },
  {
    name: "keep-awake",
    pluginId: "keep-awake",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "machine-ssh",
    pluginId: "machine-ssh",
    defaultEnabled: true,
  },
  {
    name: "provider-retry",
    pluginId: "provider-retry",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "auto-compact",
    pluginId: "auto-compact",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "internet-watch",
    pluginId: "internet-watch",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "push-notifications",
    pluginId: "push-notifications",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "secrets",
    pluginId: "secrets",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "drafts",
    pluginId: "drafts",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "snippets",
    pluginId: "snippets",
    defaultEnabled: true,
    relayRefusedRpcs: { view: "machine", run: "machine" },
    refuseMachineCli: true,
  },
  {
    name: "scheduled-send",
    pluginId: "scheduled-send",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "side-chat",
    pluginId: "side-chat",
    defaultEnabled: true,
    alwaysEnabled: true,
  },
  {
    name: "workflows",
    pluginId: "workflows",
    defaultEnabled: false,
  },
  // Off while the team uses it internally (docs/scopes/director.md).
  {
    name: "director",
    pluginId: "director",
    defaultEnabled: false,
    // Another computer can't steer this one's Director; the phone can (a session, not a machine).
    // Fail closed so newly added write/steering RPCs can't slip past remote-host isolation.
    refuseMachineRpcsExcept: ["get", "logs"],
    refuseMachineCli: true,
  },
];

export const BUILTIN_PLUGINS = builtinDefinitions
  .filter((plugin) => !WINDOWS_HIDDEN_PLUGIN_NAMES.includes(plugin.name))
  .map((plugin): BundledPluginDefinition => ({
    ...plugin,
    autoInstall: true,
  }));

export const OFFICIAL_PLUGINS = [
  {
    name: "github",
    pluginId: "github",
    defaultEnabled: true,
  },
  {
    name: "skill-cleanup",
    pluginId: "skill-cleanup",
    defaultEnabled: true,
  },
  {
    name: "tasks",
    pluginId: "tasks",
    defaultEnabled: true,
  },
  {
    name: "theme-preview",
    pluginId: "theme-preview",
    defaultEnabled: true,
  },
].map((plugin): BundledPluginDefinition => ({
  ...plugin,
  autoInstall: false,
}));

export const BUNDLED_PLUGINS: readonly BundledPluginDefinition[] = [
  ...BUILTIN_PLUGINS,
  ...OFFICIAL_PLUGINS,
];

export const OFFICIAL_BUILTIN_PLUGINS: readonly BundledPluginDefinition[] =
  BUILTIN_PLUGINS.filter((plugin) => plugin.official !== false);

export const OFFICIAL_BUNDLED_PLUGINS: readonly BundledPluginDefinition[] =
  BUNDLED_PLUGINS.filter((plugin) => plugin.official !== false);

/**
 * Bundled plugins the app used to ship. On start, an installed copy is marked
 * removed, so nothing loads or lists it. Its settings and data stay on disk.
 * Add a name here whenever a bundled plugin is deleted. Windows also removes
 * the plugins it hides.
 */
export const RETIRED_BUNDLED_PLUGIN_NAMES: ReadonlySet<string> = new Set([
  ...WINDOWS_HIDDEN_PLUGIN_NAMES,
  // War Room tweak #11: Cloudroom Connect (phone relay / cloudroom.run).
  "connect",
  // Build 65: upstream's paid provider. This entry is the migration, not
  // the provider -- no plugin, route or endpoint ships with it.
  "provider-uncensored",
  "account-pool",
  "browser-automation",
  "concurrency-limit",
  "docs",
  "environment-modal-sandbox",
  "memory",
  "plugin-api-docs",
  "plugin-api-tester",
]);

const builtinPluginsModuleDir = path.dirname(fileURLToPath(import.meta.url));

export function builtinPluginSource(name: string): string {
  return `builtin:${name}`;
}

export function resolveBuiltinPluginRootPathForModuleDir(
  args: ResolveBuiltinPluginRootPathArgs,
): string {
  const preparedCandidate = path.resolve(
    args.moduleDir,
    "../../../packages/bundled-plugins/dist",
    args.name,
  );
  if (existsSync(preparedCandidate)) return preparedCandidate;

  const packagedCandidate = path.resolve(
    args.moduleDir,
    BUILTIN_PLUGINS_DIRECTORY_NAME,
    args.name,
  );
  if (existsSync(packagedCandidate)) return packagedCandidate;

  const builtCheckoutCandidate = path.resolve(
    args.moduleDir,
    "../../..",
    REPO_PLUGINS_DIRECTORY_NAME,
    args.name,
  );
  if (existsSync(builtCheckoutCandidate)) return builtCheckoutCandidate;

  return path.resolve(
    args.moduleDir,
    "../../../../..",
    REPO_PLUGINS_DIRECTORY_NAME,
    args.name,
  );
}

export function resolveBuiltinPluginRootPath(name: string): string {
  return resolveBuiltinPluginRootPathForModuleDir({
    moduleDir: builtinPluginsModuleDir,
    name,
  });
}

export function listBundledPluginRegistrations(): BundledPluginRegistration[] {
  return BUNDLED_PLUGINS.map((plugin) => ({
    ...plugin,
    rootDir: resolveBuiltinPluginRootPath(plugin.name),
  }));
}
