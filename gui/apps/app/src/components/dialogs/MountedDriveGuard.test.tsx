// @vitest-environment jsdom
//
// What Paul sees when he picks something under /Volumes. The matching
// itself is the server's test; this pins the words and the ways out —
// the grant in one click where a thread exists, the steps where one
// doesn't, and a USB drive he can simply proceed with.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkMountedDrive,
  MountedDriveGuardHost,
  type MountedDriveInfo,
} from "./MountedDriveGuard";

const mocks = vi.hoisted(() => ({ drive: null as MountedDriveInfo | null }));
vi.mock("@/lib/app-surface", () => ({
  fetchWithAppSurface: async () => ({
    ok: true,
    json: async () => ({ drive: mocks.drive }),
  }),
}));

afterEach(cleanup);

const storage: MountedDriveInfo = {
  path: "/Volumes/Storage",
  kind: "network",
  volume: "Storage",
  mountPoint: "/Volumes/Storage",
  host: "fileserver",
  share: "Storage",
  coreUnreachable: false,
  match: {
    target: "/code/grants/fileserver/storage",
    folder: "/code/grants/fileserver/storage",
    name: "fileserver/storage",
    mode: "rw",
    proof: "same-files",
    partial: false,
  },
};

async function open(drive: MountedDriveInfo | null, path = "/Volumes/Storage", options = {}) {
  mocks.drive = drive;
  render(<MountedDriveGuardHost />);
  const decision = checkMountedDrive(path, options);
  if (drive) await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeTruthy());
  return { decision };
}

describe("the /Volumes guard", () => {
  it("names the share, the grant and the proof, and takes the grant in one click", async () => {
    const { decision } = await open(storage, "/Volumes/Storage", {
      grantLabel: "Use the server grant",
      grantNote: "Zendo will make a small project on the server for this thread.",
    });
    expect(screen.getByText("That's a network drive, not a folder on this Mac")).toBeTruthy();
    expect(screen.getByText(/Storage on fileserver, mounted over the network/)).toBeTruthy();
    expect(screen.getByText(/20,000 files/)).toBeTruthy();
    expect(screen.getByText(/\/code\/grants\/fileserver\/storage \(read-write\)/)).toBeTruthy();
    expect(screen.getByText(/matched it by the folders at the top of both, not by the name/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use the server grant" }));
    await expect(decision).resolves.toMatchObject({
      action: "grant",
      match: { folder: "/code/grants/fileserver/storage" },
    });
  });

  it("gives the exact grant and the steps where no thread exists yet", async () => {
    const { decision } = await open(storage, "/Volumes/Storage", {
      steps: (match: NonNullable<MountedDriveInfo["match"]>) =>
        `Open the boundary pill and allow ${match.folder}.`,
    });
    expect(screen.getByText("Open the boundary pill and allow /code/grants/fileserver/storage.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /grant/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Choose another folder" }));
    await expect(decision).resolves.toEqual({ action: "cancel" });
  });

  it("won't invent a server copy for a share the server hasn't got", async () => {
    const { decision } = await open(
      { ...storage, path: "/Volumes/Media", volume: "Media", mountPoint: "/Volumes/Media", host: "192.168.50.200", share: "Media", match: null },
      "/Volumes/Media",
      { grantLabel: "Use the server grant" },
    );
    expect(screen.getByText(/couldn't find the same files among the server's grants/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use the server grant" })).toBeNull();
    // Still a warning, not a refusal.
    fireEvent.click(screen.getByRole("button", { name: "Link it anyway" }));
    await expect(decision).resolves.toEqual({ action: "proceed" });
  });

  it("lets an ordinary external drive through as the main action", async () => {
    const { decision } = await open(
      { ...storage, path: "/Volumes/T7/Photos", kind: "external", volume: "T7", mountPoint: "/Volumes/T7", host: null, share: null, match: null },
      "/Volumes/T7/Photos",
    );
    expect(screen.getByText("That's a drive plugged into this Mac")).toBeTruthy();
    expect(screen.getByText(/syncing stops while the drive is unplugged/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use this drive" }));
    await expect(decision).resolves.toEqual({ action: "proceed" });
  });

  // Build 75: Paul picks from the server's own Zendo share in the normal
  // picker. Build 74 met that with the unknown-share warning and "Link
  // it anyway"; a proved server folder must come straight back.
  const serverGrant: MountedDriveInfo = {
    path: "/Volumes/Zendo/grants/nas/work/accounts/Northwind",
    kind: "network", volume: "Zendo", mountPoint: "/Volumes/Zendo",
    host: "warroom", share: "Zendo", coreUnreachable: false,
    match: {
      target: "/code/grants/nas/work",
      folder: "/code/grants/nas/work/accounts/Northwind",
      name: "nas/work", mode: "rw", proof: "server-share", partial: false,
    },
    server: { kind: "grant", folder: "/code/grants/nas/work/accounts/Northwind", existingProject: null },
  };

  it("takes a proved server folder with no dialog at all", async () => {
    mocks.drive = serverGrant;
    render(<MountedDriveGuardHost />);
    await expect(checkMountedDrive(serverGrant.path, { serverFolder: "accept", grantLabel: "Use the server grant" }))
      .resolves.toMatchObject({ action: "grant", match: { folder: "/code/grants/nas/work/accounts/Northwind" } });
    expect(screen.queryByRole("dialog")).toBeNull();
    mocks.drive = {
      ...serverGrant, path: "/Volumes/Zendo/Northwind", match: null,
      server: { kind: "project", project: { id: "proj_northwind", name: "Northwind" }, folder: "/code/Northwind", pickedFolder: "/code/Northwind" },
    };
    await expect(checkMountedDrive("/Volumes/Zendo/Northwind", { serverFolder: "accept" }))
      .resolves.toMatchObject({ action: "server-project", project: { id: "proj_northwind" } });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("won't record the server's own folder as this Mac's copy, and offers no way past it", async () => {
    const { decision } = await open(serverGrant, serverGrant.path, {
      steps: (match: NonNullable<MountedDriveInfo["match"]>) => `Allow ${match.folder} in a thread instead.`,
    });
    expect(screen.getByText("That's already on the Zendo server")).toBeTruthy();
    expect(screen.getByText(/sync of the server to itself/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Link it anyway" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Choose another folder" }));
    await expect(decision).resolves.toEqual({ action: "cancel" });
  });

  it("refuses /code itself in plain words, with nothing to click through", async () => {
    const { decision } = await open({
      ...serverGrant, path: "/Volumes/Zendo", match: null,
      server: { kind: "refuse", title: "That's the whole Zendo server", message: "/code holds every project and every grant.", folder: "/code" },
    }, "/Volumes/Zendo", { serverFolder: "accept", grantLabel: "Use the server grant" });
    expect(screen.getByText("That's the whole Zendo server")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Link it anyway" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Choose another folder" }));
    await expect(decision).resolves.toEqual({ action: "cancel" });
  });

  it("doesn't interrupt an ordinary Mac folder at all", async () => {
    render(<MountedDriveGuardHost />);
    await expect(checkMountedDrive("/Users/alex/Documents/App")).resolves.toEqual({ action: "proceed" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
