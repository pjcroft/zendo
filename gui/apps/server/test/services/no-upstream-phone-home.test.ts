import { existsSync, readdirSync, readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { CLOUD_HARNESSES } from "../../src/services/cloudroom/events.js";
import { publicMarketplaceFetch } from "../../src/services/plugin-catalog/marketplace-http.js";
import {
  BUNDLED_PLUGINS,
  RETIRED_BUNDLED_PLUGIN_NAMES,
} from "../../src/services/plugins/builtin-registry.js";
import { createTelemetryService } from "../../src/services/system/telemetry.js";
import { createTestAppHarness, testLogger } from "../helpers/test-app.js";
import {
  isUpstreamUrl,
  networkCallSiteProblems,
  shippedSourceFiles,
  upstreamConstantProblems,
  upstreamMentionProblems,
} from "../helpers/upstream-hosts.js";

// node:http and node:https, wrapped before anything under test imports them.
// The marketplace transport takes `request` from node:https by name, so
// spying on the module object after the fact would watch a function nobody
// calls any more; vi.mock is what reaches the binding the code actually
// holds. Upstream requests are recorded and then refused locally, so a test
// that proves the spy bites never puts a packet on the wire, and everything
// else passes through untouched because the harness really does serve HTTP.
const nodeNetwork = vi.hoisted(() => {
  const calls: string[] = [];
  // Kept in step with isUpstreamUrl in helpers/upstream-hosts.ts, which this
  // hoisted block runs too early to import.
  const upstreamHostname =
    /^(?:.+\.)?(?:cloudroom\.(?:dev|run|com|io|ai|app|net|co|org)|getbb\.app)$/;
  const targetOf = (args: readonly unknown[]): string => {
    const first = args[0];
    if (first instanceof URL) return first.href;
    if (typeof first === "string") return first;
    if (first !== null && typeof first === "object") {
      const options = first as Record<string, unknown>;
      const host = String(options.hostname ?? options.host ?? "localhost");
      const protocol = String(options.protocol ?? "https:");
      const port = options.port === undefined ? "" : `:${String(options.port)}`;
      return `${protocol}//${host}${port}${String(options.path ?? "/")}`;
    }
    return String(first);
  };
  const blocked = (url: string, autoEnd: boolean) => {
    const handlers = new Map<string, ((error: Error) => void)[]>();
    let failed = false;
    const fail = () => {
      if (failed) return;
      failed = true;
      const error = new Error(`blocked upstream request in test: ${url}`);
      for (const handler of handlers.get("error") ?? []) handler(error);
    };
    const request = {
      once(event: string, handler: (error: Error) => void) {
        handlers.set(event, [...(handlers.get(event) ?? []), handler]);
        return request;
      },
      on(event: string, handler: (error: Error) => void) {
        return request.once(event, handler);
      },
      end() {
        queueMicrotask(fail);
        return request;
      },
      write: () => true,
      destroy: () => request,
      abort: () => {},
      setHeader: () => request,
      setTimeout: () => request,
    };
    // get() ends the request for the caller, so the refusal has to arrive
    // without an end() of its own. A microtask still leaves the caller its
    // synchronous chance to attach an error handler first.
    if (autoEnd) queueMicrotask(fail);
    return request;
  };
  const wrap =
    (label: string, original: (...args: never[]) => unknown, autoEnd = false) =>
    (...args: unknown[]) => {
      const url = targetOf(args);
      calls.push(`${label} ${url}`);
      const hostname = URL.canParse(url) ? new URL(url).hostname : url;
      if (upstreamHostname.test(hostname.toLowerCase())) {
        return blocked(url, autoEnd);
      }
      return original(...(args as never[]));
    };
  return { calls, wrap };
});

vi.mock("node:https", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:https")>();
  const request = nodeNetwork.wrap("https.request", actual.request);
  const get = nodeNetwork.wrap("https.get", actual.get, true);
  return {
    ...actual,
    request,
    get,
    default: { ...actual, request, get },
  };
});

vi.mock("node:http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:http")>();
  const request = nodeNetwork.wrap("http.request", actual.request);
  const get = nodeNetwork.wrap("http.get", actual.get, true);
  return {
    ...actual,
    request,
    get,
    default: { ...actual, request, get },
  };
});

const upstreamNodeCalls = (): string[] =>
  nodeNetwork.calls.filter((call) =>
    isUpstreamUrl(call.slice(call.indexOf(" ") + 1)),
  );

// Build 65's promise, checked from both sides. This test starts the server
// with fetch and node:http/https intercepted, runs the real telemetry
// service with every switch on, starts the marketplace's periodic refresh
// the way start-server.ts does, and then asks for the local surfaces that
// used to phone home on their own. The source scan further down covers what
// no runtime test can: code this process never loads, and timers it does
// not wait around for. Account-gated calls are not exempted here either:
// with no saved account (Paul's self-hosted setup) they must refuse before
// fetching.
it("starts and serves local surfaces without reaching upstream", async () => {
  nodeNetwork.calls.length = 0;
  const calls: string[] = [];
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => {
      calls.push(String(input instanceof Request ? input.url : input));
      return new Response("{}", {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
  let harness: Awaited<ReturnType<typeof createTestAppHarness>> | undefined;
  try {
    harness = await createTestAppHarness();
    // The harness injects a no-op telemetry service, which would prove
    // nothing about the real one. So build the real one here with the
    // environment and the stored setting both saying yes, feed it the
    // startup event start-server.ts sends, and flush it every way shutdown
    // does. Build 65 deleted the sender, so there is nothing to send with.
    const telemetry = await createTelemetryService({
      appSurface: "desktop",
      appVersion: "test",
      dataDir: harness.config.dataDir,
      enabled: true,
      telemetryEnabled: true,
      logger: testLogger,
    });
    telemetry.capture({
      name: "app_started",
      properties: { update_needs_password: false },
    });
    telemetry.recordFeatureUsage("local", { slash_skill: 1 });
    telemetry.flushHourly();
    await telemetry.flush();
    expect(telemetry.isEnabled()).toBe(false);
    expect(telemetry.pendingCount()).toBe(0);
    // The marketplace is the one startup timer that used to reach upstream
    // on its own, every two hours and once at start, and it does it through
    // node:https rather than fetch. Start it exactly as start-server.ts
    // does, then also run a refresh to completion so the assertion does not
    // depend on how the timer happened to be scheduled.
    harness.pluginCatalogService.startPeriodicRefresh();
    await harness.pluginCatalogService.refreshMarketplaces();
    const paths = [
      "/api/v1/cloudroom/wrapped?month=2026-11&utcOffsetMinutes=0",
      "/api/v1/cloudroom/time-in-app",
      "/api/v1/system/config",
      "/api/v1/cloudroom/account",
      "/api/v1/cloudroom/popups",
    ];
    for (const path of paths) {
      // Hono's request() may answer synchronously, so there's no
      // promise to hang .catch() on. A surface that throws still
      // counts: what matters is whether it fetched upstream first.
      try {
        await harness.app.request(path);
      } catch {
        // The fetch log below is the assertion, not the status.
      }
    }
    // Build 65, second half: upstream's paid provider is deleted, not
    // hidden. Its bridge fetched upstream's model list in a child
    // process when asked for models, signed out -- a fetch this mock
    // can't see, which is why the first version of this test missed it.
    // So ask the questions that used to wake it: the picker list, the
    // model list for its own id (a stale saved pick sends exactly
    // that), and its account route. The picker must not name it, the
    // stale pick must get a real provider's answer instead of a
    // discovery attempt, and the route must not exist.
    const options = await harness.app.request(
      "/api/v1/system/execution-options?providerId=uncensored",
    );
    expect(options.status).toBe(200);
    const body = (await options.json()) as {
      providers?: { id: string }[];
      models?: { model: string }[];
    };
    expect((body.providers ?? []).map((provider) => provider.id)).not.toContain(
      "uncensored",
    );
    expect(
      (body.models ?? []).filter((model) =>
        model.model.startsWith("uncensored/"),
      ),
    ).toEqual([]);
    const gone = await harness.app.request(
      "/api/v1/cloudroom/account/uncensored",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "status" }),
      },
    );
    expect(gone.status).toBe(404);
    await harness.app.request("/api/v1/cloudroom/bug-reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "local only" }),
    });
    // Give any stray timer a chance to betray itself.
    await new Promise((resolve) => setTimeout(resolve, 250));
    // Every upstream host, not just the website: cloudroom.run and
    // getbb.app used to sail straight through this assertion.
    expect(calls.filter(isUpstreamUrl)).toEqual([]);
    expect(upstreamNodeCalls()).toEqual([]);
  } finally {
    fetchMock.mockRestore();
    harness?.pluginCatalogService.stopPeriodicRefresh();
    await harness?.cleanup();
  }
}, 30_000);

// A spy nobody has seen fire is decoration. These are the real transports:
// the marketplace's own node:https fetch, aimed at the manifest URL the
// config still defaults to, and a plain node:http request to the relay.
// Both have to be caught and refused here, in the test, with no packet
// leaving the machine.
it("catches upstream requests made through node:https and node:http", async () => {
  nodeNetwork.calls.length = 0;
  await expect(
    publicMarketplaceFetch(
      "https://www.cloudroom.dev/marketplace/v2/marketplace.json",
      {},
    ),
  ).rejects.toThrow("blocked upstream request in test");
  const relay = httpRequest("http://some-mac.cloudroom.run/ping");
  const refused = new Promise<Error>((resolve) => relay.once("error", resolve));
  relay.end();
  expect((await refused).message).toContain("blocked upstream request in test");
  expect(upstreamNodeCalls()).toEqual([
    "https.request https://www.cloudroom.dev/marketplace/v2/marketplace.json",
    "http.request http://some-mac.cloudroom.run/ping",
  ]);
  nodeNetwork.calls.length = 0;
});

const guiRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
let shipped: Map<string, string> | undefined;
const shippedFiles = (): Map<string, string> =>
  (shipped ??= shippedSourceFiles(guiRoot));

// The scan the runtime test cannot replace. It reads the desktop app, the
// renderer, the plugins and the startup wiring, none of which the harness
// loads, and it does not care how long a timer waits before it fires.
it("ships no unlisted upstream hostname, URL constant use or call site", () => {
  const files = shippedFiles();
  expect(files.size).toBeGreaterThan(1_000);
  expect(upstreamMentionProblems(files)).toEqual([]);
  expect(upstreamConstantProblems(files)).toEqual([]);
  expect(networkCallSiteProblems(files)).toEqual([]);
}, 30_000);

// The counterexamples, run against the real tree rather than a toy one, so
// the proof is that this scan would have caught the change in this codebase.
// Each mutation lives only in a copied map; no bad code is written anywhere.
it("fails on a minute timer that pings upstream, however it is spelled", () => {
  const files = shippedFiles();
  const mutated = (file: string, change: (text: string) => string) => {
    const copy = new Map(files);
    copy.set(file, change(copy.get(file) ?? ""));
    return copy;
  };
  const start = "apps/server/src/start-server.ts";

  // Spelled out, on the relay host the old assertion never looked for.
  const literal = mutated(
    start,
    (text) =>
      `${text}\nsetInterval(() => void fetch("https://cloudroom.run/ping"), 60_000);\n`,
  );
  expect(upstreamMentionProblems(literal).join("\n")).toContain(
    "unlisted upstream host cloudroom.run",
  );
  expect(networkCallSiteProblems(literal).join("\n")).toContain(
    `${start}: 1 fetch`,
  );

  // No hostname at all: the ping borrows the constant that already holds it.
  const borrowed = mutated(
    start,
    (text) =>
      `import { HOSTED_WEBSITE } from "./services/cloudroom/protocol.js";\n${text}\nsetInterval(() => void fetch(\`\${HOSTED_WEBSITE}/ping\`), 60_000);\n`,
  );
  expect(upstreamMentionProblems(borrowed)).toEqual([]);
  expect(upstreamConstantProblems(borrowed).join("\n")).toContain(
    "unlisted reference(s) to HOSTED_WEBSITE",
  );
  expect(networkCallSiteProblems(borrowed).join("\n")).toContain(
    `${start}: 1 fetch`,
  );

  // Hidden inside a file that already holds an upstream address, over
  // node:https so a fetch mock would never see it either.
  const relay = "apps/server/src/services/cloudroom/connect-relay.ts";
  const hidden = mutated(
    relay,
    (text) =>
      `import { request as httpsRequest } from "node:https";\n${text}\nsetInterval(() => httpsRequest(relay).end(), 60_000);\n`,
  );
  expect(upstreamMentionProblems(hidden)).toEqual([]);
  const pinProblems = networkCallSiteProblems(hidden).join("\n");
  expect(pinProblems).toContain(`${relay}: 1 timers`);
  expect(pinProblems).toContain("rawNetwork");

  // A listed comment quietly turned into a call. The host count for the
  // file does not change, which is why the list holds wording, not counts.
  const badge = "apps/app/src/components/sidebar/SidebarUpdatesBadge.tsx";
  const rewritten = mutated(badge, (text) =>
    text.replace(
      "// app/desktop updates (its download path leads to cloudroom.dev and would",
      'void fetch("https://cloudroom.dev/download/latest"); //',
    ),
  );
  const rewriteProblems = upstreamMentionProblems(rewritten).join("\n");
  expect(rewriteProblems).toContain("listed mention is gone");
  expect(rewriteProblems).toContain("unlisted upstream host cloudroom.dev");

  // A brand new file, and the dead predecessor host for good measure.
  const fresh = new Map(files);
  fresh.set(
    "apps/server/src/services/system/heartbeat.ts",
    'export const start = () => setInterval(() => void fetch("https://getbb.app/ping"), 60_000);\n',
  );
  expect(upstreamMentionProblems(fresh).join("\n")).toContain(
    "heartbeat.ts:1: unlisted upstream host getbb.app",
  );
}, 30_000);

// The runtime test above can't see a child process, so the deletion
// also gets checked where it happened: the source that ships. If an
// upstream merge or a reverted file brings the plugin, its gate, its
// account route or its endpoint back, this fails by name rather than
// waiting for somebody to notice a fetch. The one allowed mention is
// the retired-plugin entry, which is the migration that removes an
// installed copy on start. Local models that merely carry the word
// (Gemma/Qwen downloads) aren't the provider and aren't banned here.
it("ships no upstream paid provider, gate, route or endpoint", () => {
  expect(BUNDLED_PLUGINS.map((plugin) => plugin.name)).not.toContain(
    "provider-uncensored",
  );
  expect(RETIRED_BUNDLED_PLUGIN_NAMES.has("provider-uncensored")).toBe(true);
  expect(Object.keys(CLOUD_HARNESSES)).not.toContain("uncensored");

  const gui = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
  expect(existsSync(join(gui, "plugins", "provider-uncensored"))).toBe(false);
  expect(
    existsSync(
      join(gui, "apps/app/src/components/pickers/UncensoredGateDialog.tsx"),
    ),
  ).toBe(false);

  const banned = [
    "/api/uncensored",
    "/api/desktop/uncensored",
    "account/uncensored",
    "UncensoredGate",
    "checkUncensoredGate",
    "uncensored_gate",
    "room-plugin-provider-uncensored",
    "provider-uncensored",
  ];
  const skip = new Set([
    "node_modules",
    "dist",
    ".bundled-runtime",
    ".turbo",
    "generated",
    "release.noindex",
  ]);
  const allowed = "apps/server/src/services/plugins/builtin-registry.ts";
  const hits: string[] = [];
  const scan = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!skip.has(entry.name)) scan(join(dir, entry.name));
        continue;
      }
      // Tests name the thing they're proving absent; shipped code may not.
      if (!/\.(ts|tsx|js|mjs|json|md|svg|yaml)$/.test(entry.name)) continue;
      if (/\.test\.|__tests__/.test(entry.name)) continue;
      const path = join(dir, entry.name);
      const rel = relative(gui, path);
      if (rel.includes("__tests__")) continue;
      const text = readFileSync(path, "utf8");
      for (const needle of banned) {
        if (needle === "provider-uncensored" && rel === allowed) continue;
        if (text.includes(needle)) hits.push(`${rel}: ${needle}`);
      }
    }
  };
  for (const tree of ["apps", "packages", "plugins"]) scan(join(gui, tree));
  for (const file of ["turbo.json", "pnpm-lock.yaml", "package.json"]) {
    const text = readFileSync(join(gui, file), "utf8");
    for (const needle of banned) {
      if (text.includes(needle)) hits.push(`${file}: ${needle}`);
    }
  }
  expect(hits).toEqual([]);
}, 30_000);
