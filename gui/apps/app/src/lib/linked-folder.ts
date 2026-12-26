// Linked folders, in plain words (build 64).
//
// Paul asked for "a clear way of picking a folder that makes sense", so
// the picker and the thread share these sentences exactly. There are
// three shapes and each one says where the work runs and where the
// files end up, because that's the question he was actually asking.

export interface SyncConflict {
  path: string;
  kind:
    | "both-changed"
    | "first-sync-differs"
    | "mac-deleted"
    | "server-deleted-mac-changed";
  macHash: string | null;
  serverHash: string | null;
}

/** A mass removal the sync held for Paul's say-so, bound to exactly what he was shown. */
export interface MassRemoval {
  paths: string[];
  token: string;
}

export interface LinkedFolderStatus {
  kind: "linked" | "server-only" | "other-mac" | "local" | "none";
  projectId: string | null;
  macPath: string | null;
  serverPath: string | null;
  otherMacPath: string | null;
  macFolderMissing?: boolean;
  syncBlocked?: string | null;
  lastSync: {
    at: string;
    downloaded: number;
    uploaded: number;
    movedAside: number;
    removedOnServer: number;
    deferred: number;
    conflicts: SyncConflict[];
    massRemoval?: MassRemoval | null;
    skipped: Array<{ path: string; reason: string; side: string }>;
    /** The true count; the list itself is capped. Older records haven't got it. */
    skippedCount?: number;
    removedTo: string | null;
    firstSync: boolean;
    sample: string[];
  } | null;
  lastError: string | null;
  syncing?: boolean;
}

/** `/Users/paul/Documents/APP Test` reads as `Documents/APP Test` — the part Paul recognises. */
export function shortMacPath(path: string): string {
  const home = path.match(/^\/Users\/[^/]+\/(.+)$/);
  return home ? home[1] : path;
}

/** The one line that says where a project's files go. Shared by the picker and the thread. */
export function folderLine(status: LinkedFolderStatus): string {
  switch (status.kind) {
    case "linked":
      return `Folder on this Mac — runs on the server, files come back to ${status.macPath ? shortMacPath(status.macPath) : "this Mac"}`;
    case "other-mac":
      return `Linked to your other Mac${status.otherMacPath ? ` (${shortMacPath(status.otherMacPath)})` : ""} — this Mac shows the server copy`;
    case "server-only":
      return "Folder on the Zendo server — files stay on the server";
    case "local":
      return "On this Mac only — nothing leaves it";
    default:
      return "No project folder";
  }
}

const files = (n: number) => (n === 1 ? "1 file" : `${n} files`);

/** What the last sync did, or the honest fact that there hasn't been one. */
export function syncLine(status: LinkedFolderStatus): string | null {
  if (status.kind !== "linked") return null;
  if (status.syncBlocked) return status.syncBlocked;
  if (status.syncing) return "Syncing now…";
  if (status.lastError) return `Hasn't synced: ${status.lastError}`;
  const last = status.lastSync;
  if (!last)
    return "Hasn't synced yet. Zendo syncs when you open the thread, after each gate, and when a run finishes.";
  const when = new Date(last.at).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
  const parts: string[] = [];
  if (last.downloaded) parts.push(`${files(last.downloaded)} came back here`);
  if (last.uploaded) parts.push(`${files(last.uploaded)} went up`);
  if (last.movedAside)
    parts.push(
      `${files(last.movedAside)} the agent removed ${last.movedAside === 1 ? "is" : "are"} in “Zendo removed files”, not deleted`,
    );
  if (last.removedOnServer)
    parts.push(
      `${files(last.removedOnServer)} removed on the server at your say-so, with a copy kept aside there`,
    );
  // Neutral on purpose. A deferred file might be mid-save, held while
  // a run is going, or blocked by a link that will never clear on its
  // own, and "still changing" promised the first one every time.
  if (last.deferred)
    parts.push(
      `${files(last.deferred)} ${last.deferred === 1 ? "wasn't" : "weren't"} carried this time and ${last.deferred === 1 ? "waits" : "wait"} for the next sync`,
    );
  const skippedCount = last.skippedCount ?? last.skipped.length;
  if (skippedCount)
    parts.push(
      `${files(skippedCount)} skipped (${last.skipped
        .slice(0, 2)
        .map((s) => `${s.path}: ${skippedWord(s.reason)}`)
        .join("; ")}${skippedCount > 2 ? "; …" : ""})`,
    );
  // What needs Paul leads the line. A sync that stopped on conflicts,
  // or held a mass removal, must never read as "both folders already
  // matched" — that was the old line's worst habit, because the one
  // thing it left out was the thing waiting for him.
  const waiting: string[] = [];
  if (last.massRemoval)
    waiting.push(
      `${files(last.massRemoval.paths.length)} vanished from the server at once, and Zendo hasn't moved ${last.massRemoval.paths.length === 1 ? "it" : "any of them"} — that's your call below`,
    );
  if (last.conflicts.length)
    waiting.push(
      `stopped on ${files(last.conflicts.length)} that need${last.conflicts.length === 1 ? "s" : ""} your choice below`,
    );
  if (waiting.length)
    return `Waiting on you: ${waiting.join("; ")}.${
      parts.length ? ` The rest synced ${when} — ${parts.join("; ")}.` : ""
    }`;
  return parts.length
    ? `Synced ${when} — ${parts.join("; ")}.`
    : `Synced ${when} — both folders already matched.`;
}

/**
 * The header pill, and whether a banner has to back it up (build 66).
 *
 * Paul, on build 65's card above the composer: "the box takes up a
 * lot of room can we move the sync maybe up top? … the box is just
 * too big". So the everyday answer is a few words in the header —
 * "Synced 12:33 PM" — and everything else waits behind a click.
 * The one thing that must not get quieter in the move is a sync that
 * stopped for Paul: conflicts, a held mass removal, a missing folder
 * or a failure each carry a banner sentence here, and the thread
 * shows that banner under the header until the state clears. A small
 * pill alone would be easy to walk past, which is exactly how a
 * conflict would sit unanswered.
 */
export interface SyncAttention {
  /** "attention" is a choice waiting; "failed" is a sync that didn't happen. */
  tone: "attention" | "failed";
  /** What the banner under the header says, in full sentences. */
  banner: string;
  /** The banner's button. Choices get reviewed; failures get opened. */
  actionLabel: "Review" | "Open sync" | "Choose";
}

export interface SyncPillState {
  tone: "quiet" | "synced" | "syncing" | "attention" | "failed";
  /** A few words, because the header is shared with the title. */
  label: string;
  /** Files waiting on Paul, when a number says it faster than words. */
  count: number | null;
  /** Set whenever the banner has to show, syncing or not. */
  attention: SyncAttention | null;
}

export function syncPillState(
  status: LinkedFolderStatus,
  options?: { busy?: boolean; actionError?: string | null },
): SyncPillState {
  const attention = syncAttention(status, options?.actionError);
  if (status.kind === "server-only")
    return {
      tone: attention ? "failed" : "quiet",
      label: attention ? "Needs attention" : "Server only",
      count: null,
      attention,
    };
  if (status.kind === "other-mac")
    return {
      tone: attention ? "failed" : "quiet",
      label: attention ? "Needs attention" : "Other Mac",
      count: null,
      attention,
    };
  if (status.kind !== "linked")
    return { tone: "quiet", label: "Folder", count: null, attention: null };

  const last = status.lastSync;
  const count =
    (last?.conflicts.length ?? 0) + (last?.massRemoval?.paths.length ?? 0);
  // A sync in flight says so, even over an old conflict — the banner
  // underneath keeps the conflict in sight while it runs.
  if (options?.busy || status.syncing)
    return { tone: "syncing", label: "Syncing…", count: null, attention };
  if (attention)
    return {
      tone: attention.tone,
      label:
        attention.tone === "attention"
          ? "Needs attention"
          : status.macFolderMissing
            ? "Folder missing"
            : options?.actionError
              ? "Needs attention"
              : "Sync failed",
      count: attention.tone === "attention" && count ? count : null,
      attention,
    };
  if (!last)
    return { tone: "quiet", label: "Not synced yet", count: null, attention };
  const when = new Date(last.at).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
  return { tone: "synced", label: `Synced ${when}`, count: null, attention };
}

function syncAttention(
  status: LinkedFolderStatus,
  actionError?: string | null,
): SyncAttention | null {
  // The adopted /Volumes record outranks "folder missing": the folder
  // may well be back tomorrow, and the choice Paul needs to make is
  // the same either way.
  if (status.kind === "linked" && status.syncBlocked)
    return { tone: "attention", banner: status.syncBlocked, actionLabel: "Choose" };
  if (status.kind === "linked" && status.macFolderMissing)
    return {
      tone: "failed",
      banner: `${status.macPath ? shortMacPath(status.macPath) : "The linked folder"} isn't on this Mac any more, so this folder isn't syncing. Zendo won't recreate it behind your back.`,
      actionLabel: "Open sync",
    };
  // A fresh refusal outranks even an old conflict: a press that didn't do what it said, in the server's own words.
  // Build 64 shipped a card that read right while every sync was
  // refused; the banner is where a refusal lands now, not a popover
  // Paul has to think to open.
  if (actionError)
    return { tone: "failed", banner: actionError, actionLabel: "Open sync" };
  const last = status.kind === "linked" ? status.lastSync : null;
  const conflicts = last?.conflicts.length ?? 0;
  const vanished = last?.massRemoval?.paths.length ?? 0;
  if (conflicts || vanished)
    return {
      tone: "attention",
      banner:
        conflicts && vanished
          ? `${files(conflicts)} need${conflicts === 1 ? "s" : ""} your choice, and ${vanished} more vanished from the server at once. Zendo hasn't overwritten or moved any of them.`
          : conflicts
            ? `${files(conflicts)} need${conflicts === 1 ? "s" : ""} your choice. Zendo stopped on ${conflicts === 1 ? "it" : "them"} rather than overwrite anything.`
            : `${files(vanished)} vanished from the server at once. Zendo hasn't moved ${vanished === 1 ? "it" : "any of them"} — whether ${vanished === 1 ? "it was" : "they were"} meant to go is your call.`,
      actionLabel: "Review",
    };
  if (status.kind === "linked" && status.lastError)
    return {
      tone: "failed",
      banner: `This folder hasn't synced: ${status.lastError}`,
      actionLabel: "Open sync",
    };
  return null;
}

function skippedWord(reason: string): string {
  return (
    {
      "too-large": "over 50 MB",
      link: "a link, never followed",
      unreadable: "couldn't be read",
      "case-collision":
        "another name differs only by case or accents, or a file sits where the other side has a folder",
    }[reason] ?? reason
  );
}

/** A conflict as Paul's choice, with the two buttons named for what they do. */
export function conflictWords(conflict: SyncConflict): {
  sentence: string;
  mac: string;
  server: string;
} {
  switch (conflict.kind) {
    case "both-changed":
      return {
        sentence: `${conflict.path} changed in both places — you edited it here and the agent changed it on the server. Zendo stopped on this file rather than overwrite either of you.`,
        mac: "Keep mine (the server's copy is kept aside)",
        server: "Use the server's (mine is kept aside)",
      };
    case "first-sync-differs":
      return {
        sentence: `${conflict.path} is different here and on the server, and this is the first sync, so Zendo can't tell who changed it.`,
        mac: "Keep mine (the server's copy is kept aside)",
        server: "Use the server's (mine is kept aside)",
      };
    case "mac-deleted":
      return {
        sentence: `You deleted ${conflict.path} here. The server still has it, and Zendo won't delete the server's copy unless you say so.`,
        mac: "Delete it on the server too (a copy is kept aside there)",
        server: "Bring it back here",
      };
    case "server-deleted-mac-changed":
      return {
        sentence: `The agent removed ${conflict.path} on the server, but you'd edited it here, so Zendo kept it.`,
        mac: "Keep mine and send it back up",
        server: "Let it go (kept in “Zendo removed files”)",
      };
  }
}
