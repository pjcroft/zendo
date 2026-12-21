// The /Volumes guard, in front of every place Paul can pick a Mac
// folder (2026-12-20).
//
// He picked /Volumes/Storage because that's fileserver's /mnt/files as his
// MacBook sees it, and Zendo linked a network share as though it were a
// folder on the Mac: an empty project on the server, a sync that refused
// 45,000 files and retried on every open, and a bot working on his
// MacBook instead of the server. The server had the same files all along
// at /code/grants/fileserver/storage.
//
// One dialog serves every route, because the mistake is the same wherever
// the folder gets picked — Add a folder, the new-thread picker's New
// project, linking a folder here, project settings, onboarding. Each
// caller says what taking the grant means in its own context, or hands
// over the steps when its context can't do it in one click. A USB drive
// is a legitimate Mac folder, so this is always a warning with a way
// past it, never a refusal.
//
// The host mounts once in App, the way the other dialog hosts do, so a
// caller deep in a picker hook doesn't need to thread a dialog element
// back up through whoever renders it.
//
// Build 75 is the share Paul actually wanted to pick from. The server's own
// Zendo share is /code itself, and build 74 met a pick from it with the
// unknown-share warning and a "Link it anyway" button — a sync of the
// server to itself, through his Mac. When the server proves the share
// is its own (by the folders at the top of both sides, never by name),
// there's nothing to warn about: the pick comes straight back as the
// grant or the project it already is, with no dialog at all. The dialog
// still appears for the picks that can't be a project — /code itself, a
// whole device of grants, a folder made by hand — and for contexts that
// can't take a server folder, like recording this Mac's copy of a
// project that already lives on the server.
import { useEffect, useState } from "react";
import { Button } from "@cloudroom/shared-ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@cloudroom/shared-ui/dialog";
import { fetchWithAppSurface } from "@/lib/app-surface";

export interface GrantMatch {
  target: string;
  folder: string;
  name: string;
  mode: "ro" | "rw" | null;
  proof: "same-share" | "same-files" | "server-share";
  partial: boolean;
}

export type ServerPick =
  | { kind: "grant"; folder: string; existingProject: { id: string; name: string } | null }
  | { kind: "project"; project: { id: string; name: string }; folder: string; pickedFolder: string }
  | { kind: "refuse"; title: string; message: string; folder: string | null };

export interface MountedDriveInfo {
  path: string;
  kind: "network" | "external" | "unknown";
  volume: string;
  mountPoint: string;
  host: string | null;
  share: string | null;
  match: GrantMatch | null;
  server?: ServerPick | null;
  coreUnreachable: boolean;
}

export type MountedDriveDecision =
  | { action: "proceed" }
  | { action: "cancel" }
  | { action: "grant"; drive: MountedDriveInfo; match: GrantMatch }
  | { action: "server-project"; drive: MountedDriveInfo; project: { id: string; name: string }; folder: string; pickedFolder: string };

export interface MountedDriveOptions {
  /** The one-click grant action in this context, when there is one. */
  grantLabel?: string;
  /** What that click actually does, in one sentence. */
  grantNote?: string;
  /** The steps instead, when this context has no thread to allow a folder in. */
  steps?: (match: GrantMatch) => string;
  /**
   * Whether this context can take a folder that's already on the Zendo
   * server. Pickers that choose where work happens can, and they get it
   * back with no dialog. Recording this Mac's copy of a project can't —
   * the server folder isn't a copy on this Mac — so that context leaves
   * this alone and the dialog says so plainly, with no way past it.
   */
  serverFolder?: "accept" | "refuse";
}

export const isVolumesPath = (path: string) => /^\/Volumes\/[^/]+/.test(path.trim());

interface Pending {
  drive: MountedDriveInfo;
  options: MountedDriveOptions;
  resolve: (decision: MountedDriveDecision) => void;
}

let listener: ((pending: Pending | null) => void) | null = null;

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetchWithAppSurface(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => null)) as
    | (T & { message?: string })
    | null;
  if (!response.ok)
    throw new Error(data?.message ?? "Zendo's server on this Mac didn't answer that, so nothing was changed.");
  return data as T;
}

/**
 * Asks before a /Volumes path becomes a Mac folder. Anything else — an
 * ordinary folder, the boot drive under its volume name, a path that
 * isn't there — proceeds without a dialog, because those aren't this
 * mistake and the checks behind this one have their own words for them.
 */
export async function checkMountedDrive(
  path: string,
  options: MountedDriveOptions = {},
): Promise<MountedDriveDecision> {
  if (!isVolumesPath(path) || !listener) return { action: "proceed" };
  let drive: MountedDriveInfo | null;
  try {
    drive = (await postJson<{ drive: MountedDriveInfo | null }>("/api/v1/mounted-drive/check", { path })).drive;
  } catch {
    // The check itself failing isn't a reason to link a share quietly.
    const volume = path.trim().split("/")[2] ?? "";
    drive = {
      path, kind: "unknown", volume, mountPoint: `/Volumes/${volume}`,
      host: null, share: null, match: null, coreUnreachable: true,
    };
  }
  if (!drive) return { action: "proceed" };
  const found = drive;
  // The server's own share, proved. Where this context can take a
  // server folder there's nothing to warn Paul about — he picked the
  // folder he meant, in the normal picker, and Zendo treats it as the
  // server folder it is.
  if (found.server && options.serverFolder === "accept") {
    if (found.server.kind === "grant" && found.match)
      return { action: "grant", drive: found, match: found.match };
    if (found.server.kind === "project")
      return {
        action: "server-project", drive: found,
        project: found.server.project, folder: found.server.folder,
        pickedFolder: found.server.pickedFolder,
      };
  }
  return new Promise((resolve) => listener!({ drive: found, options, resolve }));
}

/**
 * The small server project a grant needs, for pickers with no thread
 * yet. The grant rides along and gets stored on the project, so every
 * thread here starts with that folder in its boundary — build 74 left
 * Paul a toast telling him to finish the job in the pill, and a toast
 * isn't a setting. The same grant folder again finds its project, and
 * a name another project holds comes back disambiguated rather than
 * merged.
 */
export function createGrantServerProject(
  name: string,
  match?: GrantMatch,
): Promise<{ id: string; name: string; grantFolder?: string | null; created?: boolean }> {
  return postJson("/api/v1/mounted-drive/server-project", {
    name,
    ...(match ? { grantFolder: match.folder, grantName: match.name } : {}),
  });
}

/** Allows a grant folder in an existing thread's boundary. */
export function allowGrantInThread(threadId: string, folder: string): Promise<{ note: string }> {
  return postJson("/api/v1/mounted-drive/allow", { threadId, folder });
}

/** A project name from what Paul picked: the folder itself, not the volume it sits on. */
export const grantProjectName = (drive: MountedDriveInfo) =>
  drive.path.replace(/\/+$/, "").split("/").pop() || drive.volume;

/** What a grant project did, for the toast after a picker takes one. */
export const grantProjectNote = (project: { name: string; created?: boolean }, match: GrantMatch) =>
  project.created === false
    ? `${project.name} already works in ${match.folder}, so Zendo selected it rather than making a twin. Nothing was linked.`
    : `${project.name} works in ${match.folder}${match.mode === "ro" ? " (read-only, so the agent can read it but not change it)" : ""}. Every thread here starts with that folder in its boundary, on either Mac, and nothing syncs through this Mac.`;

function words(drive: MountedDriveInfo, options: MountedDriveOptions) {
  const match = drive.match;
  if (drive.server?.kind === "refuse")
    return { title: drive.server.title, lines: [drive.server.message] };
  if (drive.server) {
    // A real server folder, in a context that can't take one. There's
    // no "Link it anyway" here on purpose: recording the server's own
    // folder as this Mac's copy is how a sync of the server to itself
    // starts, and no wording on a button makes that a good idea.
    const what = drive.server.kind === "grant"
      ? `${drive.server.folder} on the Zendo server`
      : `the project ${drive.server.project.name}, at ${drive.server.folder} on the Zendo server`;
    return {
      title: "That's already on the Zendo server",
      lines: [
        `What you picked is ${what}. It isn't a folder on this Mac, so Zendo won't record it as this Mac's copy — that would set up a sync of the server to itself, through this Mac.`,
        options.steps && match
          ? options.steps(match)
          : "Pick it where you choose a project or a thread's folder instead, and Zendo will use the server folder directly.",
      ],
    };
  }
  if (drive.kind === "external")
    return {
      title: "That's a drive plugged into this Mac",
      lines: [
        `${drive.path} is on an external drive. That's a real folder as far as linking goes — just remember syncing stops while the drive is unplugged, and a linked folder stops at 20,000 files.`,
      ],
    };
  if (drive.kind === "unknown")
    return {
      title: "That looks like a mounted drive",
      lines: [
        `Zendo couldn't tell whether ${drive.mountPoint} is a drive plugged into this Mac or a network share${drive.coreUnreachable ? ", and it couldn't ask the server what grants it has" : ""}. If it's a share, linking it would sync the whole thing through this Mac, and a linked folder stops at 20,000 files. The server may already have those files as a grant under /code/grants.`,
      ],
    };
  const what = drive.share && drive.host
    ? `${drive.mountPoint} is ${drive.share} on ${drive.host}, mounted over the network.`
    : `${drive.mountPoint} is a network share, not a folder on this Mac.`;
  const lines = [
    `${what} Linking it would sync the whole share through this Mac, and a linked folder stops at 20,000 files — a share like this won't sync at all.`,
  ];
  if (match) {
    lines.push(
      `The server already has the same files at ${match.folder}${match.mode === "ro" ? " (read-only, so the agent can read them but not change them)" : match.mode === "rw" ? " (read-write)" : ""}. The agent can work there directly, with nothing syncing through this Mac.${match.proof === "same-files" ? " Zendo matched it by the folders at the top of both, not by the name." : ""}${match.partial ? " The grant covers only part of what you picked, though." : ""}`,
    );
    if (options.grantNote) lines.push(options.grantNote);
    else if (options.steps) lines.push(options.steps(match));
  } else if (drive.coreUnreachable) {
    lines.push("Zendo couldn't ask the server what grants it has, so it can't offer a server copy. The files may well be there under /code/grants.");
  } else {
    lines.push("Zendo couldn't find the same files among the server's grants, so there's no server copy to offer. If the server should have this share, the grant needs adding there first.");
  }
  return { title: "That's a network drive, not a folder on this Mac", lines };
}

export function MountedDriveGuardHost() {
  const [pending, setPending] = useState<Pending | null>(null);
  useEffect(() => {
    listener = setPending;
    return () => { if (listener === setPending) listener = null; };
  }, []);
  if (!pending) return null;
  const { drive, options } = pending;
  const { title, lines } = words(drive, options);
  const match = drive.match;
  const refused = Boolean(drive.server);
  const decide = (decision: MountedDriveDecision) => {
    setPending(null);
    pending.resolve(decision);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && decide({ action: "cancel" })}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">
            {drive.path} is under /Volumes, so Zendo is checking before it treats it as a folder on this Mac.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <p className="break-all font-mono text-xs text-muted-foreground">{drive.path}</p>
          {lines.map((line) => (
            <p key={line} className="break-words text-sm leading-relaxed text-muted-foreground">{line}</p>
          ))}
        </div>
        <DialogFooter className="flex-wrap gap-2 sm:justify-start">
          {!refused && match && options.grantLabel ? (
            <Button type="button" onClick={() => decide({ action: "grant", drive, match })}>
              {options.grantLabel}
            </Button>
          ) : null}
          {refused ? null : drive.kind === "external" ? (
            <Button type="button" onClick={() => decide({ action: "proceed" })}>
              Use this drive
            </Button>
          ) : (
            <Button type="button" variant="outline" onClick={() => decide({ action: "proceed" })}>
              Link it anyway
            </Button>
          )}
          <Button type="button" variant="outline" onClick={() => decide({ action: "cancel" })}>
            Choose another folder
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
