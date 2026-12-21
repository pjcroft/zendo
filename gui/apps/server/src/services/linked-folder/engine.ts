// The linked-folder sync engine (build 64).
//
// Paul, 2026-12-18: "if I select a folder on my computer and I have
// cloud set up, it should know that it's running on the server but
// should write to the folder that I selected on my Mac. Shouldn't it?"
// Yes. This is the part that carries files between the two folders —
// the project's folder on the Zendo server, where the work happens, and
// the folder Paul picked on this Mac, where the result belongs.
//
// The engine knows nothing about threads, gates or the Core. It gets a
// folder on this Mac, a way to read and write the server folder, and
// the manifest from the last sync that both sides agreed on. The
// manifest is what makes the sync safe: without it, "this file isn't on
// the server" could mean the agent deleted it, or it was never copied
// in the first place, and those two need opposite answers. With it,
// every file is one of a small number of honest cases:
//
//   - Only the server moved: the server's version comes down.
//   - Only the Mac moved: Paul's edit goes up, unless he deleted the
//     file — a deletion here asks first, because "I tidied my folder"
//     and "delete the server's copy too" aren't the same sentence.
//   - Both moved: sync stops on that file and asks. Nothing Paul edits
//     on his Mac during a run is ever silently overwritten.
//   - The agent deleted a file the Mac hasn't touched: the Mac copy
//     moves aside into "Zendo removed files" inside the project.
//     Zendo never deletes a file from Paul's Mac. Not to the Trash,
//     not anywhere — a file an agent removed is a file Paul can still
//     open, in a folder whose name says what happened.
//
// A first sync has no manifest, so it can't tell a deletion from a file
// that was never copied. It doesn't guess: files only one side has are
// carried across, files both sides have in different versions are
// asked about, and nothing is removed. That's also what adopts a
// project like APP Test, whose folder the old one-time copy sent up and
// then forgot about.
//
// What v1 deliberately doesn't do: no watchers, no continuous sync, no
// merging. Callers sync after gates, when a run finishes, when a thread
// opens, and when Paul presses the button. A file that's still changing
// while a sync runs — an agent mid-write, Paul mid-save — is left for
// the next sync rather than copied half-formed, because every transfer
// is checked against the hash the plan was made from, and every write
// on the server is conditional on the file still being the one the plan
// saw.
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, sep } from "node:path";

/** One file as the manifest remembers it. Only the executable bit of the mode travels. */
export interface FileEntry {
  hash: string;
  size: number;
  exec: boolean;
}

export type Manifest = Record<string, FileEntry>;

export interface SkippedFile {
  path: string;
  reason: "too-large" | "link" | "unreadable" | "case-collision";
  side: "mac" | "server";
}

export interface Listing {
  files: Map<string, FileEntry>;
  skipped: SkippedFile[];
  /**
   * The branch this folder is on, when it's a git checkout on a real
   * branch. Null for no git, a detached HEAD, or a branch with no
   * commits yet — none of those should block an ordinary project, and
   * only two real, different branches are worth refusing over.
   */
  gitBranch?: string | null;
}

/**
 * The server folder, as the engine needs it. Writes and removals are
 * conditional: `expected` is the hash the plan saw, or "absent" when
 * the plan saw no file, and a server folder that has moved since the
 * listing refuses the write (false) instead of taking it. That's the
 * guard that keeps a sync running beside a working agent honest.
 */
export interface RemoteFolder {
  list(): Promise<Listing>;
  read(path: string, size: number): Promise<Buffer>;
  write(
    path: string,
    bytes: Buffer,
    exec: boolean,
    expected: string | "absent",
    /**
     * Keep the version being replaced, under `.zendo-removed/<stamp>/`
     * on the server. The engine asks for this when Paul picks his copy
     * over the agent's: his choice settles the file, but it shouldn't
     * be the moment the agent's work stops existing.
     */
    keepAsideStamp?: string,
  ): Promise<boolean>;
  remove(
    path: string,
    expected: string,
    keepAsideStamp?: string,
  ): Promise<boolean>;
}

export type ConflictKind =
  /** Both sides have the file, in different versions, and neither is the one the manifest remembers. */
  | "both-changed"
  /** The first sync found the file on both sides, different, with no manifest to say who moved. */
  | "first-sync-differs"
  /** Paul deleted it here. The server still has it, changed or not. */
  | "mac-deleted"
  /** The agent deleted it on the server, but Paul had edited it here. */
  | "server-deleted-mac-changed";

export interface SyncConflict {
  path: string;
  kind: ConflictKind;
  macHash: string | null;
  serverHash: string | null;
}

export interface ConflictResolution {
  choice: "mac" | "server";
  /** The hashes Paul was shown. If either side has moved since, the question gets asked again. */
  macHash: string | null;
  serverHash: string | null;
}

/**
 * A sync that would move aside a large share of the folder at once.
 * That shape is sometimes real — an agent told to start the app over —
 * and sometimes a folder that went missing for a reason nobody chose,
 * so the engine carries nothing away until Paul says which it is. The
 * token binds his answer to exactly these files at exactly these
 * hashes; a folder that moves in between gets asked about again.
 */
export interface MassRemoval {
  paths: string[];
  token: string;
}

export interface MassRemovalDecision {
  token: string;
  choice: "move-aside" | "restore";
}

export interface SyncSummary {
  downloaded: string[];
  uploaded: string[];
  /** Files the agent removed, moved aside here rather than deleted. */
  movedAside: string[];
  /** Server files removed because Paul said so, in so many words. */
  removedOnServer: string[];
  /**
   * Not carried this time: changed during the sync, held while a run
   * is going, or couldn't be written safely. The next sync tries again,
   * but some of these won't clear on their own, so nothing here gets
   * described to Paul as merely "still changing".
   */
  deferred: string[];
  /** Set when the circuit breaker held a mass move-aside for Paul's say-so. */
  massRemoval: MassRemoval | null;
  conflicts: SyncConflict[];
  skipped: SkippedFile[];
  /** Where moved-aside files went this time, relative to the Mac folder. Null when none did. */
  removedTo: string | null;
  firstSync: boolean;
}

export interface SyncResult {
  manifest: Manifest;
  summary: SyncSummary;
}

/**
 * Folders that never travel, either way. Dependencies and caches are
 * reproducible and huge; `.git` is the server checkout's own history,
 * and copying it over Paul's would be a much bigger promise than this
 * build makes; `.warroom` and `.cloudroom` are Zendo's records about
 * the project, not the project. Build output (`dist`, `build`) does
 * travel — it's often the thing Paul wants to open.
 */
export const REMOVED_DIR = "Zendo removed files";
export const EXCLUDED_DIRS = new Set([
  "node_modules",
  ".git",
  ".venv",
  "venv",
  ".next",
  ".turbo",
  ".cache",
  "__pycache__",
  "target",
  ".warroom",
  ".cloudroom",
  ".zendo-removed",
  REMOVED_DIR,
]);

export const MAX_SYNC_FILE = 50 * 1024 * 1024;
export const MAX_SYNC_FILES = 20_000;

/**
 * When a move-aside stops being housekeeping and becomes a question:
 * more than 20 files and more than a quarter of everything the
 * manifest knows, in one sync. Both halves matter. Twenty files out
 * of a thousand is a refactor, and a quarter of a twelve-file project
 * is three files — neither deserves a prompt. Losing a quarter of a
 * real folder in one step does, whatever deleted it.
 */
export const MASS_REMOVAL_FILES = 20;
export const MASS_REMOVAL_SHARE = 0.25;

/**
 * Whether a filename stays where it is. `.env` files are the sharp one:
 * the one-time project copy sends them up on purpose, but a sync that
 * carried them back down could put the server's secrets over Paul's,
 * or his over the server's, without anybody asking. Examples travel;
 * the real thing doesn't.
 */
export function excludedFile(name: string): boolean {
  if (name === ".DS_Store") return true;
  if (name.startsWith(".zendo-sync-")) return true;
  if (name === ".env") return true;
  if (name.startsWith(".env.") && !/\.(example|sample|template)$/.test(name))
    return true;
  return false;
}

/**
 * A relative path both sides can agree on. The server listing is input
 * from another machine — an agent writes those filenames — so nothing
 * from it reaches Paul's disk without passing here: no absolute paths,
 * no `..`, no empty or dot parts, no backslashes or control characters
 * that a Mac filesystem would read differently.
 */
export function validRelPath(path: string): boolean {
  if (!path || path.length > 1024) return false;
  if (path.startsWith("/") || path.includes("\\") || path.includes("\0"))
    return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(path)) return false;
  return path
    .split("/")
    .every((part) => part !== "" && part !== "." && part !== "..");
}

export const hashBytes = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

async function hashFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

const same = (a: FileEntry | undefined, b: FileEntry | undefined) =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    a.hash === b.hash &&
    a.exec === b.exec);

/** This Mac's folder, hashed. Links are never followed, on either side. */
export async function listLocalFolder(root: string): Promise<Listing> {
  const files = new Map<string, FileEntry>();
  const skipped: SkippedFile[] = [];
  const walk = async (folder: string): Promise<void> => {
    const entries = await readdir(folder ? join(root, folder) : root, {
      withFileTypes: true,
    }).catch((error: unknown) => {
      if (!folder) throw error;
      skipped.push({ path: folder, reason: "unreadable", side: "mac" });
      return [];
    });
    for (const entry of entries) {
      const rel = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) {
        skipped.push({ path: rel, reason: "link", side: "mac" });
        continue;
      }
      if (entry.isDirectory()) {
        if (!EXCLUDED_DIRS.has(entry.name)) await walk(rel);
        continue;
      }
      if (!entry.isFile() || excludedFile(entry.name)) continue;
      if (files.size >= MAX_SYNC_FILES)
        throw new Error(
          `This folder has more than ${MAX_SYNC_FILES.toLocaleString()} files to sync, which is more than a linked folder should carry. Nothing was changed — a folder that size usually has dependencies or data in it that belong somewhere else.`,
        );
      const full = join(root, rel);
      const info = await lstat(full).catch(() => null);
      // A file the walk saw and then couldn't examine isn't a file
      // that was deleted. It goes in `skipped`, where it holds its
      // manifest entry, instead of vanishing from the listing and
      // reading as a removal.
      if (!info?.isFile()) {
        skipped.push({ path: rel, reason: "unreadable", side: "mac" });
        continue;
      }
      if (info.size > MAX_SYNC_FILE) {
        skipped.push({ path: rel, reason: "too-large", side: "mac" });
        continue;
      }
      const hash = await hashFile(full).catch(() => null);
      if (hash === null) {
        skipped.push({ path: rel, reason: "unreadable", side: "mac" });
        continue;
      }
      files.set(rel, {
        hash,
        size: info.size,
        exec: (info.mode & 0o111) !== 0,
      });
    }
  };
  await walk("");
  return { files, skipped, gitBranch: await gitBranchOf(root) };
}

/**
 * The branch a folder is on, or null when that isn't a meaningful
 * question. Only a `ref:` HEAD pointing at a branch that actually has
 * commits counts: a detached HEAD, a fresh `git init` with nothing
 * committed, a worktree pointer file, or no git at all must never stop
 * an ordinary project from syncing. The server script answers the
 * same question the same way.
 */
export async function gitBranchOf(root: string): Promise<string | null> {
  const head = await readFile(join(root, ".git", "HEAD"), "utf8").catch(
    () => null,
  );
  const ref = head?.trim().match(/^ref: (refs\/heads\/.+)$/)?.[1];
  if (!ref || ref.split("/").some((p) => p === "" || p === "." || p === ".."))
    return null;
  if (await lstat(join(root, ".git", ref)).catch(() => null))
    return ref.slice("refs/heads/".length);
  const packed = await readFile(
    join(root, ".git", "packed-refs"),
    "utf8",
  ).catch(() => "");
  return packed.split("\n").some((line) => line.trim().endsWith(` ${ref}`))
    ? ref.slice("refs/heads/".length)
    : null;
}

/**
 * Makes sure the folders above a Mac file are real folders, creating the
 * missing ones. A link in the middle would let a server filename write
 * outside the folder Paul picked, so it's a refusal, not a detail.
 */
async function ensureParent(root: string, rel: string): Promise<boolean> {
  const parts = rel.split("/").slice(0, -1);
  let here = root;
  for (const part of parts) {
    here = join(here, part);
    const info = await lstat(here).catch(() => null);
    if (!info) {
      await mkdir(here).catch(() => {});
      const made = await lstat(here).catch(() => null);
      if (!made?.isDirectory() || made.isSymbolicLink()) return false;
    } else if (!info.isDirectory() || info.isSymbolicLink()) {
      return false;
    }
  }
  return true;
}

/** What this Mac has at a path right now, for the recheck just before a write lands. */
async function currentLocal(
  root: string,
  rel: string,
): Promise<FileEntry | undefined | "other"> {
  const full = join(root, rel);
  const info = await lstat(full).catch(() => null);
  if (!info) return undefined;
  if (!info.isFile() || info.isSymbolicLink()) return "other";
  return {
    hash: await hashFile(full),
    size: info.size,
    exec: (info.mode & 0o111) !== 0,
  };
}

export async function syncLinkedFolder(options: {
  macPath: string;
  manifest: Manifest | null;
  remote: RemoteFolder;
  resolutions?: Record<string, ConflictResolution>;
  /** Paul's answer to a mass removal the breaker held, bound to its token. */
  massRemoval?: MassRemovalDecision;
  now?: Date;
}): Promise<SyncResult> {
  const { macPath, remote } = options;
  const resolutions = options.resolutions ?? {};
  const firstSync = options.manifest === null;
  const before: Manifest = options.manifest ?? {};
  const [local, server] = await Promise.all([
    listLocalFolder(macPath),
    remote.list(),
  ]);

  // The server's names get the same suspicion as any other input from
  // another machine, and its exclusions are re-applied here rather than
  // trusted: an older or stranger listing script shouldn't be able to
  // put a `.env` or a `.git` file on Paul's Mac.
  for (const path of [...server.files.keys()]) {
    const parts = path.split("/");
    if (
      !validRelPath(path) ||
      excludedFile(basename(path)) ||
      parts.slice(0, -1).some((part) => EXCLUDED_DIRS.has(part))
    )
      server.files.delete(path);
  }
  // Two real, different branches aren't two copies of one folder.
  // Syncing them would carry each branch's files over the other and
  // move the rest aside in bulk, and `.git` itself never travels, so
  // nothing downstream could tell Paul why. Refuse before anything
  // writes, and name the ways forward. A detached HEAD, an unborn
  // branch or no git at all reads as no branch on both sides, so an
  // ordinary project never trips this.
  if (
    local.gitBranch &&
    server.gitBranch &&
    local.gitBranch !== server.gitBranch
  )
    throw new Error(
      `This Mac's folder is on the git branch "${local.gitBranch}", but the project's folder on the server is on "${server.gitBranch}", so Zendo didn't sync them — carrying files across would mix the two branches into both folders. Nothing was carried across. Switch one folder to the other's branch and sync again, or keep this project on the server only if the two branches are meant to stay apart.`,
    );

  const skipped: SkippedFile[] = [
    ...local.skipped,
    ...server.skipped.filter((s) => validRelPath(s.path)),
  ];
  // A skipped path holds everything beneath it, on both sides. This
  // is the fix for the worst thing the first version could do: a
  // server subfolder that turned unreadable (a `chmod 000`, a
  // root-owned directory an agent left behind) used to come back
  // missing from the listing, and every file under it read as "the
  // agent deleted it" and moved aside on Paul's Mac. The listings
  // now name what they couldn't read, and a name here holds its whole
  // subtree — manifest entries included — until a sync can see it.
  const skippedPaths = new Set(skipped.map((s) => s.path));
  const isHeld = (path: string) => {
    const parts = path.split("/");
    for (let n = parts.length; n > 0; n--)
      if (skippedPaths.has(parts.slice(0, n).join("/"))) return true;
    return false;
  };

  // A Mac filesystem won't hold `Readme.md` and `README.md` as two
  // files, whatever the server thinks — and it won't hold `Foo/x`
  // beside `foo/y` either, or two spellings of `café` that differ
  // only in how the accent is encoded. The comparison runs per path
  // component, case-folded and NFC-normalised, so a directory-level
  // clash holds everything under it instead of quietly merging the
  // two folders and duplicating files back up. Everything involved
  // waits, named, rather than one spelling quietly winning.
  //
  // Only live files take part. A manifest entry neither side has any
  // more is a file that's simply gone, and letting it collide with a
  // live file that differs only by case would hold the live one
  // forever; left out, the stale entry cleans itself up below.
  const livePaths = [
    ...new Set([...local.files.keys(), ...server.files.keys()]),
  ];
  const fold = (path: string) =>
    path
      .split("/")
      .map((part) => part.normalize("NFC").toLowerCase())
      .join("/");
  const prefixesByKey = new Map<string, Set<string>>();
  const fullKeys = new Map<string, string>();
  for (const path of livePaths) {
    const parts = path.split("/");
    for (let n = 1; n <= parts.length; n++) {
      const prefix = parts.slice(0, n).join("/");
      const key = fold(prefix);
      prefixesByKey.set(key, (prefixesByKey.get(key) ?? new Set()).add(prefix));
      if (n === parts.length) fullKeys.set(key, path);
    }
  }
  const clashingKeys = new Set(
    [...prefixesByKey].filter(([, v]) => v.size > 1).map(([k]) => k),
  );
  // A file where the other side has a folder (`a` beside `a/b`) is the
  // same kind of impossibility on either disk, so it waits too.
  for (const path of livePaths) {
    const parts = path.split("/");
    for (let n = 1; n < parts.length; n++) {
      const key = fold(parts.slice(0, n).join("/"));
      if (fullKeys.has(key)) clashingKeys.add(key);
    }
  }
  const clashing = livePaths.filter((path) => {
    const parts = path.split("/");
    return (
      !isHeld(path) &&
      parts.some((_, i) =>
        clashingKeys.has(fold(parts.slice(0, i + 1).join("/"))),
      )
    );
  });
  for (const path of clashing) {
    skipped.push({ path, reason: "case-collision", side: "server" });
    skippedPaths.add(path);
  }

  const manifest: Manifest = { ...before };
  const summary: SyncSummary = {
    downloaded: [],
    uploaded: [],
    movedAside: [],
    removedOnServer: [],
    deferred: [],
    conflicts: [],
    massRemoval: null,
    skipped,
    removedTo: null,
    firstSync,
  };
  const stamp = (options.now ?? new Date())
    .toISOString()
    .slice(0, 16)
    .replace("T", " ")
    .replace(":", "");
  let removedRoot: string | null = null;

  /**
   * The only way a file leaves its place on this Mac: sideways, into
   * "Zendo removed files", keeping its path inside the project so Paul
   * can tell where it came from. `keepOriginal` copies instead of
   * moving, for the case where Paul chose the server's version of a
   * file he had also edited — his version is kept before it's replaced.
   */
  const moveAside = async (
    rel: string,
    expected: FileEntry,
    keepOriginal = false,
  ): Promise<boolean> => {
    // The scan isn't the present. Paul saving in his editor between
    // the listing and here would otherwise watch his new version
    // vanish into "Zendo removed files" under a line saying the
    // agent removed it. A file that moved since the plan waits for
    // the next sync, where it's the conflict it really is.
    const nowLocal = await currentLocal(macPath, rel);
    if (nowLocal === "other" || !same(nowLocal, expected)) return false;
    removedRoot ??= `${REMOVED_DIR}/${stamp}`;
    let targetRel = `${removedRoot}/${rel}`;
    for (
      let n = 2;
      await lstat(join(macPath, targetRel)).catch(() => null);
      n++
    ) {
      const dot = rel.lastIndexOf(".");
      targetRel = `${removedRoot}/${dot > rel.lastIndexOf("/") ? `${rel.slice(0, dot)} (${n})${rel.slice(dot)}` : `${rel} (${n})`}`;
    }
    if (!(await ensureParent(macPath, targetRel))) return false;
    const from = join(macPath, rel);
    const to = join(macPath, targetRel);
    if (keepOriginal) await copyFile(from, to);
    else await rename(from, to);
    summary.removedTo = removedRoot;
    return true;
  };

  const download = async (
    rel: string,
    entry: FileEntry,
    expectedLocal: FileEntry | undefined,
    keepMacCopy = false,
  ): Promise<boolean> => {
    const bytes = await remote.read(rel, entry.size);
    // The file moved while it was being read — an agent still writing.
    // Half a file on Paul's Mac is worse than waiting for the next sync.
    if (bytes.length !== entry.size || hashBytes(bytes) !== entry.hash)
      return false;
    const nowLocal = await currentLocal(macPath, rel);
    if (nowLocal === "other" || !same(nowLocal, expectedLocal)) return false;
    if (!(await ensureParent(macPath, rel))) return false;
    if (
      keepMacCopy &&
      expectedLocal &&
      !(await moveAside(rel, expectedLocal, true))
    )
      return false;
    const full = join(macPath, rel);
    const temp = join(dirname(full), `.zendo-sync-${randomUUID()}`);
    try {
      await writeFile(temp, bytes, { flag: "wx" });
      await chmod(temp, entry.exec ? 0o755 : 0o644);
      // One last look. Paul saving in his editor between the recheck and
      // here is a small window, but it's exactly the window that loses
      // work, so it gets checked rather than assumed away.
      const again = await currentLocal(macPath, rel);
      if (again === "other" || !same(again, expectedLocal)) return false;
      await rename(temp, full);
    } finally {
      await rm(temp, { force: true }).catch(() => {});
    }
    return true;
  };

  const upload = async (
    rel: string,
    entry: FileEntry,
    expectedServer: FileEntry | undefined,
    keepServerCopy = false,
  ): Promise<boolean> => {
    const bytes = await readFile(join(macPath, rel)).catch(() => null);
    if (!bytes || hashBytes(bytes) !== entry.hash) return false;
    // A failed upload defers this file; it doesn't abort the sync. A
    // large file travels as a great deal of hex over the command
    // channel, and if the server refuses or cuts off that one answer,
    // every other file in the folder still deserves its sync — and
    // the same file shouldn't be able to block the folder forever by
    // throwing first every time. If the write actually landed before
    // the answer was lost, the next sync sees both sides agreeing and
    // heals the manifest.
    return remote
      .write(
        rel,
        bytes,
        entry.exec,
        expectedServer ? expectedServer.hash : "absent",
        keepServerCopy && expectedServer ? stamp : undefined,
      )
      .catch(() => false);
  };

  // The circuit breaker, planned before anything moves. These are the
  // files this sync would move aside on its own authority — the
  // server no longer has them and Paul hasn't touched his copies.
  // A handful is housekeeping. A large share of the folder at once
  // is a question, because "the agent started over" and "a folder
  // went missing for a reason nobody chose" have exactly the same
  // shape from here, and only Paul knows which one he's looking at.
  // Files he answers for by name in a conflict aren't counted: he
  // already said so. The rest of the sync goes ahead either way, so
  // a held removal never holds his other work hostage.
  const plannedRemovals = Object.keys(before)
    .filter((rel) => {
      if (isHeld(rel)) return false;
      const mac = local.files.get(rel);
      return (
        mac !== undefined && !server.files.has(rel) && same(mac, before[rel])
      );
    })
    .sort();
  const manifestSize = Object.keys(before).length;
  const removalToken = createHash("sha256")
    .update(
      JSON.stringify(
        plannedRemovals.map((rel) => [
          rel,
          local.files.get(rel)?.hash,
          before[rel]?.hash,
        ]),
      ),
    )
    .digest("hex");
  const breakerTripped =
    plannedRemovals.length > MASS_REMOVAL_FILES &&
    plannedRemovals.length > manifestSize * MASS_REMOVAL_SHARE;
  const removalAnswer =
    breakerTripped && options.massRemoval?.token === removalToken
      ? options.massRemoval.choice
      : null;
  if (breakerTripped && !removalAnswer)
    summary.massRemoval = { paths: plannedRemovals, token: removalToken };
  const heldRemovals = new Set(breakerTripped ? plannedRemovals : []);

  const paths = [
    ...new Set([
      ...local.files.keys(),
      ...server.files.keys(),
      ...Object.keys(before),
    ]),
  ].sort();

  for (const rel of paths) {
    // A skipped file keeps whatever the manifest said about it. Treating
    // "too large to look at" as "gone" is how a sync deletes things.
    if (isHeld(rel)) continue;
    const mac = local.files.get(rel);
    const srv = server.files.get(rel);
    const base = before[rel];

    if (same(mac, srv)) {
      if (mac) manifest[rel] = mac;
      else delete manifest[rel];
      continue;
    }

    const conflict = (kind: ConflictKind): SyncConflict => ({
      path: rel,
      kind,
      macHash: mac?.hash ?? null,
      serverHash: srv?.hash ?? null,
    });
    const resolution = resolutions[rel];
    const answered =
      resolution &&
      resolution.macHash === (mac?.hash ?? null) &&
      resolution.serverHash === (srv?.hash ?? null)
        ? resolution.choice
        : null;

    const askOrApply = async (kind: ConflictKind) => {
      if (!answered) {
        summary.conflicts.push(conflict(kind));
        return;
      }
      if (answered === "server") {
        if (!srv) {
          // Paul chose the server's answer, and the server's answer is
          // that the file is gone. His copy still only moves aside.
          if (mac && (await moveAside(rel, mac))) {
            summary.movedAside.push(rel);
            delete manifest[rel];
          } else summary.deferred.push(rel);
        } else if (await download(rel, srv, mac, Boolean(mac))) {
          summary.downloaded.push(rel);
          manifest[rel] = srv;
        } else summary.deferred.push(rel);
      } else if (!mac) {
        // The one removal Zendo performs anywhere, and only because
        // Paul picked it for this file by name. Even then the server
        // keeps the file aside under `.zendo-removed/` rather than
        // unlinking it: the agent's work isn't in git, so a click
        // here would otherwise be the end of it.
        if (
          srv &&
          (await remote.remove(rel, srv.hash, stamp).catch(() => false))
        ) {
          summary.removedOnServer.push(rel);
          delete manifest[rel];
        } else summary.deferred.push(rel);
      } else if (await upload(rel, mac, srv, true)) {
        // "Keep mine" over the agent's version. The stamp tells the
        // server to keep its copy aside, conditionally on the hash
        // still matching, before Paul's lands — the same courtesy
        // the Mac side always got.
        summary.uploaded.push(rel);
        manifest[rel] = mac;
      } else summary.deferred.push(rel);
    };

    if (!base) {
      // No manifest entry: a first sync, or a file that's new since the
      // last one. Either way nothing here is a deletion, because
      // nothing here was ever agreed on.
      if (mac && srv)
        await askOrApply(firstSync ? "first-sync-differs" : "both-changed");
      else if (srv) {
        if (await download(rel, srv, undefined)) {
          summary.downloaded.push(rel);
          manifest[rel] = srv;
        } else summary.deferred.push(rel);
      } else if (mac) {
        if (await upload(rel, mac, undefined)) {
          summary.uploaded.push(rel);
          manifest[rel] = mac;
        } else summary.deferred.push(rel);
      }
      continue;
    }

    const macMoved = !same(mac, base);
    const serverMoved = !same(srv, base);
    if (serverMoved && !macMoved) {
      if (!srv) {
        if (heldRemovals.has(rel) && !removalAnswer) {
          // The breaker is holding this one with the rest of them.
          // The manifest keeps its entry and the file stays exactly
          // where Paul left it until he answers.
        } else if (heldRemovals.has(rel) && removalAnswer === "restore") {
          // Paul said these weren't meant to go. His copies go back
          // up, each write still conditional on the server not
          // having a file there by now.
          if (mac && (await upload(rel, mac, undefined))) {
            summary.uploaded.push(rel);
            manifest[rel] = mac;
          } else summary.deferred.push(rel);
        } else if (mac && (await moveAside(rel, mac))) {
          summary.movedAside.push(rel);
          delete manifest[rel];
        } else summary.deferred.push(rel);
      } else if (await download(rel, srv, mac)) {
        summary.downloaded.push(rel);
        manifest[rel] = srv;
      } else summary.deferred.push(rel);
    } else if (macMoved && !serverMoved) {
      if (!mac) await askOrApply("mac-deleted");
      else if (await upload(rel, mac, srv)) {
        summary.uploaded.push(rel);
        manifest[rel] = mac;
      } else summary.deferred.push(rel);
    } else {
      // Both moved, and not to the same place — `same(mac, srv)` above
      // already took the case where they did.
      await askOrApply(
        !mac
          ? "mac-deleted"
          : !srv
            ? "server-deleted-mac-changed"
            : "both-changed",
      );
    }
  }

  return { manifest, summary };
}

/** Paths use `/` in the manifest on every machine; the Mac joins them natively. */
export const toRel = (path: string) => path.split(sep).join("/");
