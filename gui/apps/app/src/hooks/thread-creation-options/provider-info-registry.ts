import { useEffect, useState } from "react";
import type { ProviderInfo } from "@cloudroom/domain";

// War Room tweak #22 (Fix 1): a persisted registry of every ProviderInfo
// the Mac's execution-options responses have ever produced, keyed by
// provider id and never deleted. On Paul's self-hosted Core the Core —
// not the Mac's late, partial probe — decides which harnesses exist, but
// the picker still needs each harness's ProviderInfo (display name, icon,
// capabilities) to draw its tab. The Mac is the only source of those, and
// it answers slowly and incompletely (OpenCode is installed-only there,
// so it appears only in by-name responses). Remembering every ProviderInfo
// ever seen lets the tab list be built from the Core's harness list the
// moment the Core answers, instead of waiting on the Mac.

const PROVIDER_INFO_REGISTRY_KEY = "warroom.providerInfoById";

function loadProviderInfoRegistry(): ReadonlyMap<string, ProviderInfo> {
  const registry = new Map<string, ProviderInfo>();
  try {
    const text = localStorage.getItem(PROVIDER_INFO_REGISTRY_KEY);
    if (!text) return registry;
    const parsed: unknown = JSON.parse(text);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return registry;
    }
    for (const [id, info] of Object.entries(parsed)) {
      if (
        info !== null &&
        typeof info === "object" &&
        (info as ProviderInfo).id === id
      ) {
        registry.set(id, info as ProviderInfo);
      }
    }
  } catch {
    // Storage unavailable or corrupt: the in-memory registry still applies.
  }
  return registry;
}

function saveProviderInfoRegistry(
  registry: ReadonlyMap<string, ProviderInfo>,
): void {
  try {
    localStorage.setItem(
      PROVIDER_INFO_REGISTRY_KEY,
      JSON.stringify(Object.fromEntries(registry)),
    );
  } catch {
    // Storage full or blocked: the in-memory registry still applies.
  }
}

/** Upserts every given ProviderInfo into the persisted registry (never deletes). */
export function useProviderInfoRegistry(
  infos: readonly ProviderInfo[],
): ReadonlyMap<string, ProviderInfo> {
  const [registry, setRegistry] = useState<ReadonlyMap<string, ProviderInfo>>(
    loadProviderInfoRegistry,
  );
  useEffect(() => {
    setRegistry((current) => {
      let next: Map<string, ProviderInfo> | null = null;
      for (const info of infos) {
        if (current.get(info.id) !== info) {
          next ??= new Map(current);
          next.set(info.id, info);
        }
      }
      if (next === null) return current;
      saveProviderInfoRegistry(next);
      return next;
    });
  }, [infos]);
  return registry;
}
