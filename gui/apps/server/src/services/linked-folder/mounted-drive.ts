// The /Volumes guard (2026-12-20).
//
// Paul wanted a thread working in fileserver's /mnt/files, so he picked it
// the way his MacBook sees it: /Volumes/Storage. Zendo treated a network
// mount as a Mac folder, made an empty /code/Storage on the server, and the
// linked sync then refused the share — some 45,000 files against a 20,000
// cap — while retrying every time he opened the thread. The bot worked
// around it by running commands on his MacBook, which is the opposite of
// what he wanted. The same files already had a name inside Zendo,
// /code/grants/fileserver/storage, read-write and waiting.
//
// This runs on the Mac, so it can ask macOS what a /Volumes path really
// is. `/sbin/mount` says the type and the source — `//alex@host/Storage
// … (smbfs)` for a share, `/dev/disk5s1 … (apfs, local, …)` for a USB
// drive — and the Core says what its grants are in the same terms (see
// /v1/grants/mounts). Matching then has two honest proofs, and nothing
// weaker gets offered as a match:
//
//   same-share  the same host and the same share or filesystem path on
//               both sides. Hosts compare by resolved address as well as
//               name, because the Mac mounts fileserver.local while the
//               server mounts 192.168.50.20.
//   same-files  different protocols for the same folder — the Mac has
//               fileserver's storage over SMB as a share named Storage, the
//               server has it over SSHFS as /mnt/files, and no protocol
//               data proves those are one folder. The folder names at the
//               top of both do. A similar name only picks which grants
//               are worth checking; it never decides.
//
// A USB drive under /Volumes is a legitimate Mac folder, so everything
// here feeds a warning Paul can proceed past, never a refusal.
//
// Build 75 adds the share Paul actually wanted to pick from: warroom's
// own Zendo share, which is /code itself. Build 74 treated a pick from
// it as an unknown network share and offered only "Link it anyway" —
// a sync of the server to itself, through his Mac — and the grants
// weren't even in the share for him to pick. Now a share named Zendo
// or data is only a candidate, the folder listing is the proof (the
// same sameFolders rule, with Samba's vetoed names left out of both
// sides), and a proven pick translates to the server folder it already
// is: a grant folder, a project Zendo knows by its Core workspace
// identity, or a plain refusal for /code itself, Zendo's own folders
// and folders somebody made by hand. Nothing here guesses from a name.
import { execFile } from "node:child_process";
import { lookup } from "node:dns/promises";
import { readdir, realpathSync } from "node:fs";
import { basename } from "node:path";
import { promisify } from "node:util";
import { createServerOnlyProject, grantFolderOk, listPublicProjects, setProjectGrantFolder } from "@cloudroom/db";
import { ApiError } from "../../errors.js";
import type { AppDeps } from "../../types.js";
import { cloudroom } from "../cloudroom/commands.js";
import { workspaceId } from "../cloudroom/project-copy.js";
import { syncProjectToCloud } from "../cloudroom/project-sync.js";

export interface MacMount {
  source: string;
  mountPoint: string;
  fstype: string;
  flags: string[];
}

export interface GrantMatch {
  /** The grant itself, e.g. /code/grants/fileserver/storage. */
  target: string;
  /** The folder inside it that corresponds to what Paul picked. */
  folder: string;
  /** How the boundary pill names it: fileserver/storage. */
  name: string;
  mode: "ro" | "rw" | null;
  proof: "same-share" | "same-files" | "server-share";
  /** Paul picked more than the grant covers, so the grant is only part of it. */
  partial: boolean;
}

/**
 * A pick from the server's own share, translated to the server folder it
 * already is. A grant carries its GrantMatch beside it, so every caller
 * that already knows what taking a grant means keeps working; the
 * difference is only that nobody has to be warned about a folder Zendo
 * just proved is its own.
 */
export type ServerPick =
  | { kind: "grant"; folder: string; existingProject: { id: string; name: string } | null }
  | { kind: "project"; project: { id: string; name: string }; folder: string; pickedFolder: string }
  | { kind: "refuse"; title: string; message: string; folder: string | null };

export interface MountedDrive {
  path: string;
  kind: "network" | "external" | "unknown";
  volume: string;
  mountPoint: string;
  /** The host a network mount comes from, as macOS named it. */
  host: string | null;
  /** The share or folder name on that host. */
  share: string | null;
  match: GrantMatch | null;
  /** Set only when the share proved to be this server's own /code. */
  server: ServerPick | null;
  /** The Core couldn't be asked, so "no match" only means "not checked". */
  coreUnreachable: boolean;
}

export interface CoreGrants {
  grants: { device: string; slug: string; folder: string; mode: string; target: string }[];
  shares: { device: string; slug: string; unc: string; mount: string }[];
  mounts: { target: string; source: string; fstype: string; root: string; read_only: boolean }[];
  /** Folder names at the top of one server folder, hidden ones left out. */
  folders(path: string): Promise<string[]>;
  /** Where one Core workspace really lives, or null when it isn't registered. */
  workspacePath?(id: string): Promise<string | null>;
}

export interface MountedDriveIo {
  mountTable(): Promise<string>;
  resolve(host: string): Promise<string[]>;
  localFolders(path: string): Promise<string[]>;
  core(): Promise<CoreGrants | null>;
  /** The real path, or null when it isn't there. */
  realpath(path: string): string | null;
  /** This Mac's projects, for identity and grant deduplication. */
  projects(): { id: string; name: string; grantFolder: string | null }[];
}

/** `/sbin/mount`, one mount per line: source, "on", mountpoint, then the type and flags. */
export function parseMacMounts(text: string): MacMount[] {
  const mounts: MacMount[] = [];
  for (const line of text.split("\n")) {
    // Non-greedy source, so a volume with spaces ("MacBook TM") stays in
    // the mountpoint where it belongs.
    const match = /^(.*?) on (\/.*) \(([^()]*)\)$/.exec(line.trim());
    if (!match) continue;
    const flags = match[3]!.split(",").map((flag) => flag.trim()).filter(Boolean);
    mounts.push({
      source: match[1]!,
      mountPoint: match[2]!,
      fstype: (flags[0] ?? "").toLowerCase(),
      flags,
    });
  }
  return mounts;
}

const NETWORK_TYPES = new Set([
  "smbfs", "cifs", "nfs", "afpfs", "webdav", "ftp", "sshfs", "macfuse",
  "osxfuse", "fusefs", "fuse.sshfs", "davfs",
]);

/**
 * Network, a drive plugged into this Mac, or macOS didn't say enough.
 * macOS marks physical volumes `local`; network filesystems name their
 * protocol. Anything else stays unknown rather than being guessed into
 * either camp, because the words Paul reads differ.
 */
export function classifyMount(mount: MacMount): "network" | "external" | "unknown" {
  if (NETWORK_TYPES.has(mount.fstype)) return "network";
  if (mount.flags.includes("local")) return "external";
  if (mount.source.startsWith("/dev/")) return "external";
  return "unknown";
}

interface RemoteSource {
  /** smb names a share; nfs and ssh both name a real path on the host, so they compare together. */
  family: "smb" | "path" | "other";
  host: string;
  /** The share name for smb, empty otherwise. */
  share: string;
  /** The path inside the share, or the absolute path on the host. "/" at the top. */
  path: string;
}

const decode = (text: string) => {
  try { return decodeURIComponent(text); } catch { return text; }
};

const cleanPath = (path: string) => {
  const parts = path.split("/").filter((part) => part && part !== ".");
  return parts.length ? `/${parts.join("/")}` : "/";
};

/** A mount source from either side, in one shape. Null when it isn't a remote folder. */
export function parseRemoteSource(source: string, fstype = ""): RemoteSource | null {
  const text = source.trim();
  if (text.startsWith("//")) {
    // //alex@fileserver._smb._tcp.local/Storage, //192.168.50.40/MacBook TM
    const match = /^\/\/(?:[^/@]+@)?(\[[^\]]+\]|[^/]+)\/(.+)$/.exec(text);
    if (!match) return null;
    const [share, ...rest] = match[2]!.split("/").filter(Boolean).map(decode);
    if (!share) return null;
    return { family: "smb", host: match[1]!, share, path: cleanPath(rest.join("/")) };
  }
  if (/^https?:\/\//i.test(text)) {
    try {
      const url = new URL(text);
      return { family: "other", host: url.hostname, share: "", path: cleanPath(decode(url.pathname)) };
    } catch { return null; }
  }
  // alex@192.168.50.20:/mnt/files (sshfs, both sides), host:/export (nfs)
  const match = /^(?:[^/@:]+@)?(\[[^\]]+\]|[^/:]+):(\/.*)$/.exec(text);
  if (match && (fstype.includes("ssh") || fstype.includes("fuse") || fstype === "nfs" || !fstype))
    return { family: "path", host: match[1]!, share: "", path: cleanPath(decode(match[2]!)) };
  return null;
}

/** fileserver._smb._tcp.local, fileserver.local and fileserver are one name. */
export function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "")
    .replace(/\._[a-z0-9-]+\._tcp\.local$/, "").replace(/\.local$/, "");
}

async function hostKeys(host: string, io: Pick<MountedDriveIo, "resolve">): Promise<Set<string>> {
  const keys = new Set([normalizeHost(host)]);
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(host) && !host.includes(":")) {
    for (const address of await io.resolve(host).catch(() => [])) keys.add(address);
  } else keys.add(host.replace(/^\[|\]$/g, ""));
  return keys;
}

const overlaps = (a: string, b: string) =>
  a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`) || a === "/" || b === "/";
const within = (path: string, root: string) =>
  root === "/" ? path : path === root ? "/" : path.startsWith(`${root}/`) ? path.slice(root.length) : null;
const joinPath = (root: string, rest: string) =>
  rest === "/" ? root : `${root.replace(/\/$/, "")}${rest}`;

/**
 * Whether two folder listings are the same folder. Strict on purpose: a
 * share's top level doesn't change shape between SMB and SSHFS beyond
 * hidden names (already left out on both sides), and a false match would
 * point an agent at the wrong files with Zendo's blessing. Two folders
 * isn't enough to be sure unless both sides hold exactly those two.
 */
export function sameFolders(a: string[], b: string[]): boolean {
  const left = new Set(a.filter((name) => !name.startsWith(".")).map((n) => n.toLowerCase()));
  const right = new Set(b.filter((name) => !name.startsWith(".")).map((n) => n.toLowerCase()));
  const shared = [...left].filter((name) => right.has(name)).length;
  if (shared < 2) return false;
  if (shared === 2) return left.size === 2 && right.size === 2;
  return shared / Math.min(left.size, right.size) >= 0.8
    && shared / Math.max(left.size, right.size) >= 0.6;
}

interface Candidate {
  target: string;
  name: string;
  mode: "ro" | "rw" | null;
  remote: RemoteSource | null;
}

/** Every grant the Core knows, from the kernel where it can and the registry where it can't. */
function candidates(core: CoreGrants): Candidate[] {
  const byTarget = new Map<string, Candidate>();
  const grantOf = (target: string) => core.grants.find((g) => g.target === target);
  const add = (candidate: Candidate) => {
    if (!byTarget.has(candidate.target)) byTarget.set(candidate.target, candidate);
  };
  for (const mount of core.mounts) {
    const grant = grantOf(mount.target);
    const remote = parseRemoteSource(mount.source, mount.fstype);
    add({
      target: mount.target,
      name: grant ? `${grant.device}/${grant.slug}` : mount.target.replace(/^\/code\/grants\//, ""),
      mode: grant?.mode === "ro" || grant?.mode === "rw" ? grant.mode : mount.read_only ? "ro" : "rw",
      // A bind mount's root is where it sits inside its share, and only
      // the kernel reports it. Without it a grant for one subfolder
      // would look like the whole share.
      remote: remote ? { ...remote, path: joinPath(remote.path, cleanPath(mount.root)) } : null,
    });
  }
  for (const grant of core.grants) {
    const share = core.shares.find((s) => s.device === grant.device && s.slug === grant.slug);
    const remote = share ? parseRemoteSource(share.unc, "cifs") : null;
    add({
      target: grant.target,
      name: `${grant.device}/${grant.slug}`,
      mode: grant.mode === "ro" || grant.mode === "rw" ? grant.mode : null,
      remote: remote
        ? { ...remote, path: joinPath(remote.path, cleanPath(grant.folder === "." ? "/" : grant.folder)) }
        : null,
    });
  }
  return [...byTarget.values()];
}

const nameKey = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * The grant holding the same files, or null. Same-share proofs win over
 * folder listings, and the most specific grant wins among equals, so a
 * grant for one subfolder isn't shadowed by a grant for its share.
 */
export async function matchGrant(
  mount: { mountPoint: string; remote: RemoteSource | null; volume: string },
  picked: string,
  core: CoreGrants,
  io: Pick<MountedDriveIo, "resolve" | "localFolders">,
): Promise<GrantMatch | null> {
  const relative = cleanPath(picked.slice(mount.mountPoint.length));
  const all = candidates(core);
  const macKeys = mount.remote ? await hostKeys(mount.remote.host, io) : null;
  const sameHost = new Map<string, boolean>();
  for (const candidate of all) {
    if (!candidate.remote || !macKeys) { sameHost.set(candidate.target, false); continue; }
    const keys = await hostKeys(candidate.remote.host, io);
    sameHost.set(candidate.target, [...keys].some((key) => macKeys.has(key)));
  }

  if (mount.remote) {
    const proven: GrantMatch[] = [];
    for (const candidate of all) {
      const remote = candidate.remote;
      if (!remote || !sameHost.get(candidate.target)) continue;
      if (remote.family !== mount.remote.family || remote.family === "other") continue;
      if (remote.family === "smb" && nameKey(remote.share) !== nameKey(mount.remote.share)) continue;
      const pickedThere = joinPath(mount.remote.path, relative);
      if (!overlaps(pickedThere, remote.path)) continue;
      const inside = within(pickedThere, remote.path);
      proven.push({
        target: candidate.target,
        folder: inside ? joinPath(candidate.target, inside) : candidate.target,
        name: candidate.name, mode: candidate.mode, proof: "same-share",
        partial: inside === null,
      });
    }
    if (proven.length)
      return proven.sort((a, b) => Number(a.partial) - Number(b.partial) || b.target.length - a.target.length)[0]!;
  }

  // Different protocols, or a host the two sides name differently. A
  // similar name or a shared host only picks which grants are worth a
  // listing — the listings themselves decide, so a share that happens
  // to be called Storage on the wrong box can't pass.
  const wanted = new Set([
    nameKey(mount.volume),
    ...(mount.remote ? [nameKey(mount.remote.share), nameKey(basename(mount.remote.path))] : []),
  ].filter(Boolean));
  const named = (candidate: Candidate) =>
    wanted.has(nameKey(basename(candidate.target)))
    || Boolean(candidate.remote && wanted.has(nameKey(candidate.remote.share)))
    || Boolean(candidate.remote && wanted.has(nameKey(basename(candidate.remote.path))));
  const worthChecking = all
    .filter((candidate) => sameHost.get(candidate.target) || named(candidate))
    // The grant whose name fits goes first, so an idle automount beside
    // it on the same box isn't woken just to be ruled out.
    .sort((a, b) => Number(named(b)) - Number(named(a))
      || Number(sameHost.get(b.target)) - Number(sameHost.get(a.target)))
    .slice(0, 6);
  if (!worthChecking.length) return null;
  const here = await io.localFolders(mount.mountPoint).catch(() => []);
  if (here.length < 2) return null;
  for (const candidate of worthChecking) {
    const there = await core.folders(candidate.target).catch(() => []);
    if (sameFolders(here, there))
      return {
        target: candidate.target,
        folder: joinPath(candidate.target, relative),
        name: candidate.name, mode: candidate.mode, proof: "same-files",
        partial: false,
      };
  }
  return null;
}


/** Samba keeps these out of the Zendo share, so they can't count for or
 *  against the listing proof — grants before build 75 unhid it, the
 *  copy markers always, and whichever grant folders the share's own
 *  configuration hides (a protected work share and the Time Machine
 *  share, say). Those names are a fact about one house, so they come
 *  from ZENDO_HIDDEN_GRANT_FOLDERS, comma-separated, with the Time
 *  Machine slug as the only default. The Core listing still holds
 *  them; the Mac's never will. */
function hiddenGrantFolders(): Set<string> {
  return new Set(
    (process.env.ZENDO_HIDDEN_GRANT_FOLDERS ?? "macbook-tm")
      .split(",").map((name) => name.trim().toLowerCase()).filter(Boolean),
  );
}

function proofFolders(names: string[], serverPath: string): string[] {
  return names.filter((name) => {
    const lower = name.toLowerCase();
    if (/\.cloudroom-files(-alive|-gave-up)?$/.test(lower)) return false;
    if (serverPath === "/code" && lower === "grants") return false;
    if (/^\/code\/grants\/[^/]+$/.test(serverPath) && hiddenGrantFolders().has(lower)) return false;
    return true;
  });
}

const refusePick = (folder: string | null, title: string, message: string): { server: ServerPick; match: null } =>
  ({ server: { kind: "refuse", title, message, folder }, match: null });

/**
 * Whether this mount is the Core's own /code, and what the pick is there.
 *
 * The share name only picks the candidate — Zendo is /code, data holds
 * it under zendo/ — because any box can have a share called Zendo, and
 * macOS may call the mountpoint Zendo-1 besides. The folders at the top
 * of both sides decide, exactly as they do for a grant. A share mounted
 * below the root (//host/Zendo/Northwind) proves itself against that
 * folder instead, and a listing too thin to prove anything falls back
 * to the ordinary warning rather than guessing.
 */
export async function recognizeServerShare(
  mount: { mountPoint: string; remote: RemoteSource | null },
  picked: string,
  core: CoreGrants,
  io: Pick<MountedDriveIo, "localFolders" | "projects">,
): Promise<{ server: ServerPick; match: GrantMatch | null } | null> {
  const remote = mount.remote;
  if (!remote || remote.family !== "smb") return null;
  const share = nameKey(remote.share);
  if (share !== "zendo" && share !== "data") return null;
  const relative = cleanPath(picked.slice(mount.mountPoint.length));
  let serverPicked: string;
  let proofLocal: string;
  let proofServer: string;
  if (share === "zendo") {
    proofLocal = mount.mountPoint;
    proofServer = joinPath("/code", remote.path);
    serverPicked = joinPath(proofServer, relative);
  } else {
    // The data share holds more than Zendo, so only a pick through
    // zendo/ is this server's business. Anything else on it keeps the
    // ordinary warning.
    const combined = joinPath(remote.path, relative);
    if (combined !== "/zendo" && !combined.startsWith("/zendo/")) return null;
    serverPicked = combined === "/zendo" ? "/code" : `/code${combined.slice("/zendo".length)}`;
    if (remote.path === "/") {
      proofLocal = `${mount.mountPoint}/zendo`;
      proofServer = "/code";
    } else if (remote.path === "/zendo" || remote.path.startsWith("/zendo/")) {
      proofLocal = mount.mountPoint;
      proofServer = remote.path === "/zendo" ? "/code" : `/code${remote.path.slice("/zendo".length)}`;
    } else return null;
  }
  const here = await io.localFolders(proofLocal).catch(() => []);
  const there = await core.folders(proofServer).catch(() => null);
  if (!there || !sameFolders(proofFolders(here, proofServer), proofFolders(there, proofServer)))
    return null;
  // The share is this server. A folder the Core still can't see isn't a
  // reason to offer "Link it anyway" — an unmounted grant is the usual
  // story, and linking it would sync the server to itself.
  if (serverPicked !== proofServer) {
    const seen = await core.folders(serverPicked).then(() => true).catch(() => false);
    if (!seen)
      return refusePick(serverPicked, "The server can't see that folder right now",
        `That share is the Zendo server itself, and what you picked is ${serverPicked} there — but the server couldn't read it just now. A grant that isn't mounted is the usual reason. Nothing was linked or created; try again once the grant is back.`);
  }
  const parts = serverPicked.split("/").filter(Boolean).slice(1); // under /code
  if (!parts.length)
    return refusePick("/code", "That's the whole Zendo server",
      "/code holds every project and every grant, so it can't be one project's folder. Pick a project inside it, or a folder inside grants if the work lives on another box.");
  const top = parts[0]!;
  if (top === "grants") {
    if (parts.length < 3)
      return refusePick(serverPicked, "Pick a folder inside one grant",
        `${serverPicked} holds ${parts.length === 1 ? "every box Zendo can reach" : "every share on that box"}, and a boundary that wide would hand a thread far more than the folder you mean. Pick one grant, or a folder inside one — grants/nas/work/accounts/Northwind, say.`);
    if (!grantFolderOk(serverPicked))
      return refusePick(serverPicked, "That grant folder doesn't fit",
        `${serverPicked} isn't a folder Zendo can allow, so nothing was changed. Pick the grant folder itself, or one inside it.`);
    const target = `/code/grants/${parts[1]}/${parts[2]}`;
    const known = candidates(core).find((candidate) => candidate.target === target);
    const existing = io.projects().find((project) => project.grantFolder === serverPicked);
    return {
      server: { kind: "grant", folder: serverPicked, existingProject: existing ? { id: existing.id, name: existing.name } : null },
      match: {
        target, folder: serverPicked,
        name: known?.name ?? `${parts[1]}/${parts[2]}`,
        mode: known?.mode ?? null, proof: "server-share", partial: false,
      },
    };
  }
  if (top.startsWith("."))
    return refusePick(serverPicked, "That's Zendo's own folder",
      `${serverPicked} is where Zendo keeps its own working state, not a project. Pick a project folder, or a folder inside grants.`);
  // Identity, never the folder name: the Core's workspace registry says
  // which project owns /code/<top>, and a checker's copy or a folder
  // somebody made by hand isn't in it under any project's ID.
  const projects = io.projects();
  const paths = await Promise.all(projects.map((project) =>
    core.workspacePath ? core.workspacePath(workspaceId(project.id)).catch(() => null) : Promise.resolve(null)));
  const owner = projects.find((_, index) => paths[index] === `/code/${top}`);
  if (!owner)
    return refusePick(serverPicked, "Zendo doesn't know that folder yet",
      `/code/${top} isn't registered as any project's folder, and Zendo can't adopt a folder that was made by hand — it wouldn't know whose threads belong in it. Make a project in Zendo first, then drop the files into its folder from Finder.`);
  return {
    server: { kind: "project", project: { id: owner.id, name: owner.name }, folder: `/code/${top}`, pickedFolder: serverPicked },
    match: null,
  };
}

const exec = promisify(execFile);
const timeout = async <T>(work: Promise<T>, ms: number, fallback: T): Promise<T> =>
  Promise.race([work, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);

function defaultIo(deps: AppDeps): MountedDriveIo {
  return {
    mountTable: async () => {
      if (process.platform !== "darwin") return "";
      const { stdout } = await exec("/sbin/mount", [], { timeout: 5_000 });
      return stdout;
    },
    resolve: async (host) => {
      const names = [...new Set([host, normalizeHost(host), `${normalizeHost(host)}.local`])];
      const found = await Promise.all(names.map((name) =>
        timeout(lookup(name, { all: true }).then((rows) => rows.map((r) => r.address)).catch(() => []), 2_500, [] as string[])));
      return [...new Set(found.flat())];
    },
    localFolders: async (path) =>
      timeout(new Promise<string[]>((resolve) => {
        readdir(path, { withFileTypes: true }, (error, rows) =>
          resolve(error ? [] : rows.filter((r) => r.isDirectory() && !r.name.startsWith(".")).map((r) => r.name)));
      }), 6_000, []),
    realpath: (path) => { try { return realpathSync(path); } catch { return null; } },
    projects: () => listPublicProjects(deps.db, "all")
      .map((project) => ({ id: project.id, name: project.name, grantFolder: project.grantFolder })),
    core: async () => {
      try {
        const client = await cloudroom(deps).client();
        const signal = () => AbortSignal.timeout(8_000);
        // An older Core has no mounts route. The registry still covers the
        // NAS shares, and folder listings can still recognise a grant the
        // registry names, so the guard degrades instead of going dark.
        const [grants, shares, mounts] = await Promise.all([
          client.grants(signal()).then((r) => r.grants).catch(() => []),
          client.grantShares(signal()).then((r) => r.shares).catch(() => []),
          client.grantMounts(signal()).then((r) => r.mounts).catch(() => []),
        ]);
        // A Core with no grants registered still has a /code to
        // recognise its own share by, so emptiness alone isn't
        // unreachability. One listing settles which it is.
        if (!grants.length && !mounts.length
          && !(await client.boundaryFolders("/code", signal()).then(() => true).catch(() => false)))
          return null;
        return {
          grants, shares, mounts,
          // Listing an idle SSHFS grant is what wakes its automount, and
          // that gets the same twenty seconds systemd gives it.
          folders: async (path) =>
            (await client.boundaryFolders(path, AbortSignal.timeout(20_000))).folders,
          workspacePath: async (id) =>
            (await client.workspace(id, AbortSignal.timeout(8_000)))?.path ?? null,
        };
      } catch {
        return null;
      }
    },
  };
}

/**
 * What a picked path is, when it's under /Volumes at all. Null for an
 * ordinary Mac folder, which includes /Volumes/Macintosh HD/Users/… —
 * that volume is a link to the boot drive, and warning about it would
 * teach Paul to click through the warning that matters.
 */
export async function inspectMountedDrive(
  deps: AppDeps,
  picked: string,
  io: MountedDriveIo = defaultIo(deps),
): Promise<MountedDrive | null> {
  let path = picked.replace(/\/+$/, "") || "/";
  if (!/^\/Volumes\/[^/]+/.test(path)) return null;
  const real = io.realpath(path);
  // Not there any more. The folder check behind this guard says so in
  // its own words; a mounted-drive warning about a gone folder would
  // only muddy it.
  if (!real || !/^\/Volumes\/[^/]+/.test(real)) return null;
  path = real;
  const volume = path.split("/")[2]!;
  const mounts = parseMacMounts(await io.mountTable().catch(() => ""));
  const mount = mounts
    .filter((m) => path === m.mountPoint || path.startsWith(`${m.mountPoint}/`))
    .sort((a, b) => b.mountPoint.length - a.mountPoint.length)[0];
  if (!mount)
    return { path, kind: "unknown", volume, mountPoint: `/Volumes/${volume}`, host: null, share: null, match: null, server: null, coreUnreachable: false };
  const kind = classifyMount(mount);
  const remote = kind === "network" ? parseRemoteSource(mount.source, mount.fstype) : null;
  const base: MountedDrive = {
    path, kind, volume, mountPoint: mount.mountPoint,
    host: remote ? normalizeHost(remote.host) : null,
    share: remote ? remote.share || basename(remote.path) || volume : null,
    match: null, server: null, coreUnreachable: false,
  };
  if (kind !== "network") return base;
  const core = await io.core().catch(() => null);
  if (!core) return { ...base, coreUnreachable: true };
  // The server's own share first. Grant matching can't recognise it — the
  // share root is /code, which matches no grant root, and no grant's
  // host is warroom — so build 74 fell through to the unknown-share
  // warning for the one share Paul most wanted to pick from.
  const own = await recognizeServerShare({ mountPoint: mount.mountPoint, remote }, path, core, io)
    .catch(() => null);
  if (own) return { ...base, server: own.server, match: own.match };
  return { ...base, match: await matchGrant({ mountPoint: mount.mountPoint, remote, volume }, path, core, io) };
}

export { grantFolderOk };

/**
 * Allows one grant folder in a thread's boundary, keeping whatever the
 * thread already had. Full access already covers it, and narrowing a
 * thread Paul deliberately opened up would be a nasty surprise hiding
 * inside a helpful button.
 */
export async function allowGrantFolder(deps: AppDeps, threadId: string, folder: string) {
  if (!grantFolderOk(folder))
    throw new ApiError(400, "mounted_drive_grant", "That isn't a grant folder on the server, so nothing was changed.");
  const report = await cloudroom(deps).threadBoundary(threadId);
  if (!report)
    throw new ApiError(409, "mounted_drive_unstarted", "This thread hasn't started on the server yet, so there's no boundary to add the folder to. Send a message first, then add it from the boundary pill.");
  const { boundary } = report;
  if (boundary.mode === "full")
    return { folder, changed: false, note: `This thread already has full access, so it can work in ${folder} as it is.` };
  if (boundary.folders.includes(folder))
    return { folder, changed: false, note: `${folder} was already allowed in this thread.` };
  await cloudroom(deps).setThreadBoundary(threadId, {
    mode: "custom",
    folders: [...new Set([...boundary.folders, folder])],
  });
  return { folder, changed: true, note: `This thread can write in ${folder} now. Reading was already open, so the agent works on the server's copy directly — nothing syncs through this Mac.` };
}

/** "nas/work" as the words a project name wants: NAS Work. */
function grantLabel(grantName: string): string {
  return grantName.split("/").map((part) =>
    part.replace(/[-_]+/g, " ").split(" ").map((word) =>
      word.length <= 4 && /^[a-z]+$/.test(word) && part === grantName.split("/")[0]
        ? word.toUpperCase()
        : word.charAt(0).toUpperCase() + word.slice(1)).join(" ")).join(" ");
}

/**
 * The small server project a grant needs, with the grant stored on it.
 *
 * Build 74 stopped at the project and left Paul a thirty-second toast
 * telling him to allow the folder in the pill after his first message,
 * because a boundary belongs to a thread. The project can remember the
 * folder, though, and that's the piece this finishes: every new thread
 * here starts with the grant already in its boundary, on either Mac.
 *
 * Picking the same grant folder again finds the project it already
 * made. A name another project holds gets the grant named beside it —
 * "Northwind (NAS Work)" beside the Northwind project of hand-copied
 * files — because merging two folders on a shared name is a guess, and
 * this one would point a client thread at the wrong tree.
 */
export function serverProjectForGrant(
  deps: AppDeps,
  input: { name: string; grantFolder?: string; grantName?: string },
) {
  const grantFolder = input.grantFolder && grantFolderOk(input.grantFolder) ? input.grantFolder : null;
  if (input.grantFolder && !grantFolder)
    throw new ApiError(400, "mounted_drive_grant", "That isn't a grant folder on the server, so nothing was created.");
  const projects = listPublicProjects(deps.db, "all");
  const existing = grantFolder ? projects.find((project) => project.grantFolder === grantFolder) : undefined;
  if (existing) return { id: existing.id, name: existing.name, grantFolder, created: false };
  const clean = input.name.trim().slice(0, 80) || "Server project";
  let name = clean;
  if (projects.some((project) => project.name.toLowerCase() === name.toLowerCase())) {
    const label = grantLabel(input.grantName || (grantFolder ? grantFolder.split("/").slice(3, 5).join("/") : "server"));
    name = `${clean} (${label})`;
    for (let n = 2; projects.some((project) => project.name.toLowerCase() === name.toLowerCase()); n += 1)
      name = `${clean} (${label} ${n})`;
  }
  const project = createServerOnlyProject(deps.db, deps.hub, {
    name, ...(grantFolder ? { grantFolder } : {}),
  });
  syncProjectToCloud(deps, project.id);
  return { id: project.id, name: project.name, grantFolder, created: true };
}

/** The standing grant, recorded when a thread takes one through Add a
 *  folder — the project remembers, so its next thread needs no pill. */
export function rememberGrantFolder(deps: AppDeps, projectId: string, grantFolder: string): void {
  setProjectGrantFolder(deps.db, projectId, grantFolder);
}
