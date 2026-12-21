// Linked folders over the real HTTP surface, guard included.
//
// Build 64's tests ran the engine and the server script against two
// real folders, and every one of them passed — while Paul's MacBook
// synced nothing, because the cloud-thread guard in front of these
// routes refused every POST as native execution and the card swallowed
// the 409. The engine was never the broken part. So this file starts
// where the card starts: a POST to the Mac server for an ordinary cloud
// thread, through the guard, the route, the service and the engine, to
// a fixture Core that runs the command the way the real one does
// (`/bin/bash -lc`, hex in, hex out — core/src/mac/mod.rs). A file the
// agent wrote on the server has to land in the folder on this Mac, and
// a Mac edit has to go back up.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cloudroomThreads, createThread } from "@cloudroom/db";
import { cloudroom } from "../../src/services/cloudroom/commands.js";
import {
  createTestAppHarness,
  type TestAppHarness,
} from "../helpers/test-app.js";
import {
  seedHost,
  seedPrimaryHost,
  seedProjectWithSource,
} from "../helpers/seed.js";

let harness: TestAppHarness | undefined;
let cleanupCore: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanupCore?.();
  cleanupCore = undefined;
  await harness?.cleanup();
  harness = undefined;
});

/** Core's `/v1/vm/run`, faithfully: a login shell, hex stdin, hex out. */
function runOnVm(body: { command: string; stdin?: string; cwd?: string }) {
  return new Promise<{ code: number | null; stdout: string; stderr: string; truncated: boolean }>(
    (resolve) => {
      const child = spawn("/bin/bash", ["-lc", body.command], {
        ...(body.cwd ? { cwd: body.cwd } : {}),
      });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
      child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
      child.on("close", (code) =>
        resolve({
          code,
          stdout: Buffer.concat(out).toString("hex"),
          stderr: Buffer.concat(err).toString("hex"),
          truncated: false,
        }),
      );
      child.stdin.end(Buffer.from(body.stdin ?? "", "hex"));
    },
  );
}

async function world(workspace?: { shape: string; workspace_id: string }) {
  harness = await createTestAppHarness();
  const host = seedHost(harness.deps);
  seedPrimaryHost(harness.deps, host.id);
  const mac = mkdtempSync(join(tmpdir(), "zendo-lf-mac-"));
  const server = mkdtempSync(join(tmpdir(), "zendo-lf-server-"));
  const { project } = seedProjectWithSource(harness.deps, {
    hostId: host.id,
    path: mac,
    name: "test",
  });
  const calls: string[] = [];
  const core = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString("utf8");
    const body = text ? JSON.parse(text) : null;
    const url = req.url ?? "";
    const json = (value: unknown, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(value));
    };
    if (url === "/v1/vm/run") {
      calls.push("vm/run");
      return json(await runOnVm(body));
    }
    if (/^\/v1\/sessions\/[^/]+\/workspace$/.test(url))
      return json({ path: server, branch: null, head: null, shape: workspace?.shape ?? "project", workspace_id: workspace?.workspace_id ?? `bb_${project.id}` });
    if (url === "/v1/health" || url === "/v1/ready") return json({ ok: true, ready: true });
    if (url.startsWith("/v1/capabilities"))
      return json({ version: 1, repository: "/code", stop: true, resume: true, launch_settings: true, direct_workspaces: true, workspaces: true, harnesses: [{ id: "opencode", model: "hy4-Flash-Free", reasoning_levels: ["low","medium"], models: [{ model: "hy4-Flash-Free", reasoning_levels: ["low","medium"] }] }] });
    if (url.includes("/stream")) {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end();
      return;
    }
    return json({});
  });
  core.listen(0, "127.0.0.1");
  await once(core, "listening");
  const address = core.address();
  if (!address || typeof address === "string") throw new Error("fixture did not listen");
  const url = `http://127.0.0.1:${address.port}`;
  const service = cloudroom(harness.deps);
  await service.configure({ url, token: "x".repeat(40) });
  cleanupCore = async () => {
    service.stop();
    core.closeAllConnections();
    await new Promise<void>((resolve) => core.close(() => resolve()));
  };
  const thread = createThread(harness.db, harness.deps.hub, {
    projectId: project.id,
    providerId: "acp-opencode",
    executionTarget: "cloud",
    status: "idle",
    title: "Ordinary cloud thread",
  });
  harness.db
    .insert(cloudroomThreads)
    .values({
      threadId: thread.id,
      coreUrl: url,
      sessionId: "cr_linkedfoldertest",
      startRequestId: "linkedfoldertest",
      model: "hy4-Flash-Free",
      reasoning: "medium",
    })
    .run();
  return { mac, server, project, thread, calls };
}

const call = (path: string, init?: RequestInit) =>
  harness!.app.fetch(new Request(`http://test${path}`, init));
const post = (body: unknown = {}): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

describe("linked folder routes for a cloud thread", { timeout: 60_000 }, () => {
  it("carries the agent's file back to the picked folder, then Paul's edit up", async () => {
    const { mac, server, thread, calls } = await world();
    writeFileSync(join(server, "index.html"), "<h1>from the agent</h1>\n");
    mkdirSync(join(server, "css"));
    writeFileSync(join(server, "css", "site.css"), "body { color: red; }\n");
    const base = `/api/v1/threads/${thread.id}/linked-folder`;

    // The read always worked; it's the POSTs the guard refused.
    const before = (await (await call(base)).json()) as Record<string, unknown>;
    expect(before.kind).toBe("linked");
    expect(before.lastSync).toBeNull();

    const synced = await call(`${base}/sync`, post());
    expect(synced.status).toBe(200);
    const status = (await synced.json()) as {
      lastError: string | null;
      lastSync: { downloaded: number; uploaded: number } | null;
      serverPath: string;
    };
    expect(status.lastError).toBeNull();
    expect(status.lastSync?.downloaded).toBe(2);
    expect(status.serverPath).toBe(server);
    expect(readFileSync(join(mac, "index.html"), "utf8")).toBe("<h1>from the agent</h1>\n");
    expect(readFileSync(join(mac, "css", "site.css"), "utf8")).toBe("body { color: red; }\n");
    expect(calls.length).toBeGreaterThan(0);

    // Paul edits here; the next sync carries it up rather than
    // overwriting him with the server's older copy.
    writeFileSync(join(mac, "index.html"), "<h1>Paul's edit</h1>\n");
    const again = (await (await call(`${base}/sync`, post())).json()) as {
      lastError: string | null;
      lastSync: { downloaded: number; uploaded: number; conflicts: unknown[] } | null;
    };
    expect(again.lastError).toBeNull();
    expect(again.lastSync?.uploaded).toBe(1);
    expect(again.lastSync?.conflicts).toEqual([]);
    expect(readFileSync(join(server, "index.html"), "utf8")).toBe("<h1>Paul's edit</h1>\n");
  });

  it("lets the other two folder choices through the same guard", async () => {
    const { mac, server, thread } = await world();
    writeFileSync(join(server, "index.html"), "hi\n");
    const base = `/api/v1/threads/${thread.id}/linked-folder`;
    await call(base);

    const serverOnly = await call(`${base}/server-only`, post());
    expect(serverOnly.status).toBe(200);
    expect(((await serverOnly.json()) as { kind: string }).kind).toBe("server-only");

    // Linking again syncs straight away, so the folder Paul just
    // picked isn't left empty waiting for a later trigger.
    const linked = await call(`${base}/link`, post({ macPath: mac }));
    expect(linked.status).toBe(200);
    const status = (await linked.json()) as {
      kind: string;
      lastError: string | null;
      lastSync: { downloaded: number } | null;
    };
    expect(status.kind).toBe("linked");
    expect(status.lastError).toBeNull();
    expect(status.lastSync?.downloaded).toBe(1);
    expect(readFileSync(join(mac, "index.html"), "utf8")).toBe("hi\n");
  });

  it("gives a check copy no folder at all, and never tries to sync it", async () => {
    const { server, thread, calls, project } = await world({
      shape: "project",
      workspace_id: "at-check-0123456789abcdef",
    });
    writeFileSync(join(server, "index.html"), "the checker's copy\n");
    const base = `/api/v1/threads/${thread.id}/linked-folder`;
    // Opening the child reads this first. "none" means the provider
    // renders no pill or banner and fires no opening sync.
    const status = (await (await call(base)).json()) as Record<string, unknown>;
    expect(status.kind).toBe("none");
    expect(status.lastError).toBeNull();
    expect(calls).toEqual([]);
    // Even a direct sync press can't turn scratch into a candidate:
    // no command reaches the core, and the project's record isn't
    // poisoned with a failure its real threads would then show.
    const synced = (await (await call(`${base}/sync`, post())).json()) as Record<string, unknown>;
    expect(synced.kind).toBe("none");
    expect(calls).toEqual([]);
    expect(project.id).toBeTruthy();
  });

  it("still refuses a native action for the same cloud thread", async () => {
    const { thread } = await world();
    const refused = await call(`/api/v1/threads/${thread.id}/retry`, post());
    expect(refused.status).toBe(409);
  });
});
