// Add a folder over the real HTTP surface, guard included.
//
// Build 70 shipped this dialog with tests that all passed and a dialog
// Paul couldn't use. The core tests proved the folder logic, the
// component tests mocked fetch, and the warroom fixture talked straight
// to the Core — so nothing ever crossed the Mac server's cloud-thread
// guard, which refused the plan, the Mac-folder check and the move
// itself as native execution. That's the second feature that guard has
// eaten, after build 64's linked-folder sync, so this file does two
// things. It drives an ordinary cloud thread through the guard, the
// routes and the move engine to a fixture Core, for all three choices.
// And it walks the real app's route table, because a feature test only
// covers the feature somebody remembered to test: every mutating thread
// route now has to appear in CLOUD_THREAD_MUTATIONS, classified on
// purpose, or this file fails before Paul sees a dead button.
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cloudroomThreads, createServerOnlyProject, createThread, getProject, getThread, listEvents } from "@cloudroom/db";
import { linkFolderHere, linkedFolderStatus } from "../../src/services/linked-folder/service.js";
import { cloudroom } from "../../src/services/cloudroom/commands.js";
import { CLOUD_THREAD_MUTATIONS } from "../../src/services/cloudroom/routes.js";
import { createTestAppHarness, type TestAppHarness } from "../helpers/test-app.js";
import { seedHost, seedPrimaryHost } from "../helpers/seed.js";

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
  return new Promise<{ code: number | null; stdout: string; stderr: string; truncated: boolean }>((resolve) => {
    const child = spawn("/bin/bash", ["-lc", body.command], { ...(body.cwd ? { cwd: body.cwd } : {}) });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.on("close", (code) => resolve({ code, stdout: Buffer.concat(out).toString("hex"), stderr: Buffer.concat(err).toString("hex"), truncated: false }));
    child.stdin.end(Buffer.from(body.stdin ?? "", "hex"));
  });
}

async function world() {
  harness = await createTestAppHarness();
  const host = seedHost(harness.deps);
  seedPrimaryHost(harness.deps, host.id);
  const root = mkdtempSync(join(tmpdir(), "zendo-af-code-"));
  const calls: string[] = [];
  // session id -> workspace. Chats start in their own directory, the
  // way build 70's Core makes them; a continuation lands in the
  // project folder and carries the conversation as a file.
  const sessions = new Map<string, { id: string; path: string; shape: string; boundary?: unknown }>();
  const workspaces = new Map<string, string>();
  const boundaries = new Map<string, { mode: string; folders: string[] }>();
  const sessionJson = (id: string) => {
    const w = sessions.get(id)!;
    return {
      session_id: id, harness: "opencode", state: "idle", native_id: null,
      current_request: null, last_sequence: 0, queue: [], workspace: { id: w.id, path: w.path },
      receipts: { [`start-${id}`]: { request_id: `start-${id}`, command: "start", state: "completed", input: { harness: "opencode", model: "hy4-Flash-Free" }, workspace: { id: w.id, path: w.path } } },
    };
  };
  const core = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const url = (req.url ?? "").split("?")[0]!;
    calls.push(`${req.method} ${url}`);
    const json = (value: unknown, status = req.method === "POST" ? 202 : 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(value));
    };
    // The project copy uploads raw, in pieces, once the server folder
    // holds only .cloudroom -- which is what a real continuation leaves.
    // The old fixture wrote the history at the root, so the copy saw a
    // non-empty folder, skipped itself, and this route never ran here.
    if (url === "/v1/vm/run/raw") {
      const result = spawnSync("/bin/bash", ["-c", new URL(req.url ?? "", "http://core").searchParams.get("command")!], { input: Buffer.concat(chunks), maxBuffer: 64 * 1024 * 1024 });
      return json({ code: result.status, stdout: result.stdout.toString("hex"), stderr: result.stderr.toString("hex"), truncated: false });
    }
    const text = Buffer.concat(chunks).toString("utf8");
    const body = text ? JSON.parse(text) : null;
    if (url.includes("/warroom/app-thread")) return json({ error: "no such route" }, 404);
    if (url === "/v1/vm/run") return json(await runOnVm(body));
    if (url === "/v1/health" || url === "/v1/ready") return json({ ok: true, ready: true });
    if (url === "/v1/capabilities")
      return json({ version: 1, repository: root, stop: true, resume: true, launch_settings: true, direct_workspaces: true, workspaces: true, cloud_threads: true, chat_folders: true, harnesses: [{ id: "opencode", model: "hy4-Flash-Free", reasoning_levels: ["low", "medium"], models: [{ model: "hy4-Flash-Free", reasoning_levels: ["low", "medium"] }] }] });
    if (url === "/v1/sessions" && req.method === "GET") return json({ total: 0, sessions: [] });
    if (url === "/v1/grants") return json({ grants: [{ id: "g1", device: "gmtek", slug: "storage", folder: ".", mode: "rw", target: "/code/grants/gmtek/storage" }] });
    if (url === "/v1/boundary/folders") {
      const path = new URL(req.url ?? "", "http://core").searchParams.get("path") ?? "";
      return path.startsWith("/code/grants/gmtek/storage")
        ? json({ path, folders: ["Prima", "MARKETING"] })
        : json({ error: "That folder isn't there" }, 409);
    }
    if (url === "/v1/workspace-plan") {
      const known = workspaces.get(body.id);
      const path = known ?? join(root, body.name ?? body.id);
      return json({ id: body.id, path, folder: basename(path), registered: Boolean(known) });
    }
    if (url === "/v1/sessions" && req.method === "POST") {
      // The continuation the move engine asks for.
      const path = workspaces.get(body.workspace) ?? join(root, body.workspace_name ?? body.workspace);
      workspaces.set(body.workspace, path);
      mkdirSync(path, { recursive: true });
      const from = sessions.get(body.continue_from);
      // Where the Core really puts it (workspace attach), not the
      // folder root. Linked sync excludes .cloudroom, and a fixture
      // that wrote it at the root taught the live tour to wait for a
      // file that must never sync down.
      mkdirSync(join(path, ".cloudroom", "attachments", body.request_id), { recursive: true });
      writeFileSync(join(path, ".cloudroom", "attachments", body.request_id, "conversation-history.md"), `# Conversation so far\n\n## Paul\n\nthe codeword is ${basename(from?.path ?? "?")}\n`);
      const id = `cr_${body.request_id}`;
      // Core's continuation inherits the source boundary exactly
      // (core/src/session/mod.rs, "the same thread, so the same
      // boundary"). The fixture does the same, so a test can prove the
      // Mac server never narrows or drops what Paul granted.
      sessions.set(id, { id: body.workspace, path, shape: "project", boundary: from?.boundary });
      return json({ session_id: id, pending: false, saving: {}, receipt: { request_id: body.request_id, command: "start", state: "completed", input: body, workspace: { id: body.workspace, path } } });
    }
    if (url === "/v1/folder-copy") {
      const from = sessions.get(body.from_session)!;
      const to = sessions.get(body.to_session)!;
      const copied: unknown[] = [];
      const already: string[] = [];
      for (const name of body.names as string[]) {
        if (existsSync(join(to.path, name))) { already.push(name); continue; }
        cpSync(join(from.path, name), join(to.path, name), { recursive: true });
        copied.push({ name, skipped_links: 0 });
      }
      return json({ copied, already_there: already, failed: [], missing: [], from: from.path, to: to.path });
    }
    const session = /^\/v1\/sessions\/([^/]+)(\/.*)?$/.exec(url);
    if (session) {
      const id = decodeURIComponent(session[1]!);
      const rest = session[2] ?? "";
      const w = sessions.get(id);
      if (!w) return json({ error: "not found" }, 404);
      if (rest === "") return json({ session: sessionJson(id) });
      if (rest === "/boundary") return json({ boundary: w.boundary ?? { mode: "project", folders: [] }, workspace: w.path, workspace_shape: w.shape, workspace_id: w.id, scratch: "/tmp", enforced: true, unenforced_reason: null, running: false, busy: false });
      if (url.includes("/app-thread")) return json({ error: "no such route" }, 404);
      if (rest === "/workspace") return json({ path: w.path, branch: null, head: null, shape: w.shape, workspace_id: w.id });
      if (rest === "/folder-files") {
        if (w.shape === "project") return json({ shape: "project", workspace: w.path, workspace_id: w.id, attributable: false, files: null });
        return json({ shape: w.shape, workspace: w.path, workspace_id: w.id, attributable: true, files: [{ name: "notes.md", directory: false, bytes: 6, modified_ms: Date.now(), during_thread: true }] });
      }
      if (rest === "/thread-meta") {
        // One boundary per session, the way the Core has it: a patch
        // here is what /boundary reads back, and what a continuation
        // inherits. The map stays for tests that ask what was set.
        for (const patch of body.patches ?? []) if (patch.field === "boundary") { boundaries.set(id, patch.value); w.boundary = patch.value; }
        return json({ results: (body.patches ?? []).map((patch: any) => ({ field: patch.field, applied: true })), meta: {} });
      }
      if (rest === "/stream") { res.writeHead(200, { "Content-Type": "text/event-stream" }); return res.end(); }
      return json({});
    }
    const workspace = /^\/v1\/workspaces\/([^/]+)$/.exec(url);
    if (workspace) {
      const path = workspaces.get(decodeURIComponent(workspace[1]!));
      return path ? json({ id: workspace[1], path }) : json({ error: "not found" }, 404);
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
  let n = 0;
  /** A folderless cloud chat, in Personal, with a file of its own. */
  const chat = (title: string) => {
    n += 1;
    const sessionId = `cr_chat${n}`;
    const path = join(root, ".chats", sessionId);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "notes.md"), `notes ${n}\n`);
    sessions.set(sessionId, { id: `chat_${n}`, path, shape: "chat" });
    const thread = createThread(harness!.db, harness!.deps.hub, {
      projectId: "proj_personal", providerId: "acp-opencode", executionTarget: "cloud", status: "idle", title,
    });
    harness!.db.insert(cloudroomThreads).values({
      threadId: thread.id, coreUrl: url, sessionId, startRequestId: `chat${n}`, model: "hy4-Flash-Free", reasoning: "medium",
    }).run();
    return { thread, sessionId, path };
  };
  /** A thread already in a project's own server folder, with work in it. */
  const projectThread = (title: string, options: { project?: { id: string; name: string }; path?: string; boundary?: unknown; workspaceId?: string; shape?: string; status?: string } = {}) => {
    n += 1;
    const project = options.project ?? createServerOnlyProject(harness!.db, harness!.deps.hub, { id: `proj_old${n}`, name: `Old-${n}` });
    const path = options.path ?? join(root, project.name);
    mkdirSync(path, { recursive: true });
    if (!existsSync(join(path, "notes.md"))) writeFileSync(join(path, "notes.md"), `old notes ${n}\n`);
    workspaces.set(`bb_${project.id}`, options.path && options.workspaceId ? join(root, project.name) : path);
    const sessionId = `cr_project${n}`;
    sessions.set(sessionId, { id: options.workspaceId ?? `bb_${project.id}`, path, shape: options.shape ?? "project", boundary: options.boundary });
    const thread = createThread(harness!.db, harness!.deps.hub, {
      projectId: project.id, providerId: "acp-opencode", executionTarget: "cloud", status: (options.status ?? "idle") as never, title,
    });
    harness!.db.insert(cloudroomThreads).values({
      threadId: thread.id, coreUrl: url, sessionId, startRequestId: `project${n}`, model: "hy4-Flash-Free", reasoning: "medium",
    }).run();
    return { thread, project, sessionId, path };
  };
  return { root, calls, chat, projectThread, sessions, workspaces, boundaries };
}

const call = (path: string, init?: RequestInit) => harness!.app.fetch(new Request(`http://test${path}`, init));
/** The conversation the continuation attached, wherever its request ID put it. */
const historyIn = (folder: string) => {
  const base = join(folder, ".cloudroom", "attachments");
  return readdirSync(base).map((request) => readFileSync(join(base, request, "conversation-history.md"), "utf8")).join("\n");
};
/** The durable folder notice, if the follow-up has written one yet. */
const notice = (threadId: string) => listEvents(harness!.db, { threadId })
  .map((event) => JSON.parse(event.data) as any)
  .find((data) => data.operation === "folder_changed" || data.operation === "folder_added");
const until = async (what: string, check: () => boolean) => {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 200));
  expect(check(), what).toBe(true);
};
const post = (body: unknown = {}): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("add a folder routes for a cloud thread", { timeout: 90_000 }, () => {
  it("forwards the account-wide skills GET without a thread mutation classification", async () => {
    harness = await createTestAppHarness();
    const service = cloudroom(harness.deps);
    const state = { tierA: [{ name: "room-cli", info: "Zendo controls", on: true }], tierB: [], extras: [], parked: [] };
    const read = vi.spyOn(service, "skills").mockResolvedValue(state);
    try {
      const response = await call("/api/v1/cloudroom/skills");
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(state);
      expect(read).toHaveBeenCalledOnce();
      expect(CLOUD_THREAD_MUTATIONS["GET /api/v1/cloudroom/skills"]).toBeUndefined();
    } finally {
      read.mockRestore();
    }
  });

  it("classifies every mutating thread route, so a new one can't die quietly", async () => {
    harness = await createTestAppHarness();
    const routes = (harness.app as unknown as { routes: { method: string; path: string }[] }).routes;
    const seen = new Set<string>();
    for (const route of routes) {
      const match = /^\/api\/v1\/threads\/:[^/]+(\/.*)?$/.exec(route.path);
      if (!match || ["GET", "HEAD", "OPTIONS"].includes(route.method)) continue;
      // The one legitimate ALL is the guard middleware itself,
      // mounted on the wildcard. Any other ALL is a route hiding
      // from this test, so only that exact shape is let by.
      if (route.method === "ALL" && (match[1] ?? "") === "/*") continue;
      seen.add(`${route.method} ${match[1] ?? ""}`);
    }
    // ALL isn't skipped: a mutating route registered for every
    // method would otherwise be invisible here while the guard still
    // refuses it at request time, which is the dead button again.
    // Both ways: a route nobody classified fails here, and so does a
    // table entry for a route that no longer exists.
    expect([...seen].sort()).toEqual(Object.keys(CLOUD_THREAD_MUTATIONS).sort());
  });

  it("makes a new server folder, copies the ticked file and carries the conversation", async () => {
    const { root, calls, chat } = await world();
    const { thread, path } = chat("Site Ready Tool");
    const base = `/api/v1/threads/${thread.id}/add-folder`;

    const state = (await (await call(base)).json()) as any;
    expect(state.eligible).toBe(true);
    expect(state.shape).toBe("chat");

    // The plan is the call Paul saw refused, in red, under the name.
    const planned = await call(`${base}/plan`, post({ draftProjectId: state.draftProjectId, name: "Site-Ready" }));
    expect(planned.status, JSON.stringify(await planned.clone().json())+" CALLS "+calls.join(",")).toBe(200);
    expect(((await planned.json()) as any).path).toBe(join(root, "Site-Ready"));

    const moved = await call(base, post({ choice: { kind: "server", name: "Site-Ready", draftProjectId: state.draftProjectId }, files: ["notes.md"] }));
    expect(moved.status, JSON.stringify(await moved.clone().json().catch(() => ({})))).toBe(200);
    const result = (await moved.json()) as any;
    expect(result.moved).toBe(true);
    expect(getThread(harness!.db, thread.id)?.projectId).toBe(state.draftProjectId);
    expect(readFileSync(join(root, "Site-Ready", "notes.md"), "utf8")).toContain("notes");
    expect(readFileSync(join(path, "notes.md"), "utf8")).toContain("notes"); // copied, never moved
    expect(historyIn(join(root, "Site-Ready"))).toContain("codeword");
    expect(calls).toContain("POST /v1/workspace-plan");
    expect(calls).toContain("POST /v1/sessions");
    expect(calls).toContain("POST /v1/folder-copy");
  });

  it("lets the existing-project choice and the Mac-folder check through too", async () => {
    const { root, chat, workspaces } = await world();
    const project = createServerOnlyProject(harness!.db, harness!.deps.hub, { id: "proj_everest", name: "Everest" });
    workspaces.set("bb_proj_everest", join(root, "Everest"));
    mkdirSync(join(root, "Everest"), { recursive: true });
    const { thread } = chat("Another idea");
    const base = `/api/v1/threads/${thread.id}/add-folder`;

    const mac = mkdtempSync(join(tmpdir(), "zendo-af-mac-"));
    const checked = await call(`${base}/mac-folder`, post({ macPath: mac }));
    expect(checked.status).toBe(200);
    expect(((await checked.json()) as any).macPath).toBe(mac);

    const moved = await call(base, post({ choice: { kind: "existing", projectId: project.id }, files: ["notes.md"] }));
    expect(moved.status, JSON.stringify(await moved.clone().json().catch(() => ({})))).toBe(200);
    expect(getThread(harness!.db, thread.id)?.projectId).toBe(project.id);
    expect(readFileSync(join(root, "Everest", "notes.md"), "utf8")).toContain("notes");
  });

  it("links a folder on this Mac and syncs it, rather than refusing halfway", async () => {
    const { chat } = await world();
    const { thread } = chat("Mac idea");
    const base = `/api/v1/threads/${thread.id}/add-folder`;
    const mac = mkdtempSync(join(tmpdir(), "zendo-af-linked-"));
    writeFileSync(join(mac, "readme.md"), "from the Mac\n");

    const moved = await call(base, post({ choice: { kind: "mac", macPath: mac, name: "Linked" }, files: ["notes.md"] }));
    const body = (await moved.json()) as any;
    expect(moved.status, JSON.stringify(body)).toBe(200);
    expect(getThread(harness!.db, thread.id)?.projectId).not.toBe("proj_personal");
    // The project copy and the linked sync run behind the answer when
    // there's a Mac folder to copy, so give them a moment to land.
    for (let i = 0; i < 100 && !existsSync(join(mac, "notes.md")); i++)
      await new Promise((resolve) => setTimeout(resolve, 200));
    expect(readFileSync(join(mac, "notes.md"), "utf8")).toContain("notes");
    expect(readFileSync(join(mac, "readme.md"), "utf8")).toBe("from the Mac\n");
  });


  it("changes a server project to another server project, files and boundary honest", async () => {
    const { root, calls, projectThread, workspaces } = await world();
    const boundary = { mode: "custom", folders: ["/code/grants/qnap/work/Prima"] };
    const { thread, project: old, path: oldPath } = projectThread("Stranded in Storage", { boundary });
    const destination = createServerOnlyProject(harness!.db, harness!.deps.hub, { id: "proj_dest", name: "Dest" });
    workspaces.set("bb_proj_dest", join(root, "Dest"));
    mkdirSync(join(root, "Dest"), { recursive: true });
    writeFileSync(join(root, "Dest", "notes.md"), "the destination's own notes\n");
    const base = `/api/v1/threads/${thread.id}/add-folder`;

    const state = (await (await call(base)).json()) as any;
    expect(state).toMatchObject({ eligible: true, mode: "change", files: [], boundary });
    expect(state.current).toMatchObject({ id: old.id, serverPath: oldPath });
    expect(state.projects.map((x: any) => x.id)).toEqual([destination.id]);

    const moved = await call(base, post({ choice: { kind: "existing", projectId: destination.id }, files: [] }));
    expect(moved.status, JSON.stringify(await moved.clone().json().catch(() => ({})))).toBe(200);
    expect((await moved.json()) as any).toMatchObject({ mode: "change", moved: true });
    expect(getThread(harness!.db, thread.id)?.projectId).toBe(destination.id);
    // Nothing copied, nothing overwritten, nothing deleted.
    expect(readFileSync(join(oldPath, "notes.md"), "utf8")).toContain("old notes");
    expect(readFileSync(join(root, "Dest", "notes.md"), "utf8")).toBe("the destination's own notes\n");
    expect(historyIn(join(root, "Dest"))).toContain("codeword");
    expect(calls).not.toContain("POST /v1/folder-copy");
    expect(calls.some((x) => x.includes("app-thread"))).toBe(false);
    // The boundary the dialog promised is the one the new session has.
    expect(((await (await call(base)).json()) as any).boundary).toEqual(boundary);
    const said = notice(thread.id);
    expect(said.operation).toBe("folder_changed");
    expect(said.message).toContain("tool output didn't");
    expect(said.message).toContain("stays exactly where it was");
    expect(said.message).toContain("/code/grants/qnap/work/Prima");
  });

  it("makes a new server folder for a thread that already has one", async () => {
    const { root, projectThread } = await world();
    const { thread, path: oldPath } = projectThread("Needs a fresh folder", { boundary: { mode: "full", folders: [] } });
    const base = `/api/v1/threads/${thread.id}/add-folder`;
    const state = (await (await call(base)).json()) as any;
    const planned = await call(`${base}/plan`, post({ draftProjectId: state.draftProjectId, name: "Fresh" }));
    expect(planned.status).toBe(200);
    const moved = await call(base, post({ choice: { kind: "server", name: "Fresh", draftProjectId: state.draftProjectId }, files: [] }));
    expect(moved.status, JSON.stringify(await moved.clone().json().catch(() => ({})))).toBe(200);
    expect(getThread(harness!.db, thread.id)?.projectId).toBe(state.draftProjectId);
    expect(existsSync(join(root, "Fresh", "notes.md"))).toBe(false);
    expect(readFileSync(join(oldPath, "notes.md"), "utf8")).toContain("old notes");
    expect(notice(thread.id).message).toContain("still Full access");
  });

  it("changes to a folder on this Mac and links it the normal way", async () => {
    const { calls, projectThread } = await world();
    const { thread, project: old, path: oldPath } = projectThread("Wants the Mac folder");
    const base = `/api/v1/threads/${thread.id}/add-folder`;
    const mac = mkdtempSync(join(tmpdir(), "zendo-change-mac-"));
    writeFileSync(join(mac, "readme.md"), "from the Mac\n");

    const moved = await call(base, post({ choice: { kind: "mac", macPath: mac, name: "MacHome" }, files: [] }));
    const body = (await moved.json()) as any;
    expect(moved.status, JSON.stringify(body)).toBe(200);
    const projectId = getThread(harness!.db, thread.id)?.projectId;
    expect(projectId).not.toBe(old.id);
    expect(linkedFolderStatus(harness!.deps, projectId!)).toMatchObject({ kind: "linked", macPath: mac });
    // The project copy goes up and the follow-up sync settles. The
    // conversation stays on the server under .cloudroom, which sync
    // excludes; the old project's notes go nowhere at all.
    await until("the first sync to land", () => Boolean(linkedFolderStatus(harness!.deps, projectId!).lastSync));
    const serverPath = linkedFolderStatus(harness!.deps, projectId!).serverPath!;
    expect(readFileSync(join(serverPath, "readme.md"), "utf8")).toBe("from the Mac\n");
    expect(historyIn(serverPath)).toContain("codeword");
    expect(existsSync(join(mac, ".cloudroom"))).toBe(false);
    expect(readFileSync(join(mac, "readme.md"), "utf8")).toBe("from the Mac\n");
    expect(existsSync(join(mac, "notes.md"))).toBe(false);
    expect(readFileSync(join(oldPath, "notes.md"), "utf8")).toContain("old notes");
    expect(calls).not.toContain("POST /v1/folder-copy");
    expect(calls.some((x) => x.includes("app-thread"))).toBe(false);
    await until("the notice", () => Boolean(notice(thread.id)));
    expect(notice(thread.id).message).toContain(`linked to ${mac} on this Mac`);
  });

  it("leaves a linked folder with its project, and the other thread still syncs", async () => {
    const { root, projectThread } = await world();
    const first = projectThread("Leaving the linked project");
    const other = projectThread("Staying put", { project: first.project, path: first.path });
    const mac = mkdtempSync(join(tmpdir(), "zendo-change-old-mac-"));
    writeFileSync(join(mac, "mac-only.md"), "written here\n");
    linkFolderHere(harness!.deps, first.project.id, mac);
    const base = `/api/v1/threads/${first.thread.id}/add-folder`;
    const state = (await (await call(base)).json()) as any;
    expect(state.current).toMatchObject({ kind: "linked", macPath: mac, syncing: false });

    const moved = await call(base, post({ choice: { kind: "server", name: "ServerHome", draftProjectId: state.draftProjectId }, files: [] }));
    expect(moved.status, JSON.stringify(await moved.clone().json().catch(() => ({})))).toBe(200);
    expect(getThread(harness!.db, first.thread.id)?.projectId).toBe(state.draftProjectId);
    // The link wasn't the thread's to take or break.
    expect(linkedFolderStatus(harness!.deps, first.project.id)).toMatchObject({ kind: "linked", macPath: mac, lastError: null });
    expect(readFileSync(join(mac, "mac-only.md"), "utf8")).toBe("written here\n");
    expect(existsSync(join(root, "ServerHome", "notes.md"))).toBe(false);
    expect(existsSync(join(root, "ServerHome", "mac-only.md"))).toBe(false);
    expect(notice(first.thread.id).message).toContain("won't sync with that folder again");
    // And the project the thread left still works for the thread that
    // stayed: a real sync through the routes, not a status read.
    const synced = await call(`/api/v1/threads/${other.thread.id}/linked-folder/sync`, post());
    expect(synced.status, JSON.stringify(await synced.clone().json().catch(() => ({})))).toBe(200);
    expect((await synced.json()) as any).toMatchObject({ kind: "linked", lastError: null });
    expect(readFileSync(join(first.path, "mac-only.md"), "utf8")).toBe("written here\n");
  });

  it("refuses the same folder, a file list, and a workspace that isn't the project's", async () => {
    const { root, calls, projectThread } = await world();
    const { thread, project } = projectThread("Already home");
    const base = `/api/v1/threads/${thread.id}/add-folder`;
    const same = await call(base, post({ choice: { kind: "existing", projectId: project.id }, files: [] }));
    expect(same.status).toBe(409);
    expect(((await same.json()) as any).code ?? "").toBeTruthy();
    const files = await call(base, post({ choice: { kind: "server", name: "Nope", draftProjectId: "proj_nope1" }, files: ["notes.md"] }));
    expect(files.status).toBe(400);
    expect(getThread(harness!.db, thread.id)?.projectId).toBe(project.id);
    expect(existsSync(join(root, "Nope"))).toBe(false);

    // A checker's copy filed under a project isn't that project's
    // folder, however the sidebar labels it.
    const copy = projectThread("Checker copy", { workspaceId: "at-check-0123", path: join(root, "at-check-0123") });
    const copyBase = `/api/v1/threads/${copy.thread.id}/add-folder`;
    const state = (await (await call(copyBase)).json()) as any;
    expect(state.eligible).toBe(false);
    expect(state.reason).toContain("isn't");
    expect(state.reason).toContain("at-check-0123");
    const refused = await call(copyBase, post({ choice: { kind: "server", name: "Guess", draftProjectId: "proj_guess1" }, files: [] }));
    expect(refused.status).toBe(409);
    expect(calls).not.toContain("POST /v1/sessions");
  });

  it("refuses local, child and archived threads in plain words", async () => {
    const { projectThread } = await world();
    const { thread, project } = projectThread("Parent");
    const local = createThread(harness!.db, harness!.deps.hub, { projectId: project.id, providerId: "codex", executionTarget: "local", status: "idle", title: "Local" });
    const child = createThread(harness!.db, harness!.deps.hub, { projectId: project.id, providerId: "codex", executionTarget: "cloud", status: "idle", title: "Child", parentThreadId: thread.id });
    for (const [id, words] of [[local.id, "runs on this Mac"], [child.id, "parent's folder"]] as const) {
      const state = (await (await call(`/api/v1/threads/${id}/add-folder`)).json()) as any;
      expect(state.eligible).toBe(false);
      expect(state.reason).toContain(words);
    }
    const { addFolderRefusal } = await import("../../src/services/threads/add-folder.js");
    expect(addFolderRefusal({ ...thread, archivedAt: Date.now() } as never)).toContain("Unarchive");
    expect(addFolderRefusal(null)).toContain("doesn't exist");
  });

  it("takes the server grant instead of linking the share, boundary and all", async () => {
    // 2026-12-20: /Volumes/Storage became an empty /code/Storage and a
    // sync that refused 45,000 files. The guard now offers the grant,
    // and this is what taking it has to do — a small server project,
    // the ticked files in it, and the grant allowed in the thread's
    // boundary, with no linked folder anywhere.
    const { root, chat, boundaries } = await world();
    const { thread } = chat("Storage work");
    const base = `/api/v1/threads/${thread.id}/add-folder`;
    const state = (await (await call(base)).json()) as any;

    const moved = await call(base, post({
      choice: { kind: "grant", name: "Storage-work", draftProjectId: state.draftProjectId, grantFolder: "/code/grants/gmtek/storage/Prima" },
      files: ["notes.md"],
    }));
    const body = (await moved.json()) as any;
    expect(moved.status, JSON.stringify(body)).toBe(200);
    expect(getThread(harness!.db, thread.id)?.projectId).toBe(state.draftProjectId);
    expect(readFileSync(join(root, "Storage-work", "notes.md"), "utf8")).toContain("notes");
    expect([...boundaries.values()]).toContainEqual({ mode: "custom", folders: ["/code/grants/gmtek/storage/Prima"] });
    const linked = (await (await call(`/api/v1/threads/${thread.id}/linked-folder`)).json()) as any;
    expect(linked.kind).toBe("server-only");
    expect(linked.macPath).toBeNull();
  });

  it("creates nothing when the grant isn't there", async () => {
    const { chat } = await world();
    const { thread } = chat("Gone grant");
    const base = `/api/v1/threads/${thread.id}/add-folder`;
    const state = (await (await call(base)).json()) as any;
    const refused = await call(base, post({
      choice: { kind: "grant", name: "Nope", draftProjectId: state.draftProjectId, grantFolder: "/code/grants/qnap/gone" },
      files: [],
    }));
    expect(refused.status).toBe(409);
    expect(getThread(harness!.db, thread.id)?.projectId).toBe("proj_personal");
    expect(getProject(harness!.db, state.draftProjectId)).toBeNull();
  });

  it("changes a stranded thread to the server grant, copying nothing", async () => {
    // Build 74's two halves together, which is Paul's actual thread:
    // it already has the empty Storage project the share pick made, so
    // taking the grant arrives as a change. The change rules win on
    // files, the grant still lands in the boundary beside the extras
    // he granted before, and the notice tells both halves.
    const { root, calls, projectThread, boundaries } = await world();
    const { thread, project: old, path: oldPath } = projectThread("Stranded, then the grant", {
      boundary: { mode: "custom", folders: ["/code/grants/qnap/work/Prima"] },
    });
    const base = `/api/v1/threads/${thread.id}/add-folder`;
    const state = (await (await call(base)).json()) as any;
    expect(state).toMatchObject({ eligible: true, mode: "change", files: [] });

    const withFiles = await call(base, post({
      choice: { kind: "grant", name: "Storage-work", draftProjectId: state.draftProjectId, grantFolder: "/code/grants/gmtek/storage/Prima" },
      files: ["notes.md"],
    }));
    expect(withFiles.status).toBe(400);
    expect(getThread(harness!.db, thread.id)?.projectId).toBe(old.id);

    const moved = await call(base, post({
      choice: { kind: "grant", name: "Storage-work", draftProjectId: state.draftProjectId, grantFolder: "/code/grants/gmtek/storage/Prima" },
      files: [],
    }));
    expect(moved.status, JSON.stringify(await moved.clone().json().catch(() => ({})))).toBe(200);
    expect((await moved.json()) as any).toMatchObject({ mode: "change", moved: true });
    expect(getThread(harness!.db, thread.id)?.projectId).toBe(state.draftProjectId);
    expect(existsSync(join(root, "Storage-work", "notes.md"))).toBe(false);
    expect(readFileSync(join(oldPath, "notes.md"), "utf8")).toContain("old notes");
    expect(calls).not.toContain("POST /v1/folder-copy");
    expect(calls.some((x) => x.includes("app-thread"))).toBe(false);
    expect([...boundaries.values()]).toContainEqual({
      mode: "custom",
      folders: ["/code/grants/qnap/work/Prima", "/code/grants/gmtek/storage/Prima"],
    });
    // And what was set is what the thread reads back, because the
    // fixture keeps one boundary per session the way the Core does.
    expect(((await (await call(base)).json()) as any).boundary).toEqual({
      mode: "custom",
      folders: ["/code/grants/qnap/work/Prima", "/code/grants/gmtek/storage/Prima"],
    });
    const linked = (await (await call(`/api/v1/threads/${thread.id}/linked-folder`)).json()) as any;
    expect(linked).toMatchObject({ kind: "server-only", macPath: null });
    const said = notice(thread.id);
    expect(said.operation).toBe("folder_changed");
    expect(said.message).toContain("stays exactly where it was");
    expect(said.message).toContain("/code/grants/gmtek/storage/Prima");
  });

  it("still refuses a native action for the same cloud thread", async () => {
    const { chat } = await world();
    const { thread } = chat("Guarded");
    const refused = await call(`/api/v1/threads/${thread.id}/worktree`, post());
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as any).code).toBe("cloudroom_unsupported");
  });
});
