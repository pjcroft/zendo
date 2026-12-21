// Zendo build 65: there is no upgrade prompt left to report or open. The
// billing URL builder, the viewed/clicked telemetry posts and the
// cloud-choice reporter are deleted. What stays is the one useful half:
// stripping an upstream billing URL out of a limit message so the app shows
// plain words instead of a sales link.

export type CloudChoiceReason = "signed_out" | "agent_unsupported" | "agent_not_in_cloud" | "claude_not_connected" | "queue" | "region";
export type CloudChoiceAction = "picked_local" | "cloud_blocked" | "forced_local" | "switched_agent";

/** Was telemetry about why a thread ran Local. Zendo records nothing. */
export function reportCloudChoice(_action: CloudChoiceAction, _reason: CloudChoiceReason | null): void {}

const BILLING_URL = /(?: at)?\s*(?:https?:\/\/)?(?:www\.)?cloudroom\.dev\/billing\b/gi;

/** Strips a website billing URL from a limit message. `hasLink` says one was there. */
export function splitUpgradeLink(message: string): { text: string; hasLink: boolean } {
  if (!BILLING_URL.test(message)) return { text: message, hasLink: false };
  BILLING_URL.lastIndex = 0;
  return { text: message.replace(BILLING_URL, "").replace(/\s+([.,;:])/g, "$1").trim(), hasLink: true };
}
