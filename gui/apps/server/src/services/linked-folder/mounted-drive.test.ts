// The /Volumes guard's matching, against the shapes Paul's fleet
// actually has. The incident is the first case: fileserver's storage is an
// SMB share named Storage on his MacBook and an SSHFS mount of
// /mnt/files on the server, so no protocol data connects them and the
// folder listings have to.
import { describe, expect, it } from "vitest";
import {
  inspectMountedDrive,
  parseMacMounts,
  sameFolders,
  type CoreGrants,
  type MountedDriveIo,
} from "./mounted-drive.js";

const MOUNTS = `
//alex@fileserver._smb._tcp.local/Storage on /Volumes/Storage (smbfs, nodev, nosuid, mounted by alex)
//alex@192.168.50.40/Work on /Volumes/Work (smbfs, nodev, nosuid, mounted by alex)
//alex@192.168.50.40/MacBook TM on /Volumes/MacBook TM (smbfs, nodev, nosuid, mounted by alex)
/dev/disk5s1 on /Volumes/T7 (apfs, local, nodev, nosuid, journaled, noowners, mounted by alex)
/dev/disk6s1 on /Volumes/Backup (exfat, local, nodev, nosuid, noowners)
//alex@192.168.50.200/Media on /Volumes/Media (smbfs, nodev, nosuid, mounted by alex)
mediabox:/srv/film on /Volumes/Film (nfs, nodev, nosuid, mounted by alex)
`;

const STORAGE_FOLDERS = ["MARKETING", "Acme", "AgentLab", "Backups", "Photos", "Software"];

function core(overrides: Partial<CoreGrants> = {}): CoreGrants {
  return {
    grants: [
      { device: "fileserver", slug: "storage", folder: ".", mode: "rw", target: "/code/grants/fileserver/storage" },
      { device: "nas", slug: "work", folder: ".", mode: "ro", target: "/code/grants/nas/work" },
    ],
    shares: [
      { device: "nas", slug: "work", unc: "//192.168.50.40/Work", mount: "nas/work" },
    ],
    mounts: [
      { target: "/code/grants/fileserver/storage", source: "alex@192.168.50.20:/mnt/files", fstype: "fuse.sshfs", root: "/", read_only: false },
      { target: "/code/grants/nas/work", source: "//192.168.50.40/Work", fstype: "cifs", root: "/", read_only: true },
    ],
    folders: async (path) => path === "/code/grants/fileserver/storage" ? STORAGE_FOLDERS : ["Acme", "Quotes", "Drawings"],
    ...overrides,
  };
}

function io(overrides: Partial<MountedDriveIo> = {}): MountedDriveIo {
  return {
    mountTable: async () => MOUNTS,
    resolve: async (host) => host.includes("fileserver") ? ["192.168.50.20"] : host.includes("mediabox") ? ["192.168.50.60"] : [],
    localFolders: async () => STORAGE_FOLDERS,
    core: async () => core(),
    realpath: (path) => path,
    projects: () => [
      { id: "proj_northwind", name: "Northwind", grantFolder: null },
      { id: "proj_dash", name: "Dashboards", grantFolder: null },
    ],
    ...overrides,
  };
}

const inspect = (path: string, overrides: Partial<MountedDriveIo> = {}) =>
  inspectMountedDrive({} as never, path, io(overrides));

describe("the /Volumes guard", () => {
  it("recognises fileserver's storage across SMB and SSHFS, by its folders", async () => {
    const drive = await inspect("/Volumes/Storage");
    expect(drive).toMatchObject({ kind: "network", host: "fileserver", share: "Storage" });
    expect(drive?.match).toEqual({
      target: "/code/grants/fileserver/storage",
      folder: "/code/grants/fileserver/storage",
      name: "fileserver/storage",
      mode: "rw",
      proof: "same-files",
      partial: false,
    });
  });

  it("carries a subfolder across, so the grant folder is the one he picked", async () => {
    const drive = await inspect("/Volumes/Storage/Acme/Dashboards");
    expect(drive?.match?.folder).toBe("/code/grants/fileserver/storage/Acme/Dashboards");
  });

  it("won't match on a similar name when the folders say otherwise", async () => {
    // Another box with a share called Storage, and a grant whose top
    // level looks nothing like it. The name picks the candidate; the
    // listing refuses it.
    const drive = await inspect("/Volumes/Storage", {
      localFolders: async () => ["Movies", "TV", "Music", "Downloads"],
    });
    expect(drive?.kind).toBe("network");
    expect(drive?.match).toBeNull();
  });

  it("proves a NAS share from the share itself, no listing needed", async () => {
    let listed = 0;
    const drive = await inspect("/Volumes/Work/Acme", {
      localFolders: async () => { listed += 1; return []; },
    });
    expect(drive?.match).toMatchObject({
      folder: "/code/grants/nas/work/Acme", name: "nas/work", mode: "ro", proof: "same-share",
    });
    expect(listed).toBe(0);
  });

  it("says a grant for one subfolder only covers part of the share", async () => {
    const drive = await inspect("/Volumes/Work", {
      core: async () => core({
        mounts: [{ target: "/code/grants/nas/work", source: "//192.168.50.40/Work", fstype: "cifs", root: "/Acme", read_only: true }],
      }),
    });
    expect(drive?.match).toMatchObject({ folder: "/code/grants/nas/work", partial: true });
  });

  it("matches an NFS mount to the same path over SSHFS", async () => {
    const drive = await inspect("/Volumes/Film", {
      core: async () => core({
        grants: [], shares: [],
        mounts: [{ target: "/code/grants/media/film", source: "alex@192.168.50.60:/srv/film", fstype: "fuse.sshfs", root: "/", read_only: false }],
      }),
    });
    expect(drive?.match).toMatchObject({ folder: "/code/grants/media/film", proof: "same-share" });
  });

  it("warns about a network share the server hasn't got, without inventing a grant", async () => {
    const drive = await inspect("/Volumes/Media", {
      localFolders: async () => ["Movies", "TV", "Music"],
    });
    expect(drive).toMatchObject({ kind: "network", host: "192.168.50.200", share: "Media", match: null, coreUnreachable: false });
  });

  it("calls a USB drive an external drive and doesn't ask the server about it", async () => {
    let asked = 0;
    const drive = await inspect("/Volumes/T7/Photos", {
      core: async () => { asked += 1; return core(); },
    });
    expect(drive).toMatchObject({ kind: "external", volume: "T7", match: null });
    expect(asked).toBe(0);
    expect((await inspect("/Volumes/Backup"))?.kind).toBe("external");
  });

  it("still recognises a grant when the Core is too old to report its mounts", async () => {
    const drive = await inspect("/Volumes/Storage", {
      core: async () => core({ mounts: [] }),
    });
    expect(drive?.match).toMatchObject({ folder: "/code/grants/fileserver/storage", proof: "same-files" });
  });

  it("says it couldn't ask, rather than saying there's no grant", async () => {
    const drive = await inspect("/Volumes/Storage", { core: async () => null });
    expect(drive).toMatchObject({ kind: "network", match: null, coreUnreachable: true });
  });

  it("leaves ordinary folders, the boot drive and gone folders alone", async () => {
    expect(await inspect("/Users/alex/Documents/App")).toBeNull();
    expect(await inspect("/Volumes/Macintosh HD/Users/alex/Documents", {
      realpath: () => "/Users/alex/Documents",
    })).toBeNull();
    expect(await inspect("/Volumes/Gone", { realpath: () => null })).toBeNull();
  });

  it("reads volume names with spaces", () => {
    const mounts = parseMacMounts(MOUNTS);
    expect(mounts.find((m) => m.mountPoint === "/Volumes/MacBook TM")).toMatchObject({
      source: "//alex@192.168.50.40/MacBook TM", fstype: "smbfs",
    });
  });

  it("won't call two generic folders the same folder", () => {
    expect(sameFolders(["src", "docs"], ["src", "docs", "data", "build"])).toBe(false);
    expect(sameFolders(["src"], ["src"])).toBe(false);
    expect(sameFolders(STORAGE_FOLDERS, [...STORAGE_FOLDERS, "Extra"])).toBe(true);
  });
});

// Build 75: the server's own Zendo share, which is /code itself. Build 74
// met a pick from it with the unknown-share warning, because the share
// root matches no grant root and no grant's host is warroom. The name
// only picks the candidate here too — the folders decide, so another
// box's Zendo share still gets the warning.
const CODE_FOLDERS = ["Dashboards", "Northwind", "Personal", "Widget-Tool", "Storage", "example", "widget-tracker", "grants"];
const SERVER_MOUNTS = `
//alex@core-server._smb._tcp.local/Zendo on /Volumes/Zendo-1 (smbfs, nodev, nosuid, mounted by alex)
//alex@192.168.50.10/data on /Volumes/data (smbfs, nodev, nosuid, mounted by alex)
//alex@core-server._smb._tcp.local/Zendo/grants/nas/work/accounts on /Volumes/accounts (smbfs, nodev, nosuid, mounted by alex)
//alex@someone-else.local/Zendo on /Volumes/Zendo (smbfs, nodev, nosuid, mounted by alex)
`;

function serverCore(overrides: Partial<CoreGrants> = {}): CoreGrants {
  return core({
    grants: [
      { device: "nas", slug: "work", folder: ".", mode: "rw", target: "/code/grants/nas/work" },
      { device: "nas", slug: "photo", folder: ".", mode: "ro", target: "/code/grants/nas/photo" },
    ],
    shares: [], mounts: [],
    folders: async (path) => {
      if (path === "/code") return CODE_FOLDERS;
      if (path === "/code/grants/nas/work/accounts") return ["Northwind", "Contoso", "Globex", "Initech"];
      if (path.startsWith("/code/")) return [];
      throw new Error("not there");
    },
    workspacePath: async (id) =>
      id === "bb_proj_northwind" ? "/code/Northwind" : id === "bb_proj_dash" ? "/code/Dashboards" : null,
    ...overrides,
  });
}

const serverIo = (overrides: Partial<MountedDriveIo> = {}) => io({
  mountTable: async () => SERVER_MOUNTS,
  // Samba vetoes grants' neighbours and the copy markers; before build
  // 75 it vetoed grants itself. The Mac's listing is the share's, not
  // the Core's, so it mustn't be copied from the Core answer.
  localFolders: async (path) =>
    path.endsWith("accounts") ? ["Northwind", "Contoso", "Globex", "Initech"]
      : ["Dashboards", "Northwind", "Personal", "Widget-Tool", "Storage", "example", "widget-tracker", "grants"],
  core: async () => serverCore(),
  ...overrides,
});

const inspectServer = (path: string, overrides: Partial<MountedDriveIo> = {}) =>
  inspectMountedDrive({} as never, path, serverIo(overrides));

describe("the Zendo share itself", () => {
  it("translates a grant pick from a Zendo-1 mDNS mount, no grant matching needed", async () => {
    const drive = await inspectServer("/Volumes/Zendo-1/grants/nas/work/accounts/Northwind");
    expect(drive?.server).toEqual({
      kind: "grant",
      folder: "/code/grants/nas/work/accounts/Northwind",
      existingProject: null,
    });
    expect(drive?.match).toMatchObject({
      target: "/code/grants/nas/work", name: "nas/work", mode: "rw", proof: "server-share",
    });
  });

  it("proves the share even while Samba still vetoes grants", async () => {
    const drive = await inspectServer("/Volumes/Zendo-1/Northwind", {
      localFolders: async () => CODE_FOLDERS.filter((name) => name !== "grants"),
    });
    expect(drive?.server).toMatchObject({ kind: "project", project: { id: "proj_northwind" } });
  });

  it("reads the data share through zendo/, and leaves the rest of it alone", async () => {
    expect((await inspectServer("/Volumes/srv/zendo-data/grants/nas/photo/2026"))?.server)
      .toMatchObject({ kind: "grant", folder: "/code/grants/nas/photo/2026" });
    expect((await inspectServer("/Volumes/srv/zendo-data/grants/nas/photo/2026"))?.match?.mode).toBe("ro");
    // Outside zendo/ the data share isn't Zendo's business.
    expect((await inspectServer("/Volumes/data/backups"))?.server).toBeNull();
  });

  it("proves a share mounted below the root against that folder", async () => {
    const drive = await inspectServer("/Volumes/accounts/Northwind");
    expect(drive?.server).toMatchObject({
      kind: "grant", folder: "/code/grants/nas/work/accounts/Northwind",
    });
  });

  it("still warns about another box's Zendo share whose folders differ", async () => {
    const drive = await inspectServer("/Volumes/Zendo/grants/nas/work", {
      localFolders: async () => ["Alpha", "Beta", "Gamma", "Delta", "grants"],
    });
    expect(drive?.server).toBeNull();
    expect(drive?.kind).toBe("network");
  });

  it("selects the project that holds a subfolder, by Core identity", async () => {
    const drive = await inspectServer("/Volumes/Zendo-1/Northwind/drawings");
    expect(drive?.server).toEqual({
      kind: "project",
      project: { id: "proj_northwind", name: "Northwind" },
      folder: "/code/Northwind",
      pickedFolder: "/code/Northwind/drawings",
    });
  });

  it("refuses /code itself, a whole device, Zendo's own folders and hand-made ones", async () => {
    for (const [path, words] of [
      ["/Volumes/Zendo-1", /whole Zendo server/],
      ["/Volumes/Zendo-1/grants", /inside one grant/],
      ["/Volumes/Zendo-1/grants/nas", /inside one grant/],
      ["/Volumes/Zendo-1/.chats/abc", /Zendo's own folder/],
      ["/Volumes/Zendo-1/Storage", /doesn't know that folder/],
      ["/Volumes/Zendo-1/example", /doesn't know that folder/],
    ] as const) {
      const drive = await inspectServer(path);
      expect(drive?.server?.kind, path).toBe("refuse");
      expect(JSON.stringify(drive?.server), path).toMatch(words);
    }
  });

  it("finds the project a grant folder already made, instead of a twin", async () => {
    const drive = await inspectServer("/Volumes/Zendo-1/grants/nas/work/accounts/Northwind", {
      projects: () => [{ id: "proj_nas", name: "Northwind (NAS Work)", grantFolder: "/code/grants/nas/work/accounts/Northwind" }],
    });
    expect(drive?.server).toMatchObject({
      kind: "grant", existingProject: { id: "proj_nas", name: "Northwind (NAS Work)" },
    });
  });

  it("won't offer Link it anyway for a grant the Core can't see", async () => {
    const drive = await inspectServer("/Volumes/Zendo-1/grants/nas/work/accounts/Northwind", {
      core: async () => serverCore({
        folders: async (path) => {
          if (path === "/code") return CODE_FOLDERS;
          throw new Error("not mounted");
        },
      }),
    });
    expect(drive?.server).toMatchObject({ kind: "refuse" });
    expect(JSON.stringify(drive?.server)).toMatch(/isn't mounted/);
  });
});
