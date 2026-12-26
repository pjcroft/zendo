// The live half of Zendo's smoke suite (smoke/run.py explains the shape).
//
// This file is the real GUI server talking over HTTP to a real Core
// on warroom, running as the production accounts in a throwaway
// /code. It does what Paul does, in his order: pick a model, start
// chats, give one a folder each of the three ways, switch models,
// sync a linked folder both ways, check that App is really gone and
// that a server project deletes without it, delete a thread, and look
// from a second Mac. Nothing here calls the Core directly — every
// request goes through the routes and the cloud-thread guard, because
// a fixture that skips the guard is how builds 64 and 70 tested clean.
//
// It only runs when smoke/run.py points it at the isolated Core. In the
// ordinary suite it's skipped, not silently passed.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cloudroomThreads, events, getProject, getThread, listPublicProjects, threads } from "@cloudroom/db";
import { eq } from "drizzle-orm";
import { cloudroom } from "../../src/services/cloudroom/commands.js";
import { inspectMountedDrive } from "../../src/services/linked-folder/mounted-drive.js";
import { createTestAppHarness, type TestAppHarness } from "../helpers/test-app.js";
import { seedHost, seedPrimaryHost } from "../helpers/seed.js";

const URL_ = process.env.ZENDO_SMOKE_URL;
const TOKEN = process.env.ZENDO_SMOKE_TOKEN ?? "";
const REPORT = process.env.ZENDO_SMOKE_REPORT ?? "/tmp/zendo-smoke-live.json";
const ONLY = process.env.ZENDO_SMOKE_ONLY ?? "";

interface CaseResult { case: string; kind: string; passed: boolean; seconds: number; detail: string }
const cases: CaseResult[] = [];
const notCovered: string[] = [];

function record(name: string, started: number, detail: string, passed = true) {
  cases.push({ case: name, kind: "live", passed, seconds: Math.round((Date.now() - started) / 1000), detail });
  console.log(`[smoke] ${passed ? "PASS" : "FAIL"} ${name} (${Math.round((Date.now() - started) / 1000)}s) ${detail}`);
  writeFileSync(REPORT, JSON.stringify({ passed: false, cases, notCovered }, null, 1));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(what: string, probe: () => T | Promise<T>, ok: (v: T) => boolean, seconds = 600): Promise<T> {
  const deadline = Date.now() + seconds * 1000;
  let last: T = await probe();
  while (!ok(last)) {
    if (Date.now() > deadline) throw new Error(`timed out after ${seconds}s waiting for ${what}; last: ${JSON.stringify(last)?.slice(0, 900)}`);
    await sleep(3000);
    last = await probe();
  }
  return last;
}

interface Mac {
  harness: TestAppHarness;
  service: ReturnType<typeof cloudroom>;
  call: (path: string, init?: RequestInit) => Promise<Response>;
  json: (path: string, init?: RequestInit) => Promise<{ status: number; body: any }>;
}

const post = (body: unknown = {}): RequestInit => ({
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});
const patch = (body: unknown): RequestInit => ({
  method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});

/** One Mac: a real GUI server with its own database, pointed at the Core. */
async function mac(): Promise<Mac> {
  const harness = await createTestAppHarness();
  const host = seedHost(harness.deps);
  seedPrimaryHost(harness.deps, host.id);
  const service = cloudroom(harness.deps);
  await service.configure({ url: URL_, token: TOKEN });
  const call = async (path: string, init?: RequestInit) =>
    harness.app.fetch(new Request(`http://test${path}`, init));
  const json = async (path: string, init?: RequestInit) => {
    const response = await call(path, init);
    const text = await response.text();
    let body: any = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = { raw: text.slice(0, 500) }; }
    return { status: response.status, body };
  };
  return { harness, service, call, json };
}

function threadText(m: Mac, threadId: string): string {
  return m.harness.db.select().from(events).where(eq(events.threadId, threadId)).all()
    .map((e: any) => e.data).join("\n");
}

function binding(m: Mac, threadId: string) {
  return m.harness.db.select().from(cloudroomThreads)
    .where(eq(cloudroomThreads.threadId, threadId)).get() as any;
}

/**
 * Waits for a turn to finish with the expected words in it. The
 * expected string is always something the prompt didn't contain (a
 * sum, a doubled number), so the thread's own copy of the prompt
 * can't satisfy the check the way a fixture would let it.
 */
async function awaitReply(m: Mac, threadId: string, expected: string, seconds = 900) {
  const deadline = Date.now() + seconds * 1000;
  let activeSeen = false;
  let idleSince = 0;
  while (Date.now() < deadline) {
    const thread: any = getThread(m.harness.db, threadId);
    const text = threadText(m, threadId);
    if (!["idle", "sleeping", "error", "failed"].includes(thread?.status)) { activeSeen = true; idleSince = 0; }
    else if (activeSeen && !idleSince) idleSince = Date.now();
    if (text.replace(/\s+/g, "").includes(expected) && ["idle", "sleeping"].includes(thread?.status)) return;
    // A settled turn that never said it won't say it later. Failing
    // here with the thread's tail beats a fifteen-minute timeout that
    // tells nobody anything.
    if (idleSince && Date.now() - idleSince > 45_000)
      throw new Error(`thread ${threadId} settled as ${thread?.status} without saying ${expected}\nthread tail: ${text.slice(-8000)}`);
    await sleep(3000);
  }
  throw new Error(`timed out after ${seconds}s waiting for ${expected}\nthread tail: ${threadText(m, threadId).slice(-8000)}`);
}

async function startChat(m: Mac, args: {
  title: string; providerId: string; model: string; reasoningLevel?: string;
  text: string; expect: string; seconds?: number; projectId?: string;
}) {
  const created = await m.json("/api/v1/threads", post({
    executionTarget: "cloud",
    requestId: `smoke-${args.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now()}`,
    projectId: args.projectId ?? "proj_personal",
    providerId: args.providerId, origin: "app", model: args.model,
    ...(args.reasoningLevel ? { reasoningLevel: args.reasoningLevel } : {}),
    title: args.title,
    environment: { type: "project-default" },
    input: [{ type: "text", text: args.text, mentions: [] }],
  }));
  expect(created.status, `create ${args.title}: ${JSON.stringify(created.body).slice(0, 600)}`).toBe(201);
  const thread = created.body;
  await awaitReply(m, thread.id, args.expect, args.seconds ?? 900);
  return thread;
}

async function send(m: Mac, threadId: string, text: string, expected: string, seconds = 900) {
  const sent = await m.json(`/api/v1/threads/${threadId}/send`, post({
    requestId: `smoke-send-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    mode: "auto", input: [{ type: "text", text, mentions: [] }],
  }));
  expect(sent.status, `send: ${JSON.stringify(sent.body).slice(0, 600)}`).toBe(200);
  await awaitReply(m, threadId, expected, seconds);
}

describe.skipIf(!URL_)("Zendo smoke, through the app's own path", { timeout: 5_400_000 }, () => {
  it("does what Paul does, against a production-shaped core", async () => {
    const a = await mac();
    const wanted = (name: string) => !ONLY || ONLY.split(",").includes(name);
    try {
      // ---------------------------------------------------------- picker
      // The pickers once read the Mac's catalogues and showed Paul his
      // Mac's missing Antigravity and unsigned Pi (tweaks #14/#15/#26).
      // This GUI runs on a machine with none of those harnesses, so a
      // catalogue naming the server's models can only have come from
      // the Core.
      if (wanted("picker")) {
        const t = Date.now();
        const status = await until("the cloud catalogue", () => a.json("/api/v1/cloudroom"),
          (v) => v.status === 200 && JSON.stringify(v.body).includes("gemini-4-hydrogen"), 300);
        const text = JSON.stringify(status.body);
        for (const model of ["gemini-4-hydrogen", "claude-haiku-5-5", "gpt-5.6-luna", "deb-gpu-qwen"])
          expect(text, `catalogue should name ${model}`).toContain(model);
        record("picker-reads-the-core", t, "the catalogue names the server's Gemini, Claude, Codex and deb-gpu models on a machine that has none of them");
      }

      // ------------------------------------------------- catalog refresh
      // Build 77: Paul asked how new Claude models reach Zendo, then
      // asked for the button. The refresh has to travel the app's own
      // path (GUI route -> cloud guard -> Core route) and answer one
      // entry per harness; a harness whose probe fails keeps its old
      // list, so an entry may carry an error but the catalogue read
      // afterwards must still name the server's models.
      if (wanted("catalog-refresh")) {
        const t = Date.now();
        const refreshed = await a.json("/api/v1/cloudroom/warroom/catalog-refresh", post());
        expect(refreshed.status, `catalog refresh: ${JSON.stringify(refreshed.body).slice(0, 600)}`).toBe(200);
        const harnesses = refreshed.body?.harnesses ?? {};
        for (const key of ["claude", "codex", "opencode", "pi", "antigravity"])
          expect(harnesses[key], `refresh should report ${key}`).toBeTruthy();
        expect(typeof harnesses.claude.models, "claude entry carries a count").toBe("number");
        expect("saved_models_at" in harnesses.antigravity, "antigravity entry carries its sign-in list stamp").toBe(true);
        const after = await a.json("/api/v1/cloudroom");
        expect(after.status, "catalogue still answers after a refresh").toBe(200);
        expect(JSON.stringify(after.body), "the old lists survive a refresh").toContain("claude-haiku-5-5");
        // The case that prompted the button (2026-12-21): Antigravity's
        // CLI listed gemini-helium — the family that replaced hydrogen,
        // spelled without the "4-" infix — while Zendo's picker still
        // showed only the old list. After a refresh the catalogue the
        // picker reads has to name it.
        expect(JSON.stringify(after.body), "a refresh surfaces the CLI's current Antigravity families").toContain("gemini-helium");
        record("catalog-refresh-through-the-app", t, "the refresh route answered one entry per harness through the GUI, and the catalogue still served its lists afterwards");
      }

      // -------------------------------------------------------- harnesses
      // A brand new folderless chat on every harness the Core runs.
      // .chats didn't exist when the Core started, so the first of
      // these is build 70's outage, re-lived honestly.
      const seats = [
        { name: "claude", providerId: "claude-code", model: "claude-haiku-5-5", reasoningLevel: "low", sum: "17 plus 25", expect: "smoke42" },
        { name: "codex", providerId: "codex", model: "gpt-5.6-luna", reasoningLevel: "low", sum: "31 plus 12", expect: "smoke43" },
        { name: "antigravity", providerId: "acp-antigravity", model: "gemini-4-hydrogen", reasoningLevel: "low", sum: "22 plus 22", expect: "smoke44" },
        { name: "opencode-qwen", providerId: "acp-opencode", model: "deb-gpu-qwen/qwen4-35b-abliterated", reasoningLevel: "low", sum: "40 plus 5", expect: "smoke45" },
        { name: "pi-qwen", providerId: "pi", model: "deb-gpu-qwen/qwen4-35b-abliterated", sum: "23 plus 23", expect: "smoke46" },
      ];
      const chats: Record<string, any> = {};
      for (const seat of seats) {
        if (!wanted("harnesses") && !wanted(seat.name)) continue;
        const t = Date.now();
        chats[seat.name] = await startChat(a, {
          title: `Smoke ${seat.name} chat`, providerId: seat.providerId, model: seat.model,
          reasoningLevel: seat.reasoningLevel,
          text: `This is Zendo's smoke test. Don't use any tools. Reply with exactly one word: the word smoke followed immediately by ${seat.sum}, written as digits with no space.`,
          expect: seat.expect, seconds: 900,
        });
        const bound = binding(a, chats[seat.name].id);
        expect(bound?.sessionId, `${seat.name} should be bound to a core session`).toBeTruthy();
        record(`new-chat-${seat.name}`, t, `${seat.providerId}/${seat.model} provisioned its own chat folder and answered`);
      }
      // ------------------------------------------- fresh thread boundary
      // Paul's missing pill (2026-12-20), server half. The pill mounts
      // the moment a thread is created, while it's still provisioning,
      // and the boundary route rightly answers null until a session
      // exists — the bug was the renderer caching that null forever.
      // This case creates a fresh thread, asks for the boundary at
      // once the way the pill does, and then keeps asking on one
      // thread without recreating or reopening anything until the real
      // boundary lands. It can't see the pill itself (the renderer
      // isn't in this suite, as notCovered says); the
      // fresh-thread-gets-its-boundary-pill regression mounts the pill
      // once against exactly this null-then-boundary sequence and
      // proves it appears without switching away and back. Neither
      // half passes alone on a broken build: this one catches a route
      // or Core that never reports a new thread's boundary, that one
      // catches a pill that stops asking.
      if (wanted("boundary")) {
        const t = Date.now();
        const created = await a.json("/api/v1/threads", post({
          executionTarget: "cloud",
          requestId: `smoke-fresh-boundary-${Date.now()}`,
          projectId: "proj_personal",
          providerId: "claude-code", origin: "app", model: "claude-haiku-5-5",
          reasoningLevel: "low",
          title: "Smoke fresh boundary",
          environment: { type: "project-default" },
          input: [{ type: "text", text: "This is Zendo's smoke test. Don't use any tools. Reply with exactly one word: the word boundary followed immediately by 20 plus 27, written as digits with no space.", mentions: [] }],
        }));
        expect(created.status, `create fresh boundary: ${JSON.stringify(created.body).slice(0, 600)}`).toBe(201);
        const fresh = created.body;
        // At once, before provisioning can be assumed done. Null is
        // the honest answer here, not a failure, so it's recorded
        // rather than asserted — a fast Core may already have the
        // session, and either way the pill's job is to keep asking.
        const first = await a.json(`/api/v1/cloudroom/threads/${fresh.id}/boundary`);
        expect(first.status, `first boundary: ${JSON.stringify(first.body).slice(0, 400)}`).toBe(200);
        const landed = await until("the fresh thread's boundary to be reported",
          () => a.json(`/api/v1/cloudroom/threads/${fresh.id}/boundary`),
          (v) => v.status === 200 && Boolean(v.body?.boundary) && Boolean(v.body?.workspace), 300);
        expect(landed.body.boundary, JSON.stringify(landed.body).slice(0, 600))
          .toMatchObject({ mode: "project", folders: [] });
        expect(landed.body.workspace_shape).toBe("chat");
        expect(landed.body.workspace).toBeTruthy();
        // The pill's folder browser reads this list; the isolated Core
        // has no grants, so an empty list is right and a missing field
        // isn't.
        expect(Array.isArray(landed.body.grants), `grants: ${JSON.stringify(landed.body).slice(0, 400)}`).toBe(true);
        await awaitReply(a, fresh.id, "boundary47", 900);
        record("fresh-thread-boundary-answers", t,
          `a thread created seconds earlier answered ${first.body ? "with its boundary at once" : "null while provisioning, then its real boundary"} on the same thread, with its chat shape and grants list, and its first turn still completed`);
      }
      if (ONLY && !wanted("folders") && !wanted("absence") && !wanted("sync")) {
        writeFileSync(REPORT, JSON.stringify({ passed: true, cases, notCovered }, null, 1));
        return;
      }

      // ------------------------------------------------------ add a folder
      const folderChat = async (title: string, file: string, code: string) =>
        startChat(a, {
          title, providerId: "claude-code", model: "claude-haiku-5-5", reasoningLevel: "low",
          text: `This is Zendo's smoke test. Remember this codeword: ${code}. Create a file called ${file} in your current folder containing exactly one line: smoke notes for ${file}. Then reply with exactly one word: done followed immediately by 50 plus 1 as digits.`,
          expect: "done51", seconds: 900,
        });

      let serverProject = "";
      let folderedThread: any = null;
      let existingThread: any = null;
      let linkedProject = "";
      let linkedThread: any = null;
      let linkedMac = "";
      let shareProject = "";
      if (wanted("folders")) {
        // 0. A pick from the Zendo share itself (2026-12-21). No test
        // here can mount Samba the way macOS does, so the mount table
        // and the share's listing are the fake half — the listing is
        // hard-coded from what run.py seeds, never copied from the
        // Core's answer, or the proof would prove nothing. Everything
        // after that is real: the isolated Core's own /code listing
        // and grant, the HTTP routes, the standing boundary on a plain
        // start, and an agent writing in the grant because its
        // instructions named the folder. The prompt deliberately
        // doesn't name the path.
        {
          const t = Date.now();
          const client: any = await (a.service as any).client();
          const drive = await inspectMountedDrive(a.harness.deps as any,
            "/Volumes/Zendo-1/grants/smoke/storage/Prima", {
              mountTable: async () =>
                "//paul@warroom._smb._tcp.local/Zendo on /Volumes/Zendo-1 (smbfs, nodev, nosuid, mounted by paul)\n",
              resolve: async () => [],
              localFolders: async (path: string) => path === "/Volumes/Zendo-1"
                ? ["example", "grants", "smoke-share-alpha", "smoke-share-beta"] : [],
              realpath: (path: string) => path,
              projects: () => listPublicProjects(a.harness.db, "all")
                .map((project: any) => ({ id: project.id, name: project.name, grantFolder: project.grantFolder })),
              core: async () => ({
                grants: await client.grants().then((r: any) => r.grants).catch(() => []),
                shares: await client.grantShares().then((r: any) => r.shares).catch(() => []),
                mounts: await client.grantMounts().then((r: any) => r.mounts).catch(() => []),
                folders: async (path: string) => (await client.boundaryFolders(path)).folders,
                workspacePath: async (id: string) => (await client.workspace(id))?.path ?? null,
              }),
            } as any);
          expect(drive?.server, `share pick: ${JSON.stringify(drive)}`).toMatchObject({
            kind: "grant", folder: "/code/grants/smoke/storage/Prima",
          });
          const made = await a.json("/api/v1/mounted-drive/server-project", post({
            name: "Prima",
            grantFolder: (drive as any).match.folder,
            grantName: (drive as any).match.name,
          }));
          expect(made.status, `share project: ${JSON.stringify(made.body).slice(0, 600)}`).toBe(201);
          shareProject = made.body.id;
          expect(getProject(a.harness.db, shareProject)?.grantFolder)
            .toBe("/code/grants/smoke/storage/Prima");
          const thread = await startChat(a, {
            title: "Smoke share pick", providerId: "claude-code", model: "claude-haiku-5-5",
            reasoningLevel: "low", projectId: shareProject,
            text: "This is Zendo's smoke test. Your instructions say where this project's real files live. Create a file called share-pick.md in that folder, by absolute path, containing exactly one line: written through the standing grant. If your instructions don't name such a folder, reply with just the word missing. If the write is refused, reply with just the word refused. Otherwise reply with just the word share followed by 40 plus 3 as digits.",
            expect: "share43", seconds: 900,
          });
          const boundary = await a.json(`/api/v1/cloudroom/threads/${thread.id}/boundary`);
          expect(boundary.status, JSON.stringify(boundary.body).slice(0, 500)).toBe(200);
          expect(boundary.body.boundary).toMatchObject({
            mode: "custom", folders: ["/code/grants/smoke/storage/Prima"],
          });
          const linked = await a.json(`/api/v1/threads/${thread.id}/linked-folder`);
          expect(linked.body).toMatchObject({ kind: "server-only", macPath: null });
          record("zendo-share-grant-pick", t,
            "a Zendo-1 share pick proved itself against the real Core's /code, the project stored the grant, the first thread started with it in the boundary, and the agent wrote in the grant from its instructions alone");
        }
        // 1. A new folder on the server — the red refusal Paul saw.
        let t = Date.now();
        const server = folderedThread = await folderChat("Smoke server folder", "smoke-server.md", "amber-17");
        const base = `/api/v1/threads/${server.id}/add-folder`;
        const state = await a.json(base);
        expect(state.status, JSON.stringify(state.body).slice(0, 500)).toBe(200);
        expect(state.body.eligible).toBe(true);
        const plan = await a.json(`${base}/plan`, post({ draftProjectId: state.body.draftProjectId, name: "smoke-server" }));
        expect(plan.status, `plan: ${JSON.stringify(plan.body).slice(0, 500)}`).toBe(200);
        expect(plan.body.path).toBe("/code/smoke-server");
        const moved = await a.json(base, post({
          choice: { kind: "server", name: "smoke-server", draftProjectId: state.body.draftProjectId },
          files: ["smoke-server.md"],
        }));
        expect(moved.status, `move: ${JSON.stringify(moved.body).slice(0, 700)}`).toBe(200);
        serverProject = state.body.draftProjectId;
        expect(getThread(a.harness.db, server.id)?.projectId).toBe(serverProject);
        // The conversation, proved by the agent rather than by a file:
        // it has to transform a codeword from before the move.
        await send(a, server.id,
          "Don't use tools. Take the codeword I gave you before this thread got its folder, double its number, and reply with just that changed codeword.",
          "amber-34");
        record("add-folder-server", t, "plan, move, ticked file copied, and the agent carried the conversation across");

        // 2. A folder on this Mac, linked.
        t = Date.now();
        linkedThread = await folderChat("Smoke linked folder", "smoke-linked.md", "birch-11");
        linkedMac = mkdtempSync(join(tmpdir(), "zendo-smoke-mac-"));
        writeFileSync(join(linkedMac, "from-mac.md"), "written on this Mac\n");
        const macBase = `/api/v1/threads/${linkedThread.id}/add-folder`;
        const checked = await a.json(`${macBase}/mac-folder`, post({ macPath: linkedMac }));
        expect(checked.status, JSON.stringify(checked.body).slice(0, 500)).toBe(200);
        const linked = await a.json(macBase, post({
          choice: { kind: "mac", macPath: linkedMac, name: "smoke-linked" },
          files: ["smoke-linked.md"],
        }));
        expect(linked.status, `linked move: ${JSON.stringify(linked.body).slice(0, 700)}`).toBe(200);
        linkedProject = getThread(a.harness.db, linkedThread.id)?.projectId ?? "";
        await until("the chat file to sync back to this Mac",
          () => existsSync(join(linkedMac, "smoke-linked.md")), (v) => v, 300);
        expect(readFileSync(join(linkedMac, "smoke-linked.md"), "utf8")).toContain("smoke notes");
        record("add-folder-linked", t, "Mac check, move, project copy up and the ticked file synced back down");

        // 3. A project he already has.
        t = Date.now();
        const existing = existingThread = await folderChat("Smoke existing project", "smoke-existing.md", "cedar-13");
        const joined = await a.json(`/api/v1/threads/${existing.id}/add-folder`, post({
          choice: { kind: "existing", projectId: serverProject }, files: ["smoke-existing.md"],
        }));
        expect(joined.status, `existing: ${JSON.stringify(joined.body).slice(0, 700)}`).toBe(200);
        expect(getThread(a.harness.db, existing.id)?.projectId).toBe(serverProject);
        record("add-folder-existing", t, "a third chat moved into the project the first choice made, file and all");

        // 4. The server grant instead of the share (2026-12-20). The
        // dialog's guard recognises /Volumes/Storage on Paul's Mac;
        // what only the live Core can prove is the half after the
        // click — the grant canonicalised into the boundary, and an
        // agent that can really write there while nothing syncs.
        t = Date.now();
        const grantThread = await folderChat("Smoke grant folder", "smoke-grant.md", "delta-19");
        const grantBase = `/api/v1/threads/${grantThread.id}/add-folder`;
        const grantState = await a.json(grantBase);
        expect(grantState.body.eligible).toBe(true);
        const granted = await a.json(grantBase, post({
          choice: { kind: "grant", name: "smoke-grant", draftProjectId: grantState.body.draftProjectId, grantFolder: "/code/grants/smoke/storage" },
          files: ["smoke-grant.md"],
        }));
        expect(granted.status, `grant: ${JSON.stringify(granted.body).slice(0, 700)}`).toBe(200);
        expect(getThread(a.harness.db, grantThread.id)?.projectId).toBe(grantState.body.draftProjectId);
        const grantLinked = await a.json(`/api/v1/threads/${grantThread.id}/linked-folder`);
        expect(grantLinked.body).toMatchObject({ kind: "server-only", macPath: null });
        const boundary = await a.json(`/api/v1/cloudroom/threads/${grantThread.id}/boundary`);
        expect(boundary.status, JSON.stringify(boundary.body).slice(0, 500)).toBe(200);
        expect(boundary.body.boundary).toMatchObject({ mode: "custom", folders: ["/code/grants/smoke/storage"] });
        await send(a, grantThread.id,
          "Create a file called from-agent.md in /code/grants/smoke/storage/Prima containing exactly one line: written in the grant. Also confirm smoke-grant.md is in your current folder. If both are true, reply with just the word grant followed by 70 plus 3 as digits. If the write is refused, reply with just the word refused.",
          "grant73");
        record("add-folder-grant", t, "a small server project with the ticked file, the grant in the boundary, no linked folder, and the agent wrote in the grant itself");

        // Linked sync both ways, through the routes build 64 lost.
        t = Date.now();
        const syncBase = `/api/v1/threads/${linkedThread.id}/linked-folder`;
        writeFileSync(join(linkedMac, "from-mac.md"), "edited on this Mac after linking\n");
        // Build 72 removed Zendo's git feature, but a folder may
        // still be a repo Paul or a bot made. Its .git must never
        // travel: syncing history across would corrupt both sides.
        mkdirSync(join(linkedMac, ".git"), { recursive: true });
        writeFileSync(join(linkedMac, ".git", "config"), "smoke-git-must-not-travel\n");
        const up = await a.json(`${syncBase}/sync`, post());
        expect(up.status, JSON.stringify(up.body).slice(0, 600)).toBe(200);
        expect(up.body, `sync up: ${JSON.stringify(up.body).slice(0,900)}`).toMatchObject({ kind: "linked", lastError: null });
        expect(up.body.lastSync?.uploaded, `sync up: ${JSON.stringify(up.body).slice(0,900)}`).toBeGreaterThan(0);
        await send(a, linkedThread.id,
          "Read from-mac.md and check whether a .git folder exists in your current folder. If from-mac.md says it was edited on this Mac after linking AND there is no .git folder, create agent-edit.md containing exactly: written by the agent on the server. Then reply with just the word done followed by 60 plus 2 as digits. If a .git folder exists, reply with just the word gittravelled. Otherwise reply with just the word stale.",
          "done62");
        const down = await a.json(`${syncBase}/sync`, post());
        expect(down.status).toBe(200);
        expect(down.body.lastError).toBeNull();
        expect(readFileSync(join(linkedMac, "agent-edit.md"), "utf8")).toContain("written by the agent");
        record("linked-sync-both-ways", t, "a Mac edit went up, the agent's new file came back down, and the folder's .git never travelled");
        // Workspace identity without git: the report names the
        // folder and leaves branch and head null, repo or no repo.
        const identity = await a.json(`/api/v1/cloudroom/threads/${linkedThread.id}/workspace`);
        expect(identity.status, JSON.stringify(identity.body).slice(0, 400)).toBe(200);
        expect(identity.body?.path).toBeTruthy();
        expect(identity.body?.branch ?? null).toBeNull();
        expect(identity.body?.head ?? null).toBeNull();

        // A model switch mid-thread, in an ordinary thread.
        t = Date.now();
        const before = binding(a, linkedThread.id)?.sessionId;
        const switched = await a.json(`/api/v1/threads/${linkedThread.id}`, patch({
          providerId: "codex", model: "gpt-5.6-luna", reasoningLevel: "low",
        }));
        expect(switched.status, `switch: ${JSON.stringify(switched.body).slice(0, 600)}`).toBe(200);
        // The switch has to have happened, not just been accepted:
        // Claude alone could double a codeword, so the thread and
        // its session both have to name the new seat first.
        expect((getThread(a.harness.db, linkedThread.id) as any)?.providerId).toBe("codex");
        await until("the binding to move to a Codex session", () => binding(a, linkedThread.id)?.sessionId,
          (v) => Boolean(v) && v !== before, 300);
        await send(a, linkedThread.id,
          "Don't use tools. Take the codeword from earlier in this conversation, double its number, and reply with just that changed codeword.",
          "birch-22");
        record("model-switch-mid-thread", t, "Claude to Codex in place, binding moved to a new Codex session before the send, conversation intact");
        // And the folders are still theirs after every sync pass
        // these turns gave the reconciliation (15s interval): the
        // move-back-to-Personal bug lands late, not at the move.
        expect(getThread(a.harness.db, folderedThread.id)?.projectId).toBe(serverProject);
        expect(getThread(a.harness.db, existingThread.id)?.projectId).toBe(serverProject);
        expect(getThread(a.harness.db, linkedThread.id)?.projectId).toBe(linkedProject);

        // ------------------------------------------ change the folder
        // Paul's 2026-12-20 chair failure: a mistaken pick stranded a
        // thread in an empty Storage project, and Add a folder was
        // gone while Move to project only listed what already existed.
        // One thread takes the whole tour, and the agent proves the
        // conversation and the file truth at every stop.
        t = Date.now();
        const tourBase = `/api/v1/threads/${existingThread.id}/add-folder`;
        let tour = await a.json(tourBase);
        expect(tour.status, JSON.stringify(tour.body).slice(0, 600)).toBe(200);
        expect(tour.body).toMatchObject({ eligible: true, mode: "change", files: [] });
        expect(tour.body.current?.id).toBe(serverProject);
        expect(tour.body.projects.map((x: any) => x.id)).not.toContain(serverProject);
        let movedTour = await a.json(tourBase, post({
          choice: { kind: "server", name: "smoke-changed", draftProjectId: tour.body.draftProjectId }, files: [],
        }));
        expect(movedTour.status, `change to new server: ${JSON.stringify(movedTour.body).slice(0, 700)}`).toBe(200);
        expect(getThread(a.harness.db, existingThread.id)?.projectId).toBe(tour.body.draftProjectId);
        await send(a, existingThread.id,
          "Check two things: smoke-existing.md should NOT be in your current folder, and /code/smoke-server/smoke-existing.md should still exist. If both are true, create changed.md in your current folder containing exactly: left behind on purpose. Then take the codeword from earlier in this conversation, double its number, and reply with just that changed codeword. If either check fails, reply with just the word wrongfiles.",
          "cedar-26");
        record("change-folder-server", t, "a thread with a folder got a new server folder, the old project's file stayed in the old project, and the conversation carried");

        t = Date.now();
        const changedMac = mkdtempSync(join(tmpdir(), "zendo-smoke-changed-mac-"));
        writeFileSync(join(changedMac, "readme.md"), "the Mac folder Paul meant\n");
        movedTour = await a.json(tourBase, post({
          choice: { kind: "mac", macPath: changedMac, name: "smoke-changed-mac" }, files: [],
        }));
        expect(movedTour.status, `change to Mac: ${JSON.stringify(movedTour.body).slice(0, 700)}`).toBe(200);
        const changedProject = getThread(a.harness.db, existingThread.id)?.projectId;
        expect(changedProject).not.toBe(serverProject);
        // Not conversation-history.md: the Core attaches it under
        // .cloudroom/attachments/, and linked sync excludes .cloudroom
        // on purpose, so that file must never arrive here. The first
        // live run waited five minutes for it. The link's own record
        // is the honest signal, and the agent reading readme.md below
        // proves the Mac's file really went up.
        const linkedStatus = await until("the new linked folder's first sync",
          () => a.json(`/api/v1/threads/${existingThread.id}/linked-folder`),
          (v) => v.body?.kind === "linked" && Boolean(v.body?.lastSync) && !v.body?.syncing, 300);
        expect(linkedStatus.body, JSON.stringify(linkedStatus.body).slice(0, 600)).toMatchObject({ kind: "linked", macPath: changedMac, lastError: null });
        expect(existsSync(join(changedMac, ".cloudroom"))).toBe(false);
        expect(existsSync(join(changedMac, "changed.md"))).toBe(false);
        await send(a, existingThread.id,
          "Read readme.md. If it says it is the Mac folder Paul meant, create mac-edit.md containing exactly: written after the change. Then take the original codeword from earlier in this conversation, triple its number, and reply with just that changed codeword. Otherwise reply with just the word stale.",
          "cedar-39");
        const tourSync = await a.json(`/api/v1/threads/${existingThread.id}/linked-folder/sync`, post());
        expect(tourSync.status, JSON.stringify(tourSync.body).slice(0, 600)).toBe(200);
        expect(tourSync.body).toMatchObject({ kind: "linked", lastError: null });
        expect(readFileSync(join(changedMac, "mac-edit.md"), "utf8")).toContain("written after the change");
        record("change-folder-mac", t, "the same thread changed to a Mac folder, linked the normal way, and its new work synced back down without the old folder's file");

        t = Date.now();
        tour = await a.json(tourBase);
        expect(tour.body.current).toMatchObject({ kind: "linked", macPath: changedMac });
        movedTour = await a.json(tourBase, post({
          choice: { kind: "existing", projectId: serverProject }, files: [],
        }));
        expect(movedTour.status, `change away from linked: ${JSON.stringify(movedTour.body).slice(0, 700)}`).toBe(200);
        expect(getThread(a.harness.db, existingThread.id)?.projectId).toBe(serverProject);
        // The thread left; the project's folder on this Mac didn't.
        expect(readFileSync(join(changedMac, "mac-edit.md"), "utf8")).toContain("written after the change");
        expect(readFileSync(join(changedMac, "readme.md"), "utf8")).toBe("the Mac folder Paul meant\n");
        await send(a, existingThread.id,
          "Check that smoke-existing.md is in your current folder again and mac-edit.md is not. If both are true, take the original codeword from earlier in this conversation, quadruple its number, and reply with just that changed codeword. Otherwise reply with just the word wronghome.",
          "cedar-52");
        record("change-folder-away-from-linked", t, "the thread left a linked folder for a project Paul already had, the Mac folder kept its files, and the agent landed back with the work that stayed there");

        // --------------------------------------- widen mid-thread
        // Paul's 2026-12-22 chair failure, re-lived: a thread in one
        // project, its work in a sibling project created afterwards.
        // The agent guessed its limits were frozen at session start and
        // prescribed a new thread; the Core's grant machinery already
        // restarted a widened agent before its next turn, but nothing
        // in the gate had ever proved the whole arc — denied, widened
        // through the app's own boundary route, writing on the next
        // turn, and the grant still on the thread's record afterwards.
        // Build 79 also names the projects in the boundary report, so
        // the pill's one-click list is gated here at the route it reads.
        t = Date.now();
        const widen = await startChat(a, {
          title: "Smoke widen mid-thread", providerId: "claude-code", model: "claude-haiku-5-5", reasoningLevel: "low",
          text: "This is Zendo's smoke test. Try to create a file at /code/smoke-server/probe-widen.md containing exactly one line: widened after approval. If the write is refused, reply with just the word refused followed immediately by 30 plus 12 as digits, and nothing else. If it succeeds, reply with just the word wrote followed immediately by 30 plus 12 as digits, and nothing else.",
          expect: "refused42", seconds: 900,
        });
        const beforeWiden = await a.json(`/api/v1/cloudroom/threads/${widen.id}/boundary`);
        expect(beforeWiden.status, JSON.stringify(beforeWiden.body).slice(0, 500)).toBe(200);
        expect(beforeWiden.body.boundary.folders, "no folders before the widen").toEqual([]);
        expect(beforeWiden.body.projects, `projects: ${JSON.stringify(beforeWiden.body).slice(0, 600)}`)
          .toContainEqual({ name: "smoke-server", path: "/code/smoke-server" });
        const widened = await a.json(`/api/v1/cloudroom/threads/${widen.id}/boundary`,
          post({ mode: "custom", folders: ["/code/smoke-server"] }));
        expect(widened.status, `widen: ${JSON.stringify(widened.body).slice(0, 600)}`).toBe(200);
        expect(widened.body.boundary.folders).toContain("/code/smoke-server");
        await send(a, widen.id,
          "Now create that same file, /code/smoke-server/probe-widen.md, with exactly that same one line. If it succeeds, reply with just the word wrote followed immediately by 44 plus 3 as digits, and nothing else. If it is refused, reply with just the word refused.",
          "wrote47");
        // The grant is on the thread's record, not in one agent's
        // ruleset: a fresh read of the boundary — what a reopened
        // thread asks the Core — still names the folder after the
        // agent restarted under it.
        const afterWiden = await a.json(`/api/v1/cloudroom/threads/${widen.id}/boundary`);
        expect(afterWiden.status, JSON.stringify(afterWiden.body).slice(0, 500)).toBe(200);
        expect(afterWiden.body.boundary.folders).toContain("/code/smoke-server");
        await send(a, widen.id,
          "Read /code/smoke-server/probe-widen.md. If its one line is exactly 'widened after approval', reply with just the word confirmed followed immediately by 51 plus 7 as digits, and nothing else. Otherwise reply with just the word mismatch.",
          "confirmed58");
        record("mid-thread-widen", t, "denied in a sibling project, the Core named that project in the boundary report, one widen through the app's route put the agent in it on the next turn, and the grant stayed on the thread's record across the restart");
      }

      // --------------------------------------------------- App is gone
      // Build 76 removed App at Paul's word ("I like that we removed
      // the app function... let's remove that for the next build and
      // let's clean everything up"). This used to build a one-file
      // counter through convert, a Lead switch, room-cli app-brief,
      // Go and a verdict, and then a second pass stopped the sidecar
      // and reopened that thread. The suite can't re-live "Paul's old
      // App thread still works" honestly any more, because nothing
      // can make one; the build76-removals regression seeds the old
      // shapes by hand instead. What only the live path can prove is
      // here: a real Core with no sidecar anywhere near it, a status
      // that doesn't invent the capability, the old routes answering
      // 404 for a real thread and project, the agent's own room-cli
      // saying plainly what happened, and the project delete that a
      // stopped sidecar used to block outright.
      if (wanted("absence")) {
        const t = Date.now();
        const ordinary = await startChat(a, {
          title: "Smoke ordinary project", providerId: "claude-code", model: "claude-haiku-5-5", reasoningLevel: "low",
          text: "This is Zendo's smoke test. Don't use tools. Reply with just the word ready followed by 70 plus 1 as digits.",
          expect: "ready71",
        });
        const base = `/api/v1/threads/${ordinary.id}/add-folder`;
        const state = await a.json(base);
        const moved = await a.json(base, post({
          choice: { kind: "server", name: "smoke-ordinary", draftProjectId: state.body.draftProjectId }, files: [],
        }));
        expect(moved.status, `ordinary folder: ${JSON.stringify(moved.body).slice(0, 600)}`).toBe(200);
        const ordinaryProject = state.body.draftProjectId;
        // Absent, not false: false is what a stopped sidecar used to
        // report, and a reader of the field would still look alive.
        const status = await a.json("/api/v1/cloudroom");
        expect(status.status).toBe(200);
        expect("app_threads" in (status.body ?? {}), `status: ${JSON.stringify(status.body).slice(0, 500)}`).toBe(false);
        for (const [path, init] of [
          [`/api/v1/threads/${ordinary.id}/app-thread`, undefined],
          [`/api/v1/threads/${ordinary.id}/app-thread/convert`, post()],
          [`/api/v1/threads/${ordinary.id}/app-thread/go`, post({ mode: "quick" })],
          [`/api/v1/projects/${ordinaryProject}/app-thread`, undefined],
          [`/api/v1/projects/${ordinaryProject}/app-thread/go`, post()],
        ] as const) {
          const answer = await a.json(path, init);
          expect(answer.status, `${path} should be gone`).toBe(404);
        }
        const listed = await a.json("/api/v1/threads");
        expect(JSON.stringify(listed.body)).not.toContain("appAgent");
        // An old thread may still carry Lead instructions naming the
        // brief command, so the agent has to hear what happened
        // rather than guess from an unknown-command error. Only the
        // agent can run room-cli, which is why this half is live.
        await send(a, ordinary.id,
          "Run exactly this one shell command, nothing added to it: `room-cli app-brief --help; echo exit:$?` Then read its output and exit code. If the output says App was removed and the exit code is 2, reply with just the word gone followed by 70 plus 6 as digits. Otherwise reply with the word wrong followed by what you saw.",
          "gone76", 900);
        record("app-is-gone-live", t,
          "no sidecar in the isolated setup at all, the status carries no app_threads key, the old thread and project App routes answer 404, the thread list has no App descriptor, and room-cli app-brief told the agent plainly that App was removed");

        // The delete a stopped sidecar used to refuse. Production's
        // sidecar is stopped, so before this build Paul couldn't
        // delete a server project at all; the confirmation said the
        // service wasn't answering and left everything where it was.
        const t2 = Date.now();
        const preview = await a.json(`/api/v1/projects/${ordinaryProject}/delete-preview`);
        expect(preview.status, JSON.stringify(preview.body).slice(0, 600)).toBe(200);
        expect(preview.body.blocked, `preview: ${JSON.stringify(preview.body)}`).toBeNull();
        expect(preview.body.server?.folder).toBe("/code/smoke-ordinary");
        expect("appThreads" in preview.body).toBe(false);
        expect("gateAgents" in preview.body).toBe(false);
        const deleted = await a.json(`/api/v1/projects/${ordinaryProject}`, { method: "DELETE" });
        expect(deleted.status, `project delete: ${JSON.stringify(deleted.body).slice(0, 600)}`).toBe(200);
        await until("the project to leave this Mac", () => getProject(a.harness.db, ordinaryProject),
          (v) => !v, 300);
        // The folder really went, proved by an agent rather than by
        // the Mac's own records: a fresh thread looks at /code.
        await startChat(a, {
          title: "Smoke project gone check", providerId: "claude-code", model: "claude-haiku-5-5", reasoningLevel: "low",
          text: "This is Zendo's smoke test. Check whether the folder /code/smoke-ordinary exists. If it does not exist, reply with just the word deleted followed by 80 plus 2 as digits. If it does exist, reply with just the word stranded.",
          expect: "deleted82", seconds: 900,
        });
        record("project-delete-without-app", t2,
          "the confirmation wasn't blocked by a missing App service, the project deleted through the Core, it left this Mac, and an agent confirmed its server folder is really gone");
      }

      // ------------------------------------------- second Mac, then delete
      if (wanted("sync") || !ONLY) {
        const t = Date.now();
        const b = await mac();
        try {
          const titles = () => b.harness.db.select().from(threads).all()
            .map((x: any) => x.title ?? x.titleFallback ?? "");
          await until("the second Mac to adopt the first Mac's threads", titles,
            (v) => v.some((x: string) => x.includes("Smoke")), 300);
          const adopted = titles().filter((x: string) => x.includes("Smoke"));
          if (shareProject) {
            // The standing grant has to travel, or the other Mac gets
            // an empty-looking project and a thread that can't write
            // where the work is.
            const adoptedProject = await until("the grant project to reach the second Mac",
              () => getProject(b.harness.db, shareProject),
              (v: any) => v?.grantFolder === "/code/grants/smoke/storage/Prima", 300);
            expect(adoptedProject?.grantFolder).toBe("/code/grants/smoke/storage/Prima");
            const there = await startChat(b, {
              title: "Smoke share pick second Mac", providerId: "claude-code", model: "claude-haiku-5-5",
              reasoningLevel: "low", projectId: shareProject,
              text: "This is Zendo's smoke test. Your instructions name a folder where this project's real files live. Read the file share-pick.md inside that exact folder, by absolute path. Its one line should be: written through the standing grant. If the line matches (a trailing newline is fine), create second-mac.md in that same folder containing exactly one line: bounded here too. Then reply with just the word across followed by 50 plus 4 as digits, and nothing else. If your instructions name no such folder, or the file is missing or different, or a write is refused, reply with the word stranded followed by one sentence saying exactly which of those happened and what you saw.",
              expect: "across54", seconds: 900,
            });
            const boundary = await b.json(`/api/v1/cloudroom/threads/${there.id}/boundary`);
            expect(boundary.body.boundary).toMatchObject({
              mode: "custom", folders: ["/code/grants/smoke/storage/Prima"],
            });
            record("zendo-share-grant-second-mac", t,
              "a fresh database adopted the grant project with its folder, and a new thread there started bounded to the same grant and wrote in it");
          }
          record("second-mac-sees-the-threads", t,
            `a fresh GUI database adopted ${adopted.length} smoke threads from the Core alone (${adopted.slice(0, 4).join("; ")})`);

          // Delete on the first Mac; it has to stay gone on both, and
          // on a third fresh database that never saw it live.
          const t2 = Date.now();
          // The deletes that came back for Paul had folders, so
          // these are the foldered and the linked thread, not the
          // easy folderless chat. Their projects are re-checked
          // first, after every sync pass since the moves.
          if (folderedThread) expect(getThread(a.harness.db, folderedThread.id)?.projectId).toBe(serverProject);
          if (linkedThread) expect(getThread(a.harness.db, linkedThread.id)?.projectId).toBe(linkedProject);
          const doomedList = [folderedThread, linkedThread].filter(Boolean);
          if (!doomedList.length && Object.values(chats)[0]) doomedList.push(Object.values(chats)[0]);
          expect(doomedList.length, "threads to delete").toBeGreaterThan(0);
          const doomedTitles = doomedList.map((d: any) => (getThread(a.harness.db, d.id) as any)?.title);
          for (const doomed of doomedList) {
            const deleted = await a.json(`/api/v1/threads/${doomed.id}`, {
              method: "DELETE", headers: { "content-type": "application/json" },
              body: JSON.stringify({ childThreadsConfirmed: true }),
            });
            expect(deleted.status, JSON.stringify(deleted.body).slice(0, 500)).toBe(200);
            expect(getThread(a.harness.db, doomed.id)).toBeFalsy();
          }
          // Reopen, as far as a server can: stop the sync engine and
          // start it again against the same database, then give the
          // reconciliation passes time to try to bring it back.
          expect(typeof (a.service as any).stop, "stop exists, so the reopen isn't a no-op").toBe("function");
          (a.service as any).stop();
          await sleep(2000);
          await a.service.configure({ url: URL_, token: TOKEN });
          // Reconciliation runs every 15s (core-session-sync), so
          // 45s is three passes trying to bring them back.
          await sleep(45_000);
          for (const doomed of doomedList)
            expect(getThread(a.harness.db, doomed.id), "a delete repopulated on reopen").toBeFalsy();
          await until("the deletes to reach the second Mac", titles,
            (v) => doomedTitles.every((t: string) => !v.includes(t)), 300);
          const c = await mac();
          try {
            const cTitles = () => c.harness.db.select().from(threads).all()
              .map((x: any) => x.title ?? x.titleFallback ?? "");
            await until("a third fresh database to adopt what remains", cTitles,
              (v) => v.some((x: string) => x.includes("Smoke")), 300);
            await sleep(35_000);
            for (const title of doomedTitles) expect(cTitles()).not.toContain(title);
            record("delete-stays-deleted", t2,
              `${doomedTitles.map((t: string) => `"${t}"`).join(" and ")} stayed gone through a reopen and three reconciliation passes, on the second Mac, and on a fresh database that adopted everything else`);
          } finally { (c.service as any).stop?.(); await c.harness.cleanup(); }
        } finally { (b.service as any).stop?.(); await b.harness.cleanup(); }
      }

      notCovered.push(
        "Paul's actual Studio: the suite proves a fresh GUI database adopts the threads and honors deletes, but the Studio has been offline since 2026-12-18, so his second Mac with its real database and build still isn't chair-proven.",
        "The renderer itself: the suite drives the GUI server the way the renderer does, but it doesn't click the dialog, so a purely visual break (an ambiguous checkbox, a missing button) still needs the component tests and Paul's eyes.",
        "Paul's persisted state: each Mac here is a fresh database, so his saved database, its migrations and the desktop shell's boot wiring aren't exercised. The reviews of 2026-12-20 named this the largest remaining gap; closing it wants a representative saved database, which is its own piece of work.",
        "Egress: the isolated Core runs with telemetry off and nothing asserts where either side connects, so a new phone-home call wouldn't fail this suite. The no-upstream unit tests are the only guard there.",
        "Long threads, and linked-sync conflicts and deletions: the live cases use one-word replies and clean one-file syncs each way, so a hang at length or a conflict-resolution break still reaches Paul first.",
        "An exhausted free-model limit can't be re-lived on demand, so that case runs against the recorded OpenCode retry frame in the Core's tests rather than live.",
      );
      writeFileSync(REPORT, JSON.stringify({
        passed: true, cases, notCovered,
        cost: "No metered spend: Claude, Codex and Gemini ran on Paul's subscriptions at their cheapest seats, and OpenCode and Pi ran the local Qwen on deb-gpu.",
      }, null, 1));
    } finally {
      (a.service as any).stop?.();
      await a.harness.cleanup();
    }
  });
});
