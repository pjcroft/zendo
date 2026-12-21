// Where this thread's files go, up top (build 66; the sync is 64's,
// the shape is new).
//
// Build 65 put this in a card above the composer, and once sync
// actually worked Paul said the obvious thing: "the box takes up a
// lot of room can we move the sync maybe up top? … the box is just
// too big". He marked the empty header space left of Oracle, so
// that's where the pill sits: a few words — "Synced 12:33 PM",
// "Syncing…", "Server only" — and the whole old card waits behind a
// click, folder, what moved, Sync now, server-only and all.
//
// One state doesn't get to be quiet. A conflict, a held mass removal,
// a missing folder or a failed sync turns the pill warning-coloured
// AND puts a one-line banner under the header with a Review button,
// because a small pill is easy to walk past and a conflict nobody
// notices is a folder that silently stops matching. The banner has
// no dismiss button on purpose: it goes away when the state clears,
// not when it's been waved at.
//
// The syncs themselves aren't this component's job alone: the provider
// owns the moments only it can see — the thread opening, and an
// ordinary turn finishing — plus the button for when Paul wants it
// now. The provider wraps the
// thread header so the pill can live inside it while the banner
// renders underneath, from the same record.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@cloudroom/shared-ui/button";
import { Icon } from "@cloudroom/shared-ui/icon";
import { Input } from "@cloudroom/shared-ui/input";
import { cn } from "@cloudroom/shared-ui/lib/utils";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@cloudroom/shared-ui/popover";
import { fetchWithAppSurface } from "@/lib/app-surface";
import {
  conflictWords,
  folderLine,
  syncLine,
  syncPillState,
  type LinkedFolderStatus,
  type SyncConflict,
} from "@/lib/linked-folder";
import { usePathPickerHost } from "@/hooks/useLocalPathPicker";
import { appToast } from "@/components/ui/app-toast";
import { allowGrantInThread, checkMountedDrive } from "@/components/dialogs/MountedDriveGuard";
import { sdk } from "@/lib/sdk";

export interface LinkedFolderViewProps {
  status: LinkedFolderStatus;
  busy?: boolean;
  onSync?: () => void;
  onResolve?: (conflict: SyncConflict, choice: "mac" | "server") => void;
  onResolveMany?: (conflicts: SyncConflict[], choice: "mac" | "server") => void;
  onMassRemoval?: (choice: "move-aside" | "restore") => void;
  onLink?: () => void;
  onServerOnly?: () => void;
  /** Shown when the native folder picker isn't available on this Mac. */
  pathEntry?: ReactNode;
  /** Why the last press didn't do what it said. Never swallowed: a
   *  refused sync that looks like nothing happening is how build 64
   *  shipped a card that read right while no file ever moved. */
  actionError?: string | null;
}

/**
 * Everything the old card said, inside the pill's popover. The
 * wording didn't change in the move — only the width did, so the
 * choice buttons wrap their labels now instead of running off the
 * edge of a popover.
 */
export function LinkedFolderDetails(props: LinkedFolderViewProps) {
  const { status } = props;
  if (status.kind === "none" || status.kind === "local") return null;
  const conflicts = status.lastSync?.conflicts ?? [];
  const differing = conflicts.filter((c) => c.kind === "first-sync-differs");
  const massRemoval = status.lastSync?.massRemoval ?? null;
  const line = syncLine(status);
  const choiceClass =
    "h-auto min-h-7 justify-start whitespace-normal px-2.5 py-1 text-left text-xs leading-snug";
  return (
    <div className="flex flex-col gap-2.5 px-4 py-3.5 text-[13px] leading-relaxed">
      <div className="flex min-w-0 items-center gap-2">
        <Icon
          name={status.kind === "linked" ? "FolderSync" : "Folder"}
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span className="min-w-0 text-sm font-medium text-foreground">
          Project folder
        </span>
        {status.kind === "linked" && !status.syncBlocked && props.onSync ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="ml-auto h-7 shrink-0 px-2.5 text-xs"
            disabled={props.busy || status.syncing}
            onClick={props.onSync}
          >
            {props.busy || status.syncing ? "Syncing…" : "Sync now"}
          </Button>
        ) : null}
      </div>

      <p className="font-medium text-foreground">{folderLine(status)}</p>

      {status.syncBlocked ? (
        <p className="text-muted-foreground">{status.syncBlocked}</p>
      ) : status.macFolderMissing ? (
        <p className="text-muted-foreground">
          That folder isn't on this Mac any more, so nothing syncs and Zendo
          won't recreate it behind your back. Put it back, or link a different
          folder.
        </p>
      ) : line ? (
        <p className="text-muted-foreground">{line}</p>
      ) : status.kind === "other-mac" ? (
        <p className="text-muted-foreground">
          The work still runs on the server and you're looking at the real
          thing. Link a folder here and this Mac gets its own copy too — each
          Mac's folder is its own, so neither can delete anything on the other.
        </p>
      ) : (
        <p className="text-muted-foreground">
          Nothing comes back to this Mac. Link a folder here if you'd rather
          open the result in Finder.
        </p>
      )}

      {(status.kind !== "linked" || status.syncBlocked) && props.onLink ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 self-start px-2.5 text-xs"
          disabled={props.busy}
          onClick={props.onLink}
        >
          Link a folder on this Mac
        </Button>
      ) : null}

      {props.actionError ? (
        <p role="alert" className="text-destructive-text">
          {props.actionError}
        </p>
      ) : null}

      {props.pathEntry}

      {massRemoval ? (
        <div className="flex flex-col gap-2 rounded-lg bg-surface-recessed p-3">
          <p>
            {massRemoval.paths.length} files that were in both folders aren't on
            the server any more — {massRemoval.paths.slice(0, 3).join(", ")}
            {massRemoval.paths.length > 3
              ? ` and ${massRemoval.paths.length - 3} more`
              : ""}
            . That could be the agent starting over, or a folder that went
            missing for a reason nobody chose, and Zendo can't tell which from
            here. So it hasn't moved any of them, and the rest of the folder
            synced as usual.
          </p>
          <div className="flex flex-col items-start gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className={choiceClass}
              disabled={props.busy}
              onClick={() => props.onMassRemoval?.("move-aside")}
            >
              They were meant to go — move them aside here (kept, not deleted)
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className={choiceClass}
              disabled={props.busy}
              onClick={() => props.onMassRemoval?.("restore")}
            >
              They weren't — keep mine and send them back up
            </Button>
          </div>
        </div>
      ) : null}

      {differing.length > 1 ? (
        <div className="flex flex-col gap-2 rounded-lg bg-surface-recessed p-3">
          <p>
            This is the first sync, and {differing.length} files are different
            here and on the server, so Zendo can't tell who changed them. Answer
            them one by one below if they aren't all the same story. If they are
            — the agent has been working since the folder was copied up — take
            the server's for all of them at once. Yours aren't lost either way:
            each one is kept aside in “Zendo removed files” before the server's
            lands.
          </p>
          <div className="flex flex-col items-start gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className={choiceClass}
              disabled={props.busy}
              onClick={() => props.onResolveMany?.(differing, "server")}
            >
              Use the server's for all {differing.length} that differ — mine
              kept aside
            </Button>
          </div>
        </div>
      ) : null}

      {conflicts.slice(0, 8).map((conflict) => {
        const words = conflictWords(conflict);
        return (
          <div
            key={conflict.path}
            className="flex flex-col gap-2 rounded-lg bg-surface-recessed p-3"
          >
            <p>{words.sentence}</p>
            <div className="flex flex-col items-start gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className={choiceClass}
                disabled={props.busy}
                onClick={() => props.onResolve?.(conflict, "mac")}
              >
                {words.mac}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className={choiceClass}
                disabled={props.busy}
                onClick={() => props.onResolve?.(conflict, "server")}
              >
                {words.server}
              </Button>
            </div>
          </div>
        );
      })}

      {conflicts.length > 8 ? (
        <p className="text-muted-foreground">
          And {conflicts.length - 8} more files like these. Answer a few and
          sync again, or keep this project on the server only if the two folders
          were never really the same project.
        </p>
      ) : null}

      {status.kind === "linked" && props.onServerOnly ? (
        <div className="border-t border-border pt-2.5">
          <button
            type="button"
            className="text-xs text-muted-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            onClick={props.onServerOnly}
          >
            Keep this project's files on the server only
          </button>
        </div>
      ) : null}
    </div>
  );
}

const PILL_TONE_CLASS = {
  quiet:
    "border-border bg-foreground/[0.04] text-muted-foreground hover:text-foreground",
  synced:
    "border-border bg-foreground/[0.04] text-muted-foreground hover:text-foreground",
  syncing:
    "border-border bg-foreground/[0.04] text-muted-foreground hover:text-foreground",
  // A choice waiting, or a sync that didn't happen, shouldn't read
  // like the quiet states at a glance. The banner does the loud work;
  // the pill still has to look wrong in the corner of an eye.
  attention:
    "border-warning/60 bg-warning/20 font-semibold text-warning-text hover:bg-warning/25 hover:text-warning-text data-[state=open]:bg-warning/25 data-[state=open]:text-warning-text",
  failed:
    "border-destructive/60 bg-destructive/15 font-semibold text-destructive-text hover:bg-destructive/20 hover:text-destructive-text data-[state=open]:bg-destructive/20 data-[state=open]:text-destructive-text",
} as const;

/** The header pill itself, with the details behind it. */
export function LinkedFolderPillView(
  allProps: LinkedFolderViewProps & {
    open: boolean;
    onOpenChange: (open: boolean) => void;
  },
) {
  const { open, onOpenChange, ...props } = allProps;
  const { status } = props;
  if (status.kind === "none" || status.kind === "local") return null;
  const pill = syncPillState(status, {
    busy: props.busy,
    actionError: props.actionError,
  });
  const icon =
    pill.tone === "syncing"
      ? "Spinner"
      : pill.tone === "attention" || pill.tone === "failed"
        ? "AlertTriangle"
        : pill.tone === "synced"
          ? "CircleCheck"
          : status.kind === "linked"
            ? "FolderSync"
            : "Folder";
  return (
    <>
      {/* The pill changes under Paul — Syncing… becomes Synced, or a
          conflict lands while he's reading. Say so to a screen reader
          too; the button's own label only speaks when it's focused. */}
      <span className="sr-only" aria-live="polite">
        {`Project folder sync: ${pill.label}${pill.count ? `, ${pill.count} files waiting` : ""}`}
      </span>
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-linked-folder-pill={pill.tone}
            className={cn(
              "h-7 shrink-0 gap-1.5 rounded-full border px-2.5 text-xs",
              PILL_TONE_CLASS[pill.tone],
            )}
            aria-label={`Project folder sync: ${pill.label}${pill.count ? `, ${pill.count} files waiting` : ""}. ${folderLine(status)}. Open sync details`}
          >
            <Icon
              name={icon}
              aria-hidden
              className={cn(
                "size-3.5 shrink-0",
                pill.tone === "syncing" && "animate-spin",
                pill.tone === "synced" && "text-success",
              )}
            />
            {/* Narrow pane: the title and Oracle/Receipt/Share need the
                room more than the words do. The icon (and the count,
                when files are waiting) stays, and the full state is
                still in the button's label and one click away. The
                header is the container, so a split pane counts, not
                just a small window. */}
            <span className="max-w-36 truncate @max-[38rem]/thread-header:hidden">
              {pill.label}
            </span>
            {pill.count ? (
              <span
                aria-hidden
                className="inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-foreground px-1 text-[11px] leading-none font-bold text-background"
              >
                {pill.count}
              </span>
            ) : null}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={6}
          mobileTitle="Project folder"
          aria-label="Project folder"
          className="w-[26rem] max-w-[calc(100vw-2rem)] p-0"
        >
          {/* Conflicts can stack eight deep; the popover scrolls
              rather than running off the bottom of the window. */}
          <div className="max-h-[min(38rem,calc(100dvh-5rem))] overflow-y-auto">
            <LinkedFolderDetails {...props} />
          </div>
        </PopoverContent>
      </Popover>
    </>
  );
}

/**
 * The banner under the header, and only ever for states that need
 * Paul. Ordinary syncs never render it — that's the whole point of
 * the move up top — so when it does appear, it means something.
 */
export function LinkedFolderBannerView(props: {
  status: LinkedFolderStatus;
  actionError?: string | null;
  onOpen: () => void;
}) {
  const { status } = props;
  if (status.kind === "none" || status.kind === "local") return null;
  const { attention } = syncPillState(status, {
    actionError: props.actionError,
  });
  if (!attention) return null;
  const failed = attention.tone === "failed";
  return (
    <div
      role="alert"
      data-linked-folder-banner={attention.tone}
      className={cn(
        "flex shrink-0 items-center gap-2.5 border-b px-4 py-2 text-[13px] leading-snug",
        failed
          ? "border-destructive/40 bg-destructive/20"
          : "border-warning/40 bg-warning/20",
      )}
    >
      <Icon
        name="AlertTriangle"
        aria-hidden
        className={cn(
          "size-4 shrink-0",
          failed ? "text-destructive-text" : "text-warning-text",
        )}
      />
      <p className="min-w-0 flex-1 text-foreground">
        <span className="font-semibold">Folder sync · </span>
        {attention.banner}
      </p>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className={cn(
          "h-7 shrink-0 px-2.5 text-xs font-semibold",
          failed ? "border-destructive/50" : "border-warning/50",
        )}
        onClick={props.onOpen}
      >
        {attention.actionLabel}
      </Button>
    </div>
  );
}

interface LinkedFolderContextValue extends LinkedFolderViewProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const LinkedFolderContext = createContext<LinkedFolderContextValue | null>(
  null,
);

/** The pill, for the thread header's actions. Renders nothing until
 *  the record is read, and nothing at all for local threads. */
export function LinkedFolderPill() {
  const value = useContext(LinkedFolderContext);
  if (!value) return null;
  return <LinkedFolderPillView {...value} />;
}

/**
 * Holds the linked-folder record for one thread and wraps its header:
 * the pill consumes it inside the header actions, and the banner
 * renders here, directly underneath. Children keep their identity
 * across polls, so the eight-second re-read re-renders the pill and
 * the banner, not the whole thread.
 */
export function LinkedFolderProvider(props: {
  threadId: string;
  /** The thread's own status, so a finished turn can trigger a sync. */
  threadStatus?: string;
  /** Cloud threads only, as the card was. Local threads don't even ask. */
  enabled?: boolean;
  children: ReactNode;
}) {
  // One tree shape whatever the state, so the header underneath never
  // remounts when the record arrives — or when a teleport turns a
  // cloud thread local and the pill simply goes away.
  const enabled = props.enabled !== false;
  const [status, setStatus] = useState<LinkedFolderStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [typing, setTyping] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const picker = usePathPickerHost();
  const base = `/api/v1/threads/${encodeURIComponent(props.threadId)}/linked-folder`;
  const opened = useRef<string | null>(null);
  const wasWorking = useRef(false);

  const call = useCallback(
    async (path: string, body?: unknown) => {
      const res = await fetchWithAppSurface(`${base}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (!res.ok) {
        // The server's own words where it sent any — a guard refusing
        // the route, a folder that isn't there — and the status where
        // it didn't. Returning null here is what made every refusal
        // look like a button that does nothing.
        const said = (await res.json().catch(() => null)) as {
          message?: unknown;
        } | null;
        throw new Error(
          typeof said?.message === "string" && said.message
            ? said.message
            : `Zendo's server on this Mac answered ${res.status}.`,
        );
      }
      return (await res.json()) as LinkedFolderStatus;
    },
    [base],
  );

  const sync = useCallback(
    async (
      resolutions?: Record<string, unknown>,
      massRemoval?: { token: string; choice: string },
    ) => {
      setBusy(true);
      setActionError(null);
      try {
        const next = await call("/sync", {
          ...(resolutions ? { resolutions } : {}),
          ...(massRemoval ? { massRemoval } : {}),
        });
        // A thread switch mid-sync must not land this thread's record
        // in the next thread's header.
        if (opened.current === base) setStatus(next);
      } catch (error) {
        if (opened.current === base)
          setActionError(
            `The sync didn't finish: ${error instanceof Error ? error.message : String(error)} Press Sync now to try again — Zendo checks both folders again before it carries anything, so a retry can't overwrite newer work.`,
          );
      } finally {
        setBusy(false);
      }
    },
    [call, base],
  );

  // Opening the thread syncs it. Paul coming back to APP Test after a
  // run he didn't watch is exactly when the folder should be current,
  // and "it syncs after gates" is no comfort if the Mac was asleep for
  // all of them.
  useEffect(() => {
    if (!enabled || opened.current === base) return;
    opened.current = base;
    // The header survives a thread switch when the next thread is
    // cached, so the last thread's pill, banner and open popover all
    // have to go before this thread's record arrives.
    setStatus(null);
    setActionError(null);
    setTyping(null);
    setOpen(false);
    wasWorking.current = false;
    void (async () => {
      const first = await call("").catch(() => null);
      if (!first || opened.current !== base) return;
      setStatus(first);
      if (first.kind === "linked" && !first.macFolderMissing) await sync();
    })();
  }, [call, sync, enabled, base]);

  // Gate syncs happen behind this component's back, so it re-reads
  // the record on a slow clock while the thread is open. The read is
  // a file on this Mac, not a trip to the server.
  const hasFolder =
    enabled &&
    status !== null &&
    status.kind !== "none" &&
    status.kind !== "local";
  useEffect(() => {
    if (!hasFolder) return;
    const timer = setInterval(() => {
      // A missed poll keeps the last real record standing; the next
      // one is eight seconds away.
      void call("")
        .then((next) => {
          if (opened.current === base) setStatus(next);
        })
        .catch(() => {});
    }, 8000);
    return () => clearInterval(timer);
  }, [call, hasFolder, base]);

  // An ordinary cloud turn finishing is a run finishing, as far as the
  // folder is concerned.
  useEffect(() => {
    const working =
      props.threadStatus !== undefined &&
      props.threadStatus !== "idle" &&
      props.threadStatus !== "error";
    if (wasWorking.current && !working && status?.kind === "linked")
      void sync();
    wasWorking.current = working;
  }, [props.threadStatus, status?.kind, sync]);

  const link = async (macPath: string) => {
    // This project already lives on the server, so a share under
    // /Volumes needs no project made for it — the grant goes straight
    // into this thread's boundary and nothing links.
    const decision = await checkMountedDrive(macPath, {
      serverFolder: "accept",
      grantLabel: "Allow the server grant in this thread",
      grantNote: "This project stays on the server. Zendo will allow the grant folder in this thread's boundary, and the agent works there directly.",
    });
    if (decision.action === "cancel") return;
    if (decision.action === "server-project") {
      // Another project's folder can't become this project's Mac copy.
      // Changing the thread's folder is the honest route, and it has
      // its own dialog with its own rules.
      setActionError(
        `That's ${decision.project.name}, a project that already lives on the Zendo server at ${decision.folder}. This thread can't link it as a Mac folder — use Change folder in the composer footer if you want this thread to work there. Nothing was changed.`,
      );
      return;
    }
    if (decision.action === "grant") {
      setBusy(true);
      setActionError(null);
      try {
        const allowed = await allowGrantInThread(props.threadId, decision.match.folder);
        setTyping(null);
        appToast.message(allowed.note, { duration: 15_000 });
      } catch (error) {
        setActionError(error instanceof Error ? error.message : "The grant couldn't be allowed in this thread, so nothing was changed.");
      } finally {
        setBusy(false);
      }
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      setStatus(await call("/link", { macPath }));
      setTyping(null);
    } catch (error) {
      setActionError(
        `Zendo couldn't link that folder: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      setBusy(false);
    }
  };

  const value: LinkedFolderContextValue | null =
    !enabled || !status
      ? null
      : {
          status,
          busy,
          actionError,
          open,
          onOpenChange: setOpen,
          onSync: () => void sync(),
          onResolve: (conflict, choice) =>
            void sync({
              [conflict.path]: {
                choice,
                macHash: conflict.macHash,
                serverHash: conflict.serverHash,
              },
            }),
          onResolveMany: (many, choice) =>
            void sync(
              Object.fromEntries(
                many.map((conflict) => [
                  conflict.path,
                  {
                    choice,
                    macHash: conflict.macHash,
                    serverHash: conflict.serverHash,
                  },
                ]),
              ),
            ),
          onMassRemoval: (choice) => {
            const held = status.lastSync?.massRemoval;
            if (held) void sync(undefined, { token: held.token, choice });
          },
          onServerOnly: () => {
            setActionError(null);
            void call("/server-only", {})
              .then(setStatus)
              .catch((error: unknown) =>
                setActionError(
                  `Zendo couldn't change where the files live: ${error instanceof Error ? error.message : String(error)}`,
                ),
              );
          },
          onLink: async () => {
            if (
              picker.canUseNativeFolderPicker &&
              picker.hostId &&
              picker.clientHostId
            ) {
              try {
                const { path } = await sdk.hosts.pickFolder({
                  hostId: picker.hostId,
                  clientHostId: picker.clientHostId,
                });
                if (path) await link(path);
                return;
              } catch {
                // Fall through to typing it, rather than a dead button.
              }
            }
            setTyping("");
            // The native picker may have taken the popover down with it; the
            // box to type in has to be somewhere Paul can see it.
            setOpen(true);
          },
          pathEntry:
            typing !== null ? (
              <div className="flex items-center gap-1.5">
                <Input
                  aria-label="Folder on this Mac"
                  placeholder="/Users/you/Documents/My App"
                  value={typing}
                  onChange={(e) => setTyping(e.target.value)}
                  className="h-7 text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  disabled={!typing.trim() || busy}
                  onClick={() => void link(typing.trim())}
                >
                  Link it
                </Button>
              </div>
            ) : undefined,
        };

  return (
    <LinkedFolderContext value={value}>
      {props.children}
      {enabled && status ? (
        <LinkedFolderBannerView
          status={status}
          actionError={actionError}
          onOpen={() => setOpen(true)}
        />
      ) : null}
    </LinkedFolderContext>
  );
}
