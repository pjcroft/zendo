import type { RoomPluginApi } from "@cloudroom/plugin-sdk";
import * as contract from "./src/usage-contract.js";
import {
  DEFAULT_WARROOM_USAGE_SERVICE_URL,
  DEFAULT_WARROOM_USAGE_TOKEN,
  WarRoomUsageSource,
  type WarRoomUsageConfig,
} from "./src/usage-quotas.js";

// War Room tweak #17: a SHARED provider-usage source backed by the
// War Room server's /usage-quotas endpoint (the warroom-receipts
// service). Paul's Claude Pro and Antigravity logins live on warroom,
// which is not an enrolled desktop host, so the popover's host-scoped
// sources can only ever measure the Mac — where he has no logins — and
// the card failed with "Couldn't load usage." This source registers
// the server-side quotas as shared resources; the popover renders
// them under their own "War Room server" entry in its machine
// selector, separate from the Mac's entry and its failures.
//
// The settings default to the same service URL + token the Receipts
// feature ships with (apps/app/src/lib/receipts.ts), so there is
// nothing new to enter; they exist so the values have one visible
// place to change. See src/usage-quotas.ts for why the receipts
// config itself cannot be read from here.
export default async function warRoomUsagePlugin(
  room: RoomPluginApi,
): Promise<void> {
  const settings = room.settings.define({
    serviceUrl: {
      type: "string",
      label: "Usage service URL",
      description:
        "The Zendo server service that collects subscription quotas (the same service Receipts uses). Clearing it disables this source.",
      default: DEFAULT_WARROOM_USAGE_SERVICE_URL,
    },
    token: {
      type: "string",
      label: "Usage service token",
      description: "Bearer token for that service.",
      default: DEFAULT_WARROOM_USAGE_TOKEN,
    },
  });

  let config: WarRoomUsageConfig = {
    serviceUrl: DEFAULT_WARROOM_USAGE_SERVICE_URL,
    token: DEFAULT_WARROOM_USAGE_TOKEN,
  };
  const applySettings = (values: { serviceUrl: string; token: string }) => {
    config = { serviceUrl: values.serviceUrl, token: values.token };
  };
  applySettings(await settings.get());
  settings.onChange(applySettings);

  const source = new WarRoomUsageSource(() => config);
  room.rpc.register(
    contract.usageSourceRpcContract,
    {
      [contract.usageListMethod]: () => source.listResources(),
      [contract.usageFetchMethod]: (input: {
        resourceId: string;
        refresh: boolean;
      }) => source.getResource(input),
    },
    {
      experimental_discoverable: true,
      experimental_description:
        "Zendo server usage (Claude Pro, Antigravity, OpenRouter, Codex), collected on the server and shared with every client. Inventory is static metadata; a fetch reads the server's cached quota endpoint.",
    },
  );
}
