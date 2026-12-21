import type { PluginProviderIconRegistration } from "@cloudroom/plugin-sdk/app";
import type { CSSProperties, ComponentType } from "react";
import { createElement } from "react";
import { isPresentationTintColor, type ProviderInfo } from "@cloudroom/domain";
import {
  isOpenCodeProvider,
  OPENCODE_ICON_TINT,
  ProviderIcon,
} from "@/components/plugin/ProviderIcon";

interface ProviderIconInfo {
  icon: ComponentType<{ className?: string }>;
  ariaLabel: string;
}

interface ProviderIconSource {
  logoUrl: string | null;
  icon?: { glyph: string };
  family?: string;
  displayName?: string;
}

const providerIcons = new Map<string, ComponentType<{ className?: string }>>();

export function getProviderIconInfo(
  providerKind: PluginProviderIconRegistration["providerKind"],
  providerId: string,
  source: ProviderIconSource | null = null,
): ProviderIconInfo {
  const cacheKey = JSON.stringify([
    providerKind,
    providerId,
    source?.logoUrl,
    source?.icon?.glyph,
  ]);
  let icon = providerIcons.get(cacheKey);
  if (icon === undefined) {
    const ResolvedProviderIcon: ComponentType<{ className?: string }> = ({
      className,
    }) =>
      createElement(ProviderIcon, {
        providerKind,
        provider: {
          id: providerId,
          logoUrl: source?.logoUrl,
          icon: source?.icon,
        },
        className,
      });
    icon = ResolvedProviderIcon;
    providerIcons.set(cacheKey, icon);
  }
  return {
    icon,
    ariaLabel:
      source?.displayName ??
      (source?.family === "acp" ? "ACP provider" : providerId),
  };
}

/**
 * War Room brand colours (locked design spec). A server-declared tint
 * always wins; this map only fills in when the server declares none, so
 * Paul's harnesses keep their brand dot in pickers, sidebars and rows.
 * Colour = harness identity only, never status. Pi/OpenRouter uses the
 * Catppuccin mauve of the active flavour (Latte light, Frappé dark).
 */
const WAR_ROOM_PROVIDER_TINTS: Record<string, { light: string; dark: string }> = {
  "claude-code": { light: "#D97757", dark: "#D97757" },
  antigravity: { light: "#4796E3", dark: "#4796E3" },
  "acp-antigravity": { light: "#4796E3", dark: "#4796E3" },
  codex: { light: "#10A37F", dark: "#10A37F" },
  openai: { light: "#10A37F", dark: "#10A37F" },
  pi: { light: "#8839ef", dark: "#ca9ee6" },
  openrouter: { light: "#8839ef", dark: "#ca9ee6" },
  qwen: { light: "#615CED", dark: "#615CED" },
  deepseek: { light: "#4D6BFE", dark: "#4D6BFE" },
};

export function getProviderIconTintStyle(
  provider: (Pick<ProviderInfo, "strings"> & { id?: string }) | undefined,
): CSSProperties | undefined {
  // OpenCode first, before the declared tint: the ACP plugin declares a
  // blue, and Paul's yellow is the decision. ProviderIcon enforces the
  // same rule at the door, so a wrapper here can never disagree with it.
  if (provider?.id !== undefined && isOpenCodeProvider(provider.id)) {
    return {
      color: `light-dark(${OPENCODE_ICON_TINT.light}, ${OPENCODE_ICON_TINT.dark})`,
    };
  }
  const tint = provider?.strings?.iconTint;
  if (
    tint !== undefined &&
    isPresentationTintColor(tint.light) &&
    isPresentationTintColor(tint.dark)
  ) {
    return { color: `light-dark(${tint.light.trim()}, ${tint.dark.trim()})` };
  }
  const fallback =
    provider?.id !== undefined
      ? WAR_ROOM_PROVIDER_TINTS[provider.id.toLowerCase()]
      : undefined;
  if (fallback === undefined) {
    return undefined;
  }
  return { color: `light-dark(${fallback.light}, ${fallback.dark})` };
}
