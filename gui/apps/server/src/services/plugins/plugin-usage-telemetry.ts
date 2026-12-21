import type { TelemetryService } from "../system/telemetry.js";

/** Real use of a plugin. Timers, event hooks, and install handlers are not use. */
export type PluginUsageKind = "tool" | "cli" | "mention" | "ui";

interface PluginRow {
  id: string;
  enabled: boolean;
  provenance: "builtin" | "catalog" | "direct";
  catalogMarketplaceName?: string | undefined;
}

/**
 * Zendo build 65: upstream counted plugin use and sent hourly totals plus a
 * daily snapshot of which plugins were on. Zendo counts nothing -- record,
 * start and stop are no-ops, so no timers run and no snapshot is ever built.
 */
export function createPluginUsageTelemetry(_args: {
  telemetry: TelemetryService;
  list: () => PluginRow[];
}) {
  return {
    record(_id: string, _kind: PluginUsageKind): void {},
    start(): void {},
    stop(): void {},
  };
}
