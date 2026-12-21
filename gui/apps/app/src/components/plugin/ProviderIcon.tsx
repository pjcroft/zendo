import {
  Component,
  createContext,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { ExperimentalProviderIconProps } from "@cloudroom/plugin-sdk/app";
import { isPresentationTintColor } from "@cloudroom/domain";
import { Icon } from "@cloudroom/shared-ui/icon";
import { cn } from "@cloudroom/shared-ui/lib/utils";
import {
  getPluginSlotSnapshot,
  subscribePluginSlots,
} from "@/lib/plugin-slots";

const ProviderIconAncestors = createContext<readonly string[]>([]);

/**
 * OpenCode is yellow, everywhere (Paul, 2026-12-18).
 *
 * This lives here because this component is the one door every provider
 * icon comes through — the sidebar, the pickers, Settings, the timeline
 * rows, the app thread seats — and the surfaces don't agree about tint.
 * Some wrap the icon in the declared tint, some only tint Claude, some
 * paint it muted, and a Core-synthesized tab has no ProviderInfo at all,
 * which is how the same </> ended up blue in one place and grey in the
 * sidebar. One rule at the door beats a dozen call sites remembering.
 *
 * The dark half is bright yellow outright (12.2:1 on Gothic's charcoal
 * sidebar, 8.7:1 on the lightest dark canvas). A light canvas can't carry
 * that yellow — it's 1.1:1 on Gothic's grey — so the light half deepens
 * to a mustard that still reads yellow rather than brown, at 3.3:1 on the
 * darkest light canvas and about 4.5:1 on the pale ones. Nothing else
 * moves: every other provider keeps its declared tint or its place in the
 * War Room map.
 */
export const OPENCODE_ICON_TINT = { light: "#8c6a00", dark: "#ffd60a" };
export const isOpenCodeProvider = (providerId: string) =>
  providerId.toLowerCase() === "acp-opencode" ||
  providerId.toLowerCase() === "opencode";

class ProviderIconErrorBoundary extends Component<
  { children: ReactNode; fallback: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function ProviderIcon({
  providerKind,
  provider,
  fallback = "Code",
  className,
  "aria-hidden": ariaHidden,
  "aria-label": ariaLabel,
}: ExperimentalProviderIconProps) {
  "use no memo";
  const { id: providerId, logoUrl, icon } = provider;
  const glyph = typeof icon === "string" ? icon : icon?.glyph;
  const tint = provider.strings?.iconTint;
  const providerKey = `${providerKind}:${providerId}`;
  const ancestors = useContext(ProviderIconAncestors);
  const slot = useSyncExternalStore(
    subscribePluginSlots,
    () => {
      const icons = getPluginSlotSnapshot().providerIcons;
      return (
        icons.find(
          (entry) =>
            entry.providerKind === providerKind &&
            entry.providerId === providerId,
        ) ??
        icons.find(
          (entry) =>
            entry.providerKind === "all" && entry.providerId === providerId,
        )
      );
    },
    () => undefined,
  );
  const image =
    logoUrl == null
      ? undefined
      : `url("${logoUrl.replace(/["\\]/gu, "\\$&")}")`;
  const declared =
    image === undefined ? (
      <Icon
        name={glyph ?? fallback}
        fallback={fallback}
        className="size-full"
        aria-hidden="true"
      />
    ) : (
      <span
        data-provider-logo={logoUrl}
        className="inline-block size-full shrink-0 bg-current"
        style={{
          maskImage: image,
          WebkitMaskImage: image,
          maskRepeat: "no-repeat",
          WebkitMaskRepeat: "no-repeat",
          maskPosition: "center",
          WebkitMaskPosition: "center",
          maskSize: "contain",
          WebkitMaskSize: "contain",
        }}
      />
    );
  const CustomIcon = slot?.icon;
  return (
    <span
      className={cn(
        "inline-flex size-6 min-h-max min-w-max shrink-0 items-center justify-center",
        className,
      )}
      style={
        isOpenCodeProvider(providerId)
          ? {
              color: `light-dark(${OPENCODE_ICON_TINT.light}, ${OPENCODE_ICON_TINT.dark})`,
            }
          : tint != null &&
              isPresentationTintColor(tint.light) &&
              isPresentationTintColor(tint.dark)
            ? { color: `light-dark(${tint.light.trim()}, ${tint.dark.trim()})` }
            : undefined
      }
      role={ariaLabel ? "img" : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaHidden ?? (ariaLabel ? undefined : true)}
    >
      {slot !== undefined &&
      CustomIcon !== undefined &&
      !ancestors.includes(providerKey) ? (
        <ProviderIconAncestors.Provider value={[...ancestors, providerKey]}>
          <ProviderIconErrorBoundary
            key={`${slot.pluginId}:${slot.generation}:${providerKey}`}
            fallback={declared}
          >
            <CustomIcon className="size-full" />
          </ProviderIconErrorBoundary>
        </ProviderIconAncestors.Provider>
      ) : (
        declared
      )}
    </span>
  );
}
