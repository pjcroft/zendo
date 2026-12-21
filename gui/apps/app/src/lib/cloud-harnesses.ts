// Which of the Core's harnesses Paul sees, and in what order — one home,
// because the ordinary cloud picker and the app thread panel used to keep
// their own lists and drifted: the panel hard-coded three harnesses (no
// Codex at all), while the picker synthesized tabs for harnesses Paul had
// hidden in Settings, Hermes and Cursor included.

// War Room tweak #22 (Fix 1): the tab order for Core-listed harnesses when
// the Core is the authority for the provider list. Harnesses the Core
// lists that are not named here keep the Core's own order, after these.
export const CORE_HARNESS_ORDER: readonly string[] = [
  "claude-code",
  "codex",
  "antigravity",
  "pi",
  "opencode",
  "fx",
  "devin",
  "droid",
  "kimi",
  "openclaw",
  "agent-zero",
];

export function coreHarnessOrderIndex(coreId: string): number {
  const index = CORE_HARNESS_ORDER.indexOf(coreId);
  return index === -1 ? CORE_HARNESS_ORDER.length : index;
}

/**
 * Harnesses Paul doesn't want offered anywhere, by picker id (build 60).
 * The Core still lists them — Hermes and Cursor are installed on the
 * server — but a tab or an app seat for a harness he won't use is just
 * noise, and Cursor in particular was never his. This is a denylist in
 * code rather than only a Settings choice, so a fresh Mac or a reset
 * profile doesn't bring them back.
 *
 * One deliberate exception lives at the call sites, not here: a thread
 * already running on a denied harness keeps its own tab, because hiding
 * the tab a thread is sitting on would break its picker, not tidy it.
 */
export const DENIED_CLOUD_PROVIDER_IDS: readonly string[] = [
  "acp-hermes-agent",
  "acp-cursor",
  // Build 65: upstream's paid provider is deleted from the app, not
  // hidden. The id stays here only as a stale-state guard, so a saved
  // pick or an old Core list can't resurrect a tab for it -- a stored
  // pick reads as hidden and selection falls back to a real provider.
  "uncensored",
];

/**
 * Whether a Core harness (by picker id) stays out of pickers: the
 * denylist above, plus whatever Paul hid in Settings
 * (`generalSettings.hiddenProviderIds`). The server already filters its
 * own picker list by the hidden ids, but tabs synthesized from the Core's
 * harness list bypassed that filter entirely — that's the hole this closes.
 */
export function isCloudProviderHidden(
  providerId: string,
  hiddenProviderIds: readonly string[] = [],
): boolean {
  return (
    DENIED_CLOUD_PROVIDER_IDS.includes(providerId) ||
    hiddenProviderIds.includes(providerId)
  );
}
