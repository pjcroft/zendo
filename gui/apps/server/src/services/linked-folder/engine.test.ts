// The linked folder's safety cases, run against two real folders and
// the real server script (the fake "server" is bash running the same
// Python the Core would). These are the never-cut tests: a sync that
// overwrites Paul's edit, deletes a file from his Mac, or copies half a
// file an agent is still writing is worse than no sync at all, and each
// of those has a test that fails if the guard comes out.
import { spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  syncLinkedFolder,
  type Manifest,
  type RemoteFolder,
} from "./engine.js";
import { serverFolder, type RunOnServer } from "./remote.js";

let base: string;
let mac: string;
let server: string;

const runBash: RunOnServer = (command, stdin) =>
  new Promise((resolve, reject) => {
    const child = spawn("bash", ["-c", command]);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (c: Buffer) => out.push(c));
    child.stderr.on("data", (c: Buffer) => err.push(c));
    child.on("error", reject);
    child.on("close", (code) =>
      resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err) }),
    );
    child.stdin.end(stdin);
  });

function put(root: string, rel: string, text: string) {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
}
const read = (root: string, rel: string) =>
  readFileSync(join(root, rel), "utf8");
const has = (root: string, rel: string) => existsSync(join(root, rel));

function sync(manifest: Manifest | null, extra: object = {}) {
  return syncLinkedFolder({
    macPath: mac,
    manifest,
    remote: serverFolder(runBash, server),
    now: new Date("2026-12-18T17:30:00"),
    ...extra,
  });
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "zendo-linked-"));
  mac = join(base, "Documents", "APP Test");
  server = join(base, "code", "APP-Test");
  mkdirSync(mac, { recursive: true });
  mkdirSync(server, { recursive: true });
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe("the first sync, which is also APP Test's adoption", () => {
  it("brings the server's work down and removes nothing", async () => {
    put(mac, "notes.md", "the idea\n");
    put(server, "notes.md", "the idea\n");
    put(server, "src/app.ts", "export const app = 1;\n");
    put(server, "README.md", "# APP Test\n");
    const { summary, manifest } = await sync(null);
    expect(summary.firstSync).toBe(true);
    expect(summary.downloaded.sort()).toEqual(["README.md", "src/app.ts"]);
    expect(summary.movedAside).toEqual([]);
    expect(summary.conflicts).toEqual([]);
    expect(read(mac, "src/app.ts")).toContain("app = 1");
    expect(Object.keys(manifest).sort()).toEqual([
      "README.md",
      "notes.md",
      "src/app.ts",
    ]);
  });

  it("carries a Mac-only file up instead of reading it as deleted", async () => {
    // The old one-time copy skipped plenty. Without a manifest there's
    // no honest way to call this a deletion, so it travels.
    put(mac, "sketch.txt", "mine\n");
    put(server, "src/app.ts", "x\n");
    const { summary } = await sync(null);
    expect(summary.uploaded).toEqual(["sketch.txt"]);
    expect(read(server, "sketch.txt")).toBe("mine\n");
    expect(has(mac, "sketch.txt")).toBe(true);
  });

  it("asks about a file both sides have in different versions", async () => {
    put(mac, "app.ts", "paul's version\n");
    put(server, "app.ts", "the agent's version\n");
    const { summary, manifest } = await sync(null);
    expect(summary.conflicts).toHaveLength(1);
    expect(summary.conflicts[0].kind).toBe("first-sync-differs");
    expect(read(mac, "app.ts")).toBe("paul's version\n");
    expect(read(server, "app.ts")).toBe("the agent's version\n");
    expect(manifest["app.ts"]).toBeUndefined();
  });
});

describe("ordinary syncs", () => {
  async function settled() {
    put(mac, "app.ts", "one\n");
    put(server, "app.ts", "one\n");
    put(server, "lib/util.ts", "util\n");
    return (await sync(null)).manifest;
  }

  it("brings gate work down and sends Paul's edits up", async () => {
    const manifest = await settled();
    put(server, "app.ts", "two, by the Builder\n");
    put(mac, "lib/util.ts", "util, edited by Paul\n");
    const { summary } = await sync(manifest);
    expect(summary.downloaded).toEqual(["app.ts"]);
    expect(summary.uploaded).toEqual(["lib/util.ts"]);
    expect(read(mac, "app.ts")).toContain("Builder");
    expect(read(server, "lib/util.ts")).toContain("Paul");
  });

  it("is a no-op when nothing moved, and again after a sync", async () => {
    const manifest = await settled();
    const again = await sync(manifest);
    expect(again.summary.downloaded).toEqual([]);
    expect(again.summary.uploaded).toEqual([]);
    put(server, "new.ts", "n\n");
    const moved = await sync(again.manifest);
    const repeated = await sync(moved.manifest);
    expect(repeated.summary.downloaded).toEqual([]);
    expect(repeated.summary.conflicts).toEqual([]);
  });

  it("keeps the executable bit and binary bytes intact", async () => {
    const bytes = Buffer.from([0, 159, 146, 150, 0, 255, 10, 13]);
    writeFileSync(join(server, "logo.png"), bytes);
    put(server, "run.sh", "#!/bin/sh\necho hi\n");
    const { chmodSync } = await import("node:fs");
    chmodSync(join(server, "run.sh"), 0o755);
    await sync(null);
    expect(readFileSync(join(mac, "logo.png"))).toEqual(bytes);
    expect(statSync(join(mac, "run.sh")).mode & 0o111).not.toBe(0);
  });

  it("leaves dependencies, caches, git and secrets where they are", async () => {
    put(server, "node_modules/pkg/index.js", "x\n");
    put(server, ".git/config", "x\n");
    put(server, ".warroom/app/state.json", "{}\n");
    put(server, ".env", "SECRET=server\n");
    put(server, ".env.example", "SECRET=\n");
    put(server, "dist/index.html", "<p>built</p>\n");
    put(mac, ".env", "SECRET=paul\n");
    const { summary } = await sync(null);
    expect(summary.downloaded.sort()).toEqual([
      ".env.example",
      "dist/index.html",
    ]);
    expect(read(mac, ".env")).toBe("SECRET=paul\n");
    expect(read(server, ".env")).toBe("SECRET=server\n");
    expect(has(mac, "node_modules")).toBe(false);
  });
});

describe("deletions, the sharp edge", () => {
  async function settled() {
    put(server, "app.ts", "one\n");
    put(server, "old/draft.md", "draft\n");
    return (await sync(null)).manifest;
  }

  it("moves an agent-deleted file aside, never off the Mac", async () => {
    const manifest = await settled();
    rmSync(join(server, "old/draft.md"));
    const { summary, manifest: next } = await sync(manifest);
    expect(summary.movedAside).toEqual(["old/draft.md"]);
    expect(summary.removedTo).toMatch(/^Zendo removed files\//);
    expect(has(mac, "old/draft.md")).toBe(false);
    expect(read(mac, `${summary.removedTo}/old/draft.md`)).toBe("draft\n");
    expect(next["old/draft.md"]).toBeUndefined();
    // And it stays put: the removed-files folder doesn't sync back up.
    const again = await sync(next);
    expect(again.summary.uploaded).toEqual([]);
    expect(has(server, "Zendo removed files")).toBe(false);
  });

  it("asks before believing a Mac deletion means the server's too", async () => {
    const manifest = await settled();
    rmSync(join(mac, "app.ts"));
    const { summary, manifest: next } = await sync(manifest);
    expect(summary.conflicts.map((c) => c.kind)).toEqual(["mac-deleted"]);
    expect(has(server, "app.ts")).toBe(true);
    // Paul says the server's copy goes too. Only then does it.
    const c = summary.conflicts[0];
    const done = await sync(next, {
      resolutions: {
        "app.ts": {
          choice: "mac",
          macHash: c.macHash,
          serverHash: c.serverHash,
        },
      },
    });
    expect(done.summary.removedOnServer).toEqual(["app.ts"]);
    expect(has(server, "app.ts")).toBe(false);
  });

  it("brings a Mac-deleted file back when Paul picks the server", async () => {
    const manifest = await settled();
    rmSync(join(mac, "app.ts"));
    const { summary, manifest: next } = await sync(manifest);
    const c = summary.conflicts[0];
    const done = await sync(next, {
      resolutions: {
        "app.ts": {
          choice: "server",
          macHash: c.macHash,
          serverHash: c.serverHash,
        },
      },
    });
    expect(done.summary.downloaded).toEqual(["app.ts"]);
    expect(read(mac, "app.ts")).toBe("one\n");
  });

  it("won't remove a file Paul edited, even when the agent deleted it", async () => {
    const manifest = await settled();
    rmSync(join(server, "app.ts"));
    put(mac, "app.ts", "Paul kept working on this\n");
    const { summary } = await sync(manifest);
    expect(summary.conflicts.map((c) => c.kind)).toEqual([
      "server-deleted-mac-changed",
    ]);
    expect(read(mac, "app.ts")).toContain("Paul kept working");
  });
});

describe("conflicts and Paul's answers", () => {
  async function clashed() {
    put(server, "app.ts", "one\n");
    const manifest = (await sync(null)).manifest;
    put(server, "app.ts", "the agent's two\n");
    put(mac, "app.ts", "Paul's two\n");
    return sync(manifest);
  }

  it("never overwrites an edit made during a run", async () => {
    const { summary } = await clashed();
    expect(summary.conflicts.map((c) => c.kind)).toEqual(["both-changed"]);
    expect(read(mac, "app.ts")).toBe("Paul's two\n");
    expect(read(server, "app.ts")).toBe("the agent's two\n");
  });

  it("keeps Paul's version aside when he picks the server's", async () => {
    const { summary, manifest } = await clashed();
    const c = summary.conflicts[0];
    const done = await sync(manifest, {
      resolutions: {
        "app.ts": {
          choice: "server",
          macHash: c.macHash,
          serverHash: c.serverHash,
        },
      },
    });
    expect(read(mac, "app.ts")).toBe("the agent's two\n");
    expect(read(mac, `${done.summary.removedTo}/app.ts`)).toBe("Paul's two\n");
  });

  it("sends Paul's version up when he picks his", async () => {
    const { summary, manifest } = await clashed();
    const c = summary.conflicts[0];
    const done = await sync(manifest, {
      resolutions: {
        "app.ts": {
          choice: "mac",
          macHash: c.macHash,
          serverHash: c.serverHash,
        },
      },
    });
    expect(done.summary.uploaded).toEqual(["app.ts"]);
    expect(read(server, "app.ts")).toBe("Paul's two\n");
  });

  it("asks again when the file moved after Paul was shown the choice", async () => {
    const { summary, manifest } = await clashed();
    const c = summary.conflicts[0];
    put(server, "app.ts", "a third version, after the question\n");
    const done = await sync(manifest, {
      resolutions: {
        "app.ts": {
          choice: "mac",
          macHash: c.macHash,
          serverHash: c.serverHash,
        },
      },
    });
    expect(done.summary.conflicts).toHaveLength(1);
    expect(done.summary.uploaded).toEqual([]);
    expect(read(server, "app.ts")).toContain("third version");
  });

  it("syncs the rest of the folder while one file waits for Paul", async () => {
    put(server, "app.ts", "one\n");
    const manifest = (await sync(null)).manifest;
    put(server, "app.ts", "agent\n");
    put(mac, "app.ts", "paul\n");
    put(server, "other.ts", "fresh gate work\n");
    const { summary } = await sync(manifest);
    expect(summary.conflicts).toHaveLength(1);
    expect(summary.downloaded).toEqual(["other.ts"]);
  });
});

describe("files still moving, and recovery", () => {
  it("defers a file the agent is still writing instead of copying half", async () => {
    put(server, "app.ts", "one\n");
    const manifest = (await sync(null)).manifest;
    put(server, "app.ts", "two\n");
    const real = serverFolder(runBash, server);
    const racing: RemoteFolder = {
      ...real,
      read: async (path, size) => {
        // The agent saves again between the listing and the read.
        put(server, path, "three, longer than the listing saw\n");
        return real.read(path, size);
      },
    };
    const { summary, manifest: next } = await syncLinkedFolder({
      macPath: mac,
      manifest,
      remote: racing,
    });
    expect(summary.deferred).toEqual(["app.ts"]);
    expect(read(mac, "app.ts")).toBe("one\n");
    // The next sync, with the file settled, takes it whole.
    const done = await sync(next);
    expect(done.summary.downloaded).toEqual(["app.ts"]);
    expect(read(mac, "app.ts")).toContain("three");
  });

  it("refuses an upload when the server file moved since the plan", async () => {
    put(server, "app.ts", "one\n");
    const manifest = (await sync(null)).manifest;
    put(mac, "app.ts", "Paul's edit\n");
    const real = serverFolder(runBash, server);
    const racing: RemoteFolder = {
      ...real,
      list: async () => {
        const listing = await real.list();
        put(server, "app.ts", "the agent got there first\n");
        return listing;
      },
    };
    const { summary } = await syncLinkedFolder({
      macPath: mac,
      manifest,
      remote: racing,
    });
    expect(summary.deferred).toEqual(["app.ts"]);
    expect(read(server, "app.ts")).toContain("agent got there first");
  });

  it("heals after a crash that lost the manifest write", async () => {
    put(server, "app.ts", "one\n");
    put(server, "gone.ts", "g\n");
    const manifest = (await sync(null)).manifest;
    put(server, "app.ts", "two\n");
    rmSync(join(server, "gone.ts"));
    await sync(manifest);
    // The app died before saving the new manifest, so the old one comes
    // back. Both sides already agree on app.ts, and gone.ts is absent
    // from both — the sync should notice, not resurrect or re-remove.
    const healed = await sync(manifest);
    expect(healed.summary.conflicts).toEqual([]);
    expect(healed.summary.downloaded).toEqual([]);
    expect(healed.summary.movedAside).toEqual([]);
    expect(healed.manifest["gone.ts"]).toBeUndefined();
    expect(read(mac, "app.ts")).toBe("two\n");
  });

  it("keeps what landed when the server drops partway through", async () => {
    put(server, "a.ts", "a\n");
    put(server, "b.ts", "b\n");
    put(server, "c.ts", "c\n");
    const real = serverFolder(runBash, server);
    let reads = 0;
    const flaky: RemoteFolder = {
      ...real,
      read: async (path, size) => {
        if (++reads > 1) throw new Error("connection dropped");
        return real.read(path, size);
      },
    };
    await expect(
      syncLinkedFolder({ macPath: mac, manifest: null, remote: flaky }),
    ).rejects.toThrow("connection dropped");
    expect(has(mac, "a.ts")).toBe(true);
    // Retrying from the same starting point finishes the job: a.ts is
    // already identical on both sides, so nothing asks about it.
    const done = await sync(null);
    expect(done.summary.conflicts).toEqual([]);
    expect(read(mac, "c.ts")).toBe("c\n");
  });
});

describe("names neither side should trust", () => {
  it("won't follow links on either side", async () => {
    put(base, "outside.txt", "not the project's\n");
    symlinkSync(join(base, "outside.txt"), join(server, "sneaky.txt"));
    symlinkSync(base, join(server, "sneaky-dir"));
    put(server, "app.ts", "one\n");
    const { summary } = await sync(null);
    expect(summary.downloaded).toEqual(["app.ts"]);
    expect(summary.skipped.map((s) => s.path).sort()).toEqual([
      "sneaky-dir",
      "sneaky.txt",
    ]);
    expect(has(mac, "sneaky.txt")).toBe(false);
  });

  it("refuses to write through a linked folder on the Mac", async () => {
    symlinkSync(base, join(mac, "src"));
    put(server, "src/evil.ts", "x\n");
    const { summary } = await sync(null);
    expect(summary.downloaded).toEqual([]);
    expect(has(base, "evil.ts")).toBe(false);
  });

  it("holds both files when only their case differs", async () => {
    put(server, "Readme.md", "a\n");
    put(server, "README.md", "b\n");
    // A case-insensitive disk (a Mac running these tests) can't even
    // hold the setup; the server can, which is the point of the guard.
    const { readdirSync } = await import("node:fs");
    if (readdirSync(server).length < 2) return;
    const { summary } = await sync(null);
    expect(summary.downloaded).toEqual([]);
    expect(summary.skipped.every((s) => s.reason === "case-collision")).toBe(
      true,
    );
  });

  it("names a file that's too large instead of treating it as gone", async () => {
    put(server, "app.ts", "one\n");
    const manifest = (await sync(null)).manifest;
    const { truncateSync } = await import("node:fs");
    truncateSync(join(server, "app.ts"), 51 * 1024 * 1024);
    const { summary, manifest: next } = await sync(manifest);
    expect(summary.skipped.map((s) => s.reason)).toContain("too-large");
    expect(summary.movedAside).toEqual([]);
    expect(read(mac, "app.ts")).toBe("one\n");
    expect(next["app.ts"]).toEqual(manifest["app.ts"]);
  });
});

// The cases a cross-review found the first version getting wrong
// (build 64, Sonnet). Each of these fails against that version: an
// unreadable folder stripped Paul's tree, "Keep mine" was the end of
// the agent's copy, and a branch switch synced itself over both sides.
describe("what the cross-review caught", () => {
  // Root reads a 000 folder happily, so these two only mean anything
  // as an ordinary user. They were also run by hand as one.
  const asRoot = process.getuid?.() === 0;

  it.skipIf(asRoot)(
    "holds a whole subtree when a server subfolder can't be read",
    async () => {
      put(server, "app.ts", "one\n");
      put(server, "src/a.ts", "a\n");
      put(server, "src/deep/b.ts", "b\n");
      const manifest = (await sync(null)).manifest;
      chmodSync(join(server, "src"), 0o000);
      try {
        const { summary, manifest: next } = await sync(manifest);
        // Not one file moved. The folder is named as unreadable, and
        // the manifest still remembers everything under it.
        expect(summary.movedAside).toEqual([]);
        expect(summary.conflicts).toEqual([]);
        expect(summary.skipped).toContainEqual({
          path: "src",
          reason: "unreadable",
          side: "server",
        });
        expect(read(mac, "src/a.ts")).toBe("a\n");
        expect(read(mac, "src/deep/b.ts")).toBe("b\n");
        expect(next["src/a.ts"]).toEqual(manifest["src/a.ts"]);
        expect(next["src/deep/b.ts"]).toEqual(manifest["src/deep/b.ts"]);
      } finally {
        chmodSync(join(server, "src"), 0o755);
      }
      // And once it can be read again, nothing pretends anything moved.
      const after = await sync(manifest);
      expect(after.summary.movedAside).toEqual([]);
      expect(after.summary.conflicts).toEqual([]);
      expect(after.summary.downloaded).toEqual([]);
    },
  );

  it.skipIf(asRoot)(
    "holds a whole subtree when a Mac subfolder can't be read",
    async () => {
      put(server, "app.ts", "one\n");
      put(server, "src/a.ts", "a\n");
      put(server, "src/deep/b.ts", "b\n");
      const manifest = (await sync(null)).manifest;
      chmodSync(join(mac, "src"), 0o000);
      try {
        const { summary, manifest: next } = await sync(manifest);
        // No stack of "you deleted this" prompts for a folder Paul
        // simply can't read right now, and nothing goes up or down.
        expect(summary.conflicts).toEqual([]);
        expect(summary.downloaded).toEqual([]);
        expect(summary.uploaded).toEqual([]);
        expect(summary.movedAside).toEqual([]);
        expect(next["src/a.ts"]).toEqual(manifest["src/a.ts"]);
      } finally {
        chmodSync(join(mac, "src"), 0o755);
      }
    },
  );

  async function manyFiles(count: number) {
    for (let n = 0; n < count; n++) {
      const rel = `src/file-${String(n).padStart(3, "0")}.ts`;
      put(mac, rel, `file ${n}\n`);
      put(server, rel, `file ${n}\n`);
    }
    put(mac, "keep.ts", "keep\n");
    put(server, "keep.ts", "keep\n");
    return (await sync(null)).manifest;
  }
  const removeServerFiles = (count: number) => {
    for (let n = 0; n < count; n++)
      rmSync(join(server, `src/file-${String(n).padStart(3, "0")}.ts`));
  };

  it("asks before moving aside a large share of the folder, and honours the answer", async () => {
    const manifest = await manyFiles(30);
    removeServerFiles(25);
    put(server, "keep.ts", "keep, edited by the agent\n");
    const held = await sync(manifest);
    // Nothing moved, the rest of the sync still happened, and the
    // question names exactly the files at stake.
    expect(held.summary.movedAside).toEqual([]);
    expect(held.summary.downloaded).toEqual(["keep.ts"]);
    expect(held.summary.massRemoval?.paths).toHaveLength(25);
    expect(has(mac, "src/file-000.ts")).toBe(true);
    expect(held.manifest["src/file-000.ts"]).toBeTruthy();

    // An answer to a different question doesn't count. If the folder
    // moved since Paul was shown the list, he gets asked again.
    const stale = await sync(held.manifest, {
      massRemoval: { token: "not-the-token", choice: "move-aside" },
    });
    expect(stale.summary.movedAside).toEqual([]);
    expect(stale.summary.massRemoval?.paths).toHaveLength(25);

    const done = await sync(held.manifest, {
      massRemoval: {
        token: held.summary.massRemoval!.token,
        choice: "move-aside",
      },
    });
    expect(done.summary.movedAside).toHaveLength(25);
    expect(done.summary.massRemoval).toBeNull();
    expect(has(mac, "src/file-000.ts")).toBe(false);
    expect(read(mac, `${done.summary.removedTo}/src/file-000.ts`)).toBe(
      "file 0\n",
    );
  });

  it("sends the files back up when Paul says they weren't meant to go", async () => {
    const manifest = await manyFiles(30);
    removeServerFiles(25);
    const held = await sync(manifest);
    const done = await sync(held.manifest, {
      massRemoval: {
        token: held.summary.massRemoval!.token,
        choice: "restore",
      },
    });
    expect(done.summary.uploaded).toHaveLength(25);
    expect(done.summary.movedAside).toEqual([]);
    expect(read(server, "src/file-000.ts")).toBe("file 0\n");
    expect((await sync(done.manifest)).summary.massRemoval).toBeNull();
  });

  it("doesn't make a ceremony of ordinary housekeeping", async () => {
    const manifest = await manyFiles(30);
    removeServerFiles(10);
    const { summary } = await sync(manifest);
    expect(summary.massRemoval).toBeNull();
    expect(summary.movedAside).toHaveLength(10);
  });

  it("keeps the agent's copy aside when Paul keeps his", async () => {
    put(server, "app.ts", "one\n");
    const manifest = (await sync(null)).manifest;
    put(server, "app.ts", "the agent's two\n");
    put(mac, "app.ts", "Paul's two\n");
    const clashed = await sync(manifest);
    const c = clashed.summary.conflicts[0];
    const done = await sync(clashed.manifest, {
      resolutions: {
        "app.ts": {
          choice: "mac",
          macHash: c.macHash,
          serverHash: c.serverHash,
        },
      },
    });
    expect(read(server, "app.ts")).toBe("Paul's two\n");
    const [stamp] = readdirSync(join(server, ".zendo-removed"));
    expect(read(server, `.zendo-removed/${stamp}/app.ts`)).toBe(
      "the agent's two\n",
    );
    // The kept copy doesn't sync back down as project files.
    const again = await sync(done.manifest);
    expect(again.summary.downloaded).toEqual([]);
    expect(has(mac, ".zendo-removed")).toBe(false);
  });

  it("keeps a copy aside on the server even when Paul says delete it there too", async () => {
    put(server, "old/draft.md", "the agent's draft\n");
    const manifest = (await sync(null)).manifest;
    rmSync(join(mac, "old/draft.md"));
    const asked = await sync(manifest);
    const c = asked.summary.conflicts[0];
    const done = await sync(asked.manifest, {
      resolutions: {
        "old/draft.md": {
          choice: "mac",
          macHash: c.macHash,
          serverHash: c.serverHash,
        },
      },
    });
    expect(done.summary.removedOnServer).toEqual(["old/draft.md"]);
    expect(has(server, "old/draft.md")).toBe(false);
    const [stamp] = readdirSync(join(server, ".zendo-removed"));
    expect(read(server, `.zendo-removed/${stamp}/old/draft.md`)).toBe(
      "the agent's draft\n",
    );
  });

  function putGit(root: string, head: string, branch?: string) {
    put(root, ".git/HEAD", head);
    if (branch) put(root, `.git/refs/heads/${branch}`, `${"a".repeat(40)}\n`);
  }

  it("refuses to sync two different branches into each other", async () => {
    putGit(mac, "ref: refs/heads/main\n", "main");
    putGit(server, "ref: refs/heads/feature-x\n", "feature-x");
    put(mac, "app.ts", "main's version\n");
    put(server, "app.ts", "the feature's version\n");
    put(server, "only-on-feature.ts", "x\n");
    await expect(sync(null)).rejects.toThrow(/"main".*"feature-x"/s);
    // Refused before anything wrote, in either direction.
    expect(read(mac, "app.ts")).toBe("main's version\n");
    expect(has(mac, "only-on-feature.ts")).toBe(false);
    expect(read(server, "app.ts")).toBe("the feature's version\n");
  });

  it("doesn't let a detached HEAD or an unborn branch block a project", async () => {
    putGit(mac, "ref: refs/heads/main\n", "main");
    putGit(server, `${"b".repeat(40)}\n`); // detached
    put(server, "app.ts", "one\n");
    const first = await sync(null);
    expect(first.summary.downloaded).toEqual(["app.ts"]);
    // A fresh git init on another branch name, nothing committed yet.
    putGit(server, "ref: refs/heads/someday\n");
    put(server, "more.ts", "m\n");
    const second = await sync(first.manifest);
    expect(second.summary.downloaded).toEqual(["more.ts"]);
    // Same branch on both sides, of course, syncs.
    putGit(server, "ref: refs/heads/main\n", "main");
    put(server, "third.ts", "t\n");
    expect((await sync(second.manifest)).summary.downloaded).toEqual([
      "third.ts",
    ]);
  });

  it("holds folders that differ only by case, not just files", async () => {
    put(server, "Foo/x.ts", "x\n");
    put(server, "foo/y.ts", "y\n");
    if (readdirSync(server).length < 2) return; // case-insensitive disk
    put(server, "app.ts", "one\n");
    const { summary } = await sync(null);
    expect(summary.downloaded).toEqual(["app.ts"]);
    expect(
      summary.skipped
        .filter((x) => x.reason === "case-collision")
        .map((x) => x.path)
        .sort(),
    ).toEqual(["Foo/x.ts", "foo/y.ts"]);
    expect(has(mac, "Foo")).toBe(false);
  });

  it("holds two spellings of the same accented name", async () => {
    const nfc = "caf\u00e9.txt";
    const nfd = "cafe\u0301.txt";
    put(server, nfc, "server\n");
    put(mac, nfd, "paul\n");
    // Some filesystems hand the name back in one form either way, in
    // which case there's only one spelling and nothing to hold.
    if (readdirSync(mac)[0] === readdirSync(server)[0]) return;
    const { summary } = await sync(null);
    expect(summary.downloaded).toEqual([]);
    expect(summary.uploaded).toEqual([]);
    expect(summary.conflicts).toEqual([]);
    expect(summary.skipped.every((x) => x.reason === "case-collision")).toBe(
      true,
    );
    expect(summary.skipped).toHaveLength(2);
  });

  it("won't let a stale manifest entry hold a live file forever", async () => {
    put(server, "Readme.md", "old\n");
    const manifest = (await sync(null)).manifest;
    rmSync(join(mac, "Readme.md"));
    rmSync(join(server, "Readme.md"));
    put(server, "README.md", "the same file, renamed for case\n");
    const { summary, manifest: next } = await sync(manifest);
    expect(summary.downloaded).toEqual(["README.md"]);
    expect(summary.skipped).toEqual([]);
    expect(next["Readme.md"]).toBeUndefined();
    expect(read(mac, "README.md")).toContain("renamed");
  });

  it("won't move aside an edit Paul saved between the scan and the move", async () => {
    put(server, "app.ts", "one\n");
    const manifest = (await sync(null)).manifest;
    rmSync(join(server, "app.ts"));
    const real = serverFolder(runBash, server);
    const racing: RemoteFolder = {
      ...real,
      list: async () => {
        const listing = await real.list();
        // Let the Mac scan finish, then Paul saves.
        await new Promise((r) => setTimeout(r, 200));
        put(mac, "app.ts", "Paul, saving right now\n");
        return listing;
      },
    };
    const { summary, manifest: next } = await syncLinkedFolder({
      macPath: mac,
      manifest,
      remote: racing,
    });
    expect(summary.movedAside).toEqual([]);
    expect(summary.deferred).toEqual(["app.ts"]);
    expect(read(mac, "app.ts")).toBe("Paul, saving right now\n");
    // The next sync sees it for what it is and asks.
    const after = await sync(next);
    expect(after.summary.conflicts.map((c) => c.kind)).toEqual([
      "server-deleted-mac-changed",
    ]);
  });

  it("defers one failed upload instead of aborting the folder", async () => {
    put(server, "a-first.ts", "down\n");
    put(mac, "big.bin", "a great deal of hex\n");
    put(mac, "z-last.ts", "up\n");
    const real = serverFolder(runBash, server);
    const refusing: RemoteFolder = {
      ...real,
      write: async (path, ...rest) => {
        if (path === "big.bin")
          throw new Error("The server's answer was cut off.");
        return real.write(path, ...rest);
      },
    };
    const { summary } = await syncLinkedFolder({
      macPath: mac,
      manifest: null,
      remote: refusing,
    });
    expect(summary.deferred).toEqual(["big.bin"]);
    expect(summary.downloaded).toEqual(["a-first.ts"]);
    expect(summary.uploaded).toEqual(["z-last.ts"]);
  });
});
