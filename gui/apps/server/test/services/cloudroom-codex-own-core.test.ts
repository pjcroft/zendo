import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { CodexAccounts } from "../../src/services/cloudroom/codex-accounts.js";
import { CloudRuntime } from "../../src/services/cloudroom/runtime.js";
import { createTestAppHarness } from "../helpers/test-app.js";

const token = "own-core-fixture-" + "x".repeat(40);
const blank = { email: null, plan: null, message: null, login_id: null, verification_url: null, user_code: null };

async function setup() {
  const harness = await createTestAppHarness();
  const core = { method: "subscription", state: "connected", busy: false, loginStarted: false, calls: [] as string[] };
  const status = () => core.loginStarted
    ? { ...blank, state: "waiting", login_id: "l1", verification_url: "https://auth.openai.com/codex/device", user_code: "ABCD-1234", auth_method: core.method }
    : { ...blank, state: core.state, email: "me@example.invalid", plan: "plus", auth_method: core.method };
  const server: Server = createServer(async (req, res) => {
    let text = ""; for await (const chunk of req) text += chunk;
    core.calls.push(`${req.method} ${req.url}`);
    const send = (code: number, body: unknown) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
    if (req.url === "/v1/capabilities") return send(200, { version: 1, repository: "/code/prepared", stop: true, resume: true, launch_settings: true, codex_auth: true, codex_auth_import: true, harnesses: [{ id: "codex", model: "test" }] });
    if (req.url === "/v1/accounts/codex") return send(200, status());
    if (req.url === "/v1/accounts/codex/method") {
      if (core.busy) return send(409, { code: "codex_auth_busy", error: "finish active Codex work before signing in" });
      core.method = (JSON.parse(text) as { method: string }).method;
      return send(202, status());
    }
    if (req.url === "/v1/accounts/codex/login") { core.loginStarted = true; return send(202, status()); }
    send(404, {});
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  await writeFile(join(harness.deps.config.dataDir, "cloudroom.json"), JSON.stringify({ url, token }), { mode: 0o600 });
  const request = async (path: string, body?: unknown) => {
    const response = await harness.app.request(`/api/v1/cloudroom/account${path}`, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  return { harness, core, request, cleanup: async () => { server.closeAllConnections(); server.close(); await harness.cleanup(); } };
}

it("reads and switches the Codex login on your own Core, with no Cloudroom account", async () => {
  const t = await setup();
  try {
    expect((await t.request("/codex")).body).toMatchObject({ state: "connected", auth_method: "subscription" });
    expect((await t.request("/codex/method", { method: "api_key" })).body).toMatchObject({ auth_method: "api_key" });
    expect(t.core.method).toBe("api_key");
    expect((await t.request("/codex")).body).toMatchObject({ auth_method: "api_key" });
    t.core.busy = true;
    const refused = await t.request("/codex/method", { method: "subscription" });
    expect(refused.status).toBe(409);
    expect(refused.body.message).toMatch(/Finish active Codex work/);
    expect(t.core.method).toBe("api_key");
  } finally { await t.cleanup(); }
});

it("shows what the Core reports even when this computer's login-copy helper fails", async () => {
  const t = await setup();
  try {
    // A sync setup left over from another Core makes the helper exit with an error.
    const sync = join(t.harness.deps.config.dataDir, "cloudroom-sync");
    await mkdir(sync, { recursive: true });
    await writeFile(join(sync, "config.json"), JSON.stringify({ connectionFile: join(t.harness.deps.config.dataDir, "cloudroom.json"), binding: ["https://old.example.invalid", null] }), { mode: 0o600 });
    const warn = vi.spyOn(t.harness.deps.logger, "warn");
    expect((await t.request("/codex")).body).toMatchObject({ state: "connected", auth_method: "subscription" });
    t.core.state = "missing";
    const missing = await t.request("/codex");
    expect(missing.status).toBe(200);
    expect(missing.body).toMatchObject({ state: "missing", auth_method: "subscription" });
    expect(JSON.stringify(warn.mock.calls)).toContain("login was not copied");
  } finally { await t.cleanup(); }
});

it("lists, adds and polls the Core's Codex account instead of answering 503", async () => {
  const t = await setup();
  try {
    const listed = await t.request("/codex-accounts", { action: "list" });
    expect(listed.status).toBe(200);
    expect(listed.body.accounts).toEqual([{ id: "core", name: "Cloud · ChatGPT subscription", email: "me@example.invalid", plan: "plus", inUse: false, error: null, credits: null, windows: [], cloud: true }]);
    expect((await t.request("/codex-accounts", { action: "use", id: null })).status).toBe(200);
    expect((await t.request("/codex-accounts", { action: "remove", id: "core" })).status).toBe(409);
    const started = await t.request("/codex-accounts", { action: "start" });
    expect(started.body).toMatchObject({ verificationUri: "https://auth.openai.com/codex/device", userCode: "ABCD-1234" });
    const poll = () => t.request("/codex-accounts", { action: "poll", sessionId: started.body.sessionId });
    expect((await poll()).body).toEqual({ status: "pending", message: null });
    t.core.loginStarted = false;
    expect((await poll()).body).toEqual({ status: "complete", message: null });
    expect(t.core.calls).toContain("POST /v1/accounts/codex/login");
  } finally { await t.cleanup(); }
});

it("keeps the Cloudroom account channel when a hosted account is signed in", async () => {
  const dir = await mkdtemp(join(tmpdir(), "codex-hosted-"));
  const sent: unknown[] = [];
  const accounts = new CodexAccounts(
    async (body) => { sent.push(body); return { selected: null, accounts: [] }; },
    async () => ({ userId: "member", website: "https://example.invalid" }) as never,
    join(dir, "accounts.json"),
    () => {},
    async () => null,
  );
  try {
    expect(await accounts.request({ action: "list" })).toEqual({ signedIn: true, accounts: [] });
    expect(sent).toEqual([{ action: "list" }]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it("counts only a URL-and-token connection with no website account as your own Core", async () => {
  const own = (saved: object | null) => CloudRuntime.prototype.selfHostedCore.call({ savedConnection: async () => saved } as never);
  expect(await own({ token: "t" })).toBe(true);
  expect(await own({ token: "t", account: {} })).toBe(false);
  expect(await own({ account: {} })).toBe(false);
  expect(await own(null)).toBe(false);
});
