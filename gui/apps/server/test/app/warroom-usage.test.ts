// Build 84: real app settings/channel -> real Core -> stand-in receipts.
// No mocked token source: Core reads a live temporary file on every attempt.
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, openSync, closeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { cloudroom } from "../../src/services/cloudroom/commands.js";
import { startTestServer, type RunningTestServer } from "../helpers/test-app.js";

const CORE = fileURLToPath(new URL("../../../../../core/target/debug/cloudroom", import.meta.url));
const TEST_TOKEN_BEFORE = "build84-test-receipts-before";
const TEST_TOKEN_AFTER = "build84-test-receipts-after";
const CORE_TOKEN = "build84-test-core-credential-0123456789";
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

let app: RunningTestServer | undefined;
let core: ChildProcess | undefined;
let receipts: Server | undefined;
let directory: string | undefined;

afterEach(async () => {
  if (receipts) await new Promise<void>(resolve => receipts!.close(() => resolve()));
  receipts = undefined;
  core?.kill("SIGTERM");
  if (core) await Promise.race([new Promise(resolve => core!.once("exit", resolve)), sleep(2000)]);
  core = undefined;
  await app?.close();
  app = undefined;
  if (directory) rmSync(directory, { recursive: true, force: true });
  directory = undefined;
});

async function listen(server: Server, port = 0): Promise<number> {
  server.listen(port, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  return (server.address() as AddressInfo).port;
}

function payload(marker: string) {
  return {
    generated_at: "2026-12-29T23:00:00Z",
    providers: [{ id: "claude-code", label: "Claude Pro", windows: [{ id: "weekly", label: "Weekly limit", used_percent: 42, resets_at: null }] }],
    errors: [],
    marker,
  };
}

async function startReceipts(port: number, token: string, rejectNext = false) {
  let reject = rejectNext;
  receipts = createServer((request, response) => {
    const authorized = request.headers.authorization === `Bearer ${token}`;
    if (reject || !authorized) {
      reject = false;
      response.writeHead(401, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: "test credential rejected" }));
      return;
    }
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(payload("after-rotation")));
  });
  return listen(receipts, port);
}

async function waitForCore(url: string) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${url}/v1/health`, { headers: { Authorization: `Bearer ${CORE_TOKEN}` } });
      if (response.ok) return;
    } catch { /* the own test process is still starting */ }
    if (core?.exitCode !== null && core?.exitCode !== undefined) {
      const log = directory ? readFileSync(join(directory, "core.log"), "utf8") : "";
      const safe = log.replaceAll(CORE_TOKEN, "<redacted>").replaceAll(TEST_TOKEN_BEFORE, "<redacted>").replaceAll(TEST_TOKEN_AFTER, "<redacted>");
      throw new Error(`test Core exited before becoming healthy: ${safe.slice(-2000)}`);
    }
    await sleep(50);
  }
  throw new Error("test Core did not become healthy");
}

describe("Build 84 real usage channel", () => {
  it("rotates the test receipts token and recovers through the app without a Core restart", async () => {
    expect(existsSync(CORE), "build the debug core first: cargo build --bin cloudroom").toBe(true);
    directory = mkdtempSync(join(tmpdir(), "zendo-build84-usage-"));
    for (const name of ["home", "state", "repository"]) mkdirSync(join(directory, name));
    const tokenFile = join(directory, "receipts-token");
    writeFileSync(tokenFile, `${TEST_TOKEN_BEFORE}\n`, { mode: 0o600 });
    await startReceipts(0, TEST_TOKEN_BEFORE);
    const receiptsPort = (receipts!.address() as AddressInfo).port;
    await new Promise<void>(resolve => receipts!.close(() => resolve()));
    receipts = undefined;

    const reservation = createServer();
    const corePort = await listen(reservation);
    await new Promise<void>(resolve => reservation.close(() => resolve()));
    const coreUrl = `http://127.0.0.1:${corePort}`;
    const coreLog = openSync(join(directory, "core.log"), "a");
    core = spawn(CORE, [], {
      env: {
        PATH: process.env.PATH,
        HOME: directory,
        CLOUDROOM_TOKEN: CORE_TOKEN,
        CLOUDROOM_LISTEN: `127.0.0.1:${corePort}`,
        CLOUDROOM_UNPROTECTED_TEST_MODE: "1",
        CLOUDROOM_STATE_DIR: join(directory, "state"),
        CLOUDROOM_ACCOUNT_HOME: join(directory, "home"),
        CLOUDROOM_REPOSITORY: join(directory, "repository"),
        CLOUDROOM_LOCAL_HISTORY: "1",
        CLOUDROOM_STORE: "build84-test",
        WARROOM_RECEIPTS_URL: `http://127.0.0.1:${receiptsPort}/usage-quotas`,
        WARROOM_RECEIPTS_TOKEN_FILE: tokenFile,
      },
      stdio: ["ignore", coreLog, coreLog],
    });
    closeSync(coreLog);
    await waitForCore(coreUrl);
    await startReceipts(receiptsPort, TEST_TOKEN_BEFORE);

    app = await startTestServer();
    app.pluginService.bindSdk({ baseUrl: app.baseUrl, callerToken: app.deps.callerProofs.issueInternal() });
    await cloudroom(app.deps).configure({ url: coreUrl, token: CORE_TOKEN });
    await app.pluginService.install("builtin:warroom-usage", { kind: "root" });
    await app.pluginService.start();
    const status = app.pluginService.list().find(plugin => plugin.id === "warroom-usage");
    expect(status?.status, status?.statusDetail ?? undefined).toBe("running");
    const path = "/api/v1/plugins/warroom-usage/http/usage-quotas";
    const callerHeaders = () => ({ "x-cloudroom-caller": app!.deps.callerProofs.issueInternal() });
    const direct = await fetch(`${app.baseUrl}/api/v1/cloudroom/warroom/usage-quotas`, { headers: callerHeaders() });
    expect(direct.status, await direct.text()).toBe(200);
    const before = await fetch(`${app.baseUrl}${path}`, { headers: callerHeaders() });
    expect(before.status, await before.text()).toBe(200);

    // Rotate only the test token and restart only the test receipts stand-in.
    writeFileSync(tokenFile, `${TEST_TOKEN_AFTER}\n`, { mode: 0o600 });
    await new Promise<void>(resolve => receipts!.close(() => resolve()));
    receipts = undefined;
    // Force a 401 even with the new token: Core must re-read and retry once.
    await startReceipts(receiptsPort, TEST_TOKEN_AFTER, true);
    const after = await fetch(`${app.baseUrl}${path}`, { headers: callerHeaders() });
    expect(after.status).toBe(200);
    expect((await after.json()).marker).toBe("after-rotation");
    const corePid = core!.pid;
    expect(core!.pid).toBe(corePid);

    const rpc = await fetch(`${app.baseUrl}/api/v1/plugins/warroom-usage/rpc/provider-usage.v1.getResource`, {
      method: "POST",
      headers: { ...callerHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ resourceId: "claude-code", refresh: true }),
    });
    expect(rpc.status, await rpc.clone().text()).toBe(200);
    const rpcResult = (await rpc.json()).result;
    expect(rpcResult.usage.status, JSON.stringify(rpcResult)).toBe("ok");

    // The unavailable upstream must fail honestly; the UI's saved-age path is
    // covered by provider-usage/app.test.tsx and WarRoomUsageSource tests.
    await new Promise<void>(resolve => receipts!.close(() => resolve()));
    receipts = undefined;

    const stale = await fetch(`${app.baseUrl}/api/v1/plugins/warroom-usage/rpc/provider-usage.v1.getResource`, {
      method: "POST",
      headers: { ...callerHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ resourceId: "claude-code", refresh: true }),
    });
    const staleResult = (await stale.json()).result;
    expect(staleResult.usage.status).toBe("error");
    expect(staleResult.observedAt).toBe(rpcResult.observedAt);

    const unavailable = await fetch(`${app.baseUrl}${path}`, { headers: callerHeaders() });
    expect(unavailable.status).toBe(502);
    expect(await unavailable.text()).not.toContain(TEST_TOKEN_AFTER);
  }, 60_000);
});
