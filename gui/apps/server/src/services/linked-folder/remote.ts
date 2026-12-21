// The server folder, reached over the road the Mac already has.
//
// The Core doesn't need a new endpoint for linked folders, and this
// build doesn't ask it for one — Paul was mid-run while it was written,
// and a core restart to ship a Mac feature would have been the wrong
// trade anyway. `runOnVm` is the same authenticated command channel
// the one-time project copy has always used, so the sync runs one small
// Python program in the project's server folder and the server side of
// Zendo doesn't change at all.
//
// The program is deliberately suspicious, because filenames come from
// two machines and an agent writes half of them. It refuses links at
// every level (a link in the middle of a path would let a sync write
// outside the project), it re-checks the file it's about to replace
// against the hash the plan was made from, and it writes through a
// temporary file in the same folder so a dropped connection leaves the
// old file or the new one, never half of either.
import {
  EXCLUDED_DIRS,
  hashBytes,
  MAX_SYNC_FILE,
  MAX_SYNC_FILES,
  type FileEntry,
  type Listing,
  type RemoteFolder,
  type SkippedFile,
} from "./engine.js";

/** One command on the server, with bytes in and bytes out. */
export type RunOnServer = (
  command: string,
  stdin?: Buffer,
) => Promise<{ code: number | null; stdout: Buffer; stderr: Buffer }>;

const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

// Arguments: <root> <excluded-dirs-json> <max-file> <max-files> <action> [path] [args...]
// Exit 0 did it, 3 means the folder moved since the plan (the engine
// leaves that file for the next sync), 4 means there's no folder there.
export const REMOTE_SCRIPT = String.raw`
import hashlib, json, os, shutil, stat, sys, tempfile

root, excluded, max_file, max_files, action = sys.argv[2], set(json.loads(sys.argv[3])), int(sys.argv[4]), int(sys.argv[5]), sys.argv[6]
args = sys.argv[7:]

def excluded_file(name):
    if name == ".DS_Store" or name.startswith(".zendo-sync-") or name == ".env":
        return True
    return name.startswith(".env.") and not name.endswith((".example", ".sample", ".template"))

def digest(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()

def inside(rel, make=False):
    # The engine already validated rel; this is the second lock, on the
    # machine where the write would actually land.
    if not rel or rel.startswith("/") or "\\" in rel:
        sys.exit(3)
    parts = rel.split("/")
    if any(p in ("", ".", "..") for p in parts):
        sys.exit(3)
    here = root
    for part in parts[:-1]:
        here = os.path.join(here, part)
        try:
            info = os.lstat(here)
        except FileNotFoundError:
            if not make:
                return None
            os.mkdir(here)
            info = os.lstat(here)
        if stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode):
            sys.exit(3)
    return os.path.join(here, parts[-1])

def current(full):
    if full is None:
        return None
    try:
        info = os.lstat(full)
    except FileNotFoundError:
        return None
    if stat.S_ISLNK(info.st_mode) or not stat.S_ISREG(info.st_mode):
        sys.exit(3)
    return digest(full)

def git_branch():
    # Only a ref HEAD pointing at a branch with commits counts. A
    # detached HEAD, an unborn branch, a worktree pointer or no git
    # at all answers None, so none of them can block a sync.
    try:
        with open(os.path.join(root, ".git", "HEAD"), encoding="utf-8", errors="replace") as f:
            head = f.read().strip()
    except OSError:
        return None
    if not head.startswith("ref: refs/heads/"):
        return None
    ref = head[5:]
    if any(p in ("", ".", "..") for p in ref.split("/")):
        return None
    if os.path.exists(os.path.join(root, ".git", *ref.split("/"))):
        return ref[len("refs/heads/"):]
    try:
        with open(os.path.join(root, ".git", "packed-refs"), encoding="utf-8", errors="replace") as f:
            packed = f.read()
    except OSError:
        return None
    if any(line.strip().endswith(" " + ref) for line in packed.splitlines()):
        return ref[len("refs/heads/"):]
    return None

def keep_aside(full, rel, stamp, move=False):
    # The server's version of a file Paul is replacing or removing,
    # kept under .zendo-removed/<stamp>/ with its project path intact.
    # The stamp comes from the engine, but it still gets checked here,
    # and inside() re-checks every folder on the way down for links.
    # An existing copy is never overwritten; the new one gets a number.
    if not stamp or not all(c.isalnum() or c in " _-" for c in stamp):
        sys.exit(3)
    wanted = rel
    target = inside(".zendo-removed/" + stamp + "/" + wanted, make=True)
    n = 2
    while os.path.lexists(target):
        dot = rel.rfind(".")
        wanted = (rel[:dot] + " (%d)" % n + rel[dot:]) if dot > rel.rfind("/") else rel + " (%d)" % n
        target = inside(".zendo-removed/" + stamp + "/" + wanted, make=True)
        n += 1
    if move:
        os.rename(full, target)
    else:
        with open(full, "rb") as src, open(target, "xb") as dst:
            shutil.copyfileobj(src, dst)
        shutil.copymode(full, target)

if not os.path.isdir(root) or os.path.islink(root):
    sys.stderr.write("The project's folder isn't on the server any more.")
    sys.exit(4)

if action == "list":
    files, skipped = {}, []
    def walk_error(error):
        # os.walk without onerror silently skips a folder it can't
        # list, and a folder missing from the listing reads to the
        # engine as a folder the agent deleted. Name it instead, so
        # the engine holds everything under it. The root itself being
        # unreadable isn't a subtree to hold; it's a sync to stop.
        rel = os.path.relpath(error.filename or root, root)
        if rel == ".":
            sys.stderr.write("The project's folder on the Zendo server couldn't be read.")
            sys.exit(1)
        skipped.append({"path": rel, "reason": "unreadable"})
    for here, dirs, names in os.walk(root, onerror=walk_error):
        rel_here = os.path.relpath(here, root)
        keep = []
        for d in dirs:
            rel = d if rel_here == "." else rel_here + "/" + d
            if d in excluded:
                continue
            if os.path.islink(os.path.join(here, d)):
                skipped.append({"path": rel, "reason": "link"})
                continue
            keep.append(d)
        dirs[:] = keep
        for name in names:
            rel = name if rel_here == "." else rel_here + "/" + name
            if excluded_file(name):
                continue
            full = os.path.join(here, name)
            try:
                info = os.lstat(full)
            except OSError:
                # Seen in the folder, then not examinable. That's not
                # a deletion, so it doesn't get to look like one.
                skipped.append({"path": rel, "reason": "unreadable"})
                continue
            if stat.S_ISLNK(info.st_mode):
                skipped.append({"path": rel, "reason": "link"})
                continue
            if not stat.S_ISREG(info.st_mode):
                skipped.append({"path": rel, "reason": "unreadable"})
                continue
            if info.st_size > max_file:
                skipped.append({"path": rel, "reason": "too-large"})
                continue
            if len(files) >= max_files:
                sys.stderr.write("too-many")
                sys.exit(5)
            try:
                files[rel] = {"hash": digest(full), "size": info.st_size, "exec": bool(info.st_mode & 0o111)}
            except OSError:
                skipped.append({"path": rel, "reason": "unreadable"})
    json.dump({"files": files, "skipped": skipped, "gitBranch": git_branch()}, sys.stdout)
elif action == "read":
    full = inside(args[0])
    if current(full) is None:
        sys.exit(3)
    with open(full, "rb") as f:
        f.seek(int(args[1]))
        sys.stdout.buffer.write(f.read(int(args[2])))
elif action == "write":
    rel, executable, expected = args[0], args[1] == "1", args[2]
    size, wanted = int(args[3]), args[4]
    stamp = args[5] if len(args) > 5 else None
    full = inside(rel, make=True)
    data = sys.stdin.buffer.read()
    # A large file arrives as a great deal of hex over a command
    # channel. If any of it was cut off on the way, the short version
    # doesn't get to replace a whole file on the server.
    if len(data) != size or hashlib.sha256(data).hexdigest() != wanted:
        sys.exit(3)
    here = current(full)
    if (expected == "absent" and here is not None) or (expected != "absent" and here != expected):
        sys.exit(3)
    fd, temp = tempfile.mkstemp(prefix=".zendo-sync-", dir=os.path.dirname(full))
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.chmod(temp, 0o755 if executable else 0o644)
        # An agent writing the same file between the check and here wins:
        # Paul's edit goes up on the next sync, or becomes the plain
        # choice it should have been all along.
        again = current(full)
        if (expected == "absent" and again is not None) or (expected != "absent" and again != expected):
            sys.exit(3)
        # Paul picked his version over this one. The hash above says
        # it's still the version he was shown, so a copy goes aside
        # before his lands; if that copy can't be made, the write
        # doesn't happen either.
        if stamp and expected != "absent":
            keep_aside(full, rel, stamp)
        os.replace(temp, full)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)
elif action == "remove":
    full = inside(args[0])
    if current(full) != args[1]:
        sys.exit(3)
    # Removed at Paul's say-so, and kept aside on the server all the
    # same. The agent's work isn't in git, so this folder is the only
    # place it still exists.
    if len(args) > 2:
        keep_aside(full, args[0], args[2], move=True)
    else:
        os.unlink(full)
else:
    sys.exit(2)
`;

const ENCODED = Buffer.from(REMOTE_SCRIPT).toString("base64");

/** Well under the Core's 16 MiB answer limit, hex encoding included. */
const READ_CHUNK = 6 * 1024 * 1024;

export function serverFolder(run: RunOnServer, root: string): RemoteFolder {
  const call = async (action: string, args: string[] = [], stdin?: Buffer) => {
    const command = [
      "python3",
      "-c",
      quote("import base64,sys;exec(base64.b64decode(sys.argv[1]))"),
      quote(ENCODED),
      quote(root),
      quote(JSON.stringify([...EXCLUDED_DIRS])),
      String(MAX_SYNC_FILE),
      String(MAX_SYNC_FILES),
      action,
      ...args.map(quote),
    ].join(" ");
    const result = await run(command, stdin);
    if (result.code === 4)
      throw new Error(
        "The project's folder isn't on the Zendo server any more, so the sync stopped there. Anything carried earlier in this sync is in place, and nothing else will move until that folder is back.",
      );
    if (result.code === 5)
      throw new Error(
        `The project's server folder has more than ${MAX_SYNC_FILES.toLocaleString()} files to sync, which is more than a linked folder should carry. The sync didn't start, so nothing was carried across.`,
      );
    if (result.code !== 0 && result.code !== 3) {
      // This can land partway through a sync, after earlier files
      // already arrived, so it doesn't get to claim nothing changed.
      // The last line of the server's answer is the useful one; a
      // Python traceback's first lines aren't Paul's problem.
      const detail =
        result.stderr.toString().trim().split("\n").at(-1)?.trim() ||
        `The server couldn't read the project folder (exit ${result.code}).`;
      throw new Error(
        `${detail} The sync stopped there rather than guess; anything carried earlier in this sync is in place, and the next sync will check the whole folder again and finish the job.`,
      );
    }
    return result;
  };

  return {
    async list(): Promise<Listing> {
      const { stdout } = await call("list");
      const parsed = JSON.parse(stdout.toString()) as {
        files: Record<string, FileEntry>;
        skipped: Array<{ path: string; reason: SkippedFile["reason"] }>;
        gitBranch?: unknown;
      };
      const files = new Map<string, FileEntry>();
      for (const [path, entry] of Object.entries(parsed.files)) {
        // Shapes, not trust: a listing that isn't hashes and sizes
        // doesn't get to plan writes on Paul's Mac.
        if (
          typeof entry?.hash === "string" &&
          /^[0-9a-f]{64}$/.test(entry.hash) &&
          Number.isSafeInteger(entry.size) &&
          entry.size >= 0 &&
          entry.size <= MAX_SYNC_FILE
        )
          files.set(path, {
            hash: entry.hash,
            size: entry.size,
            exec: entry.exec === true,
          });
      }
      return {
        files,
        // Shown to Paul by name if the branches differ, so it's
        // checked like everything else from the other machine.
        gitBranch:
          typeof parsed.gitBranch === "string" &&
          parsed.gitBranch.length > 0 &&
          parsed.gitBranch.length <= 200 &&
          // eslint-disable-next-line no-control-regex
          !/[\u0000-\u001f\u007f]/.test(parsed.gitBranch)
            ? parsed.gitBranch
            : null,
        skipped: (parsed.skipped ?? [])
          .filter((s) => typeof s?.path === "string")
          .map((s) => ({
            path: s.path,
            reason: s.reason,
            side: "server" as const,
          })),
      };
    },
    async read(path, size) {
      const parts: Buffer[] = [];
      for (let offset = 0; offset < size; offset += READ_CHUNK) {
        const wanted = Math.min(READ_CHUNK, size - offset);
        const { code, stdout } = await call("read", [
          path,
          String(offset),
          String(wanted),
        ]);
        // Gone or changed mid-read: hand back something the hash check
        // will refuse, so the engine defers the file rather than
        // inventing an error Paul has to read.
        if (code === 3 || stdout.length !== wanted) return Buffer.alloc(0);
        parts.push(stdout);
      }
      return Buffer.concat(parts);
    },
    async write(path, bytes, exec, expected, keepAsideStamp) {
      const { code } = await call(
        "write",
        [
          path,
          exec ? "1" : "0",
          expected,
          String(bytes.length),
          hashBytes(bytes),
          ...(keepAsideStamp ? [keepAsideStamp] : []),
        ],
        bytes,
      );
      return code === 0;
    },
    async remove(path, expected, keepAsideStamp) {
      const { code } = await call("remove", [
        path,
        expected,
        ...(keepAsideStamp ? [keepAsideStamp] : []),
      ]);
      return code === 0;
    },
  };
}
