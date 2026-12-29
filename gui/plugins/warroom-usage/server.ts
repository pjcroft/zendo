import type { RoomPluginApi } from "@cloudroom/plugin-sdk";
import * as contract from "./src/usage-contract.js";
import {
  listWarRoomUsageResources,
  WarRoomUsageSource,
} from "./src/usage-quotas.js";

/**
 * War Room tweak #17: the shared Zendo-server usage source.
 *
 * Build 84 removed both receipts settings. The core reads the token on the
 * server on every attempt, and this plugin reaches that route through the
 * app's real authenticated Core channel. No token crosses the plugin or UI.
 */
export default function warRoomUsagePlugin(api: RoomPluginApi) {
  const source = new WarRoomUsageSource((_url, init) =>
    fetch(
      `${api.server.loopbackBaseUrl}/api/v1/plugins/warroom-usage/http/usage-quotas`,
      {
        ...init,
        headers: { ...api.server.experimental_loopbackHeaders },
      },
    ),
  );

  api.http.route("GET", "/usage-quotas", async (c) => {
    try {
      const response = await fetch(
        `${api.server.loopbackBaseUrl}/api/v1/cloudroom/warroom/usage-quotas`,
        {
          headers: {
            ...api.server.experimental_loopbackHeaders,
            Accept: "application/json",
          },
          signal: c.req.raw.signal,
        },
      );
      return new Response(response.body, {
        status: response.status,
        headers: {
          "Content-Type":
            response.headers.get("Content-Type") ?? "application/json",
        },
      });
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : "Usage service unreachable" }, 503);
    }
  });

  api.rpc.register(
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
        "Zendo server usage (Claude Pro, Antigravity, OpenRouter, Codex), collected by the Core and shared with every client. Inventory is static metadata; a fetch reads the server's cached quota endpoint.",
    },
  );
}
