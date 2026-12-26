// The sync pill in a thread window (build 66). The pill, banner and
// popover are the real components on the real Gothic tokens; the
// window around them is a stage that follows Paul's build-65
// screenshot (sidebar, header actions, timeline, composer), because
// a live thread needs a server and the question here is only whether
// the pill sits right and a conflict can't be walked past.
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@cloudroom/shared-ui/button";
import { Icon } from "@cloudroom/shared-ui/icon";
import { cn } from "@cloudroom/shared-ui/lib/utils";
import type { LinkedFolderStatus } from "@/lib/linked-folder";
import { gothicNoirThemeCss } from "@/lib/themes/gothic-noir";
import { clearAppThemePreview, previewAppThemeCss } from "@/lib/themes";
import { RoomLogo } from "@/components/ui/cloudroom-logo";
import {
  LinkedFolderBannerView,
  LinkedFolderPillView,
} from "./LinkedFolderNotice";

export default {
  title: "thread/Folder sync pill",
};

const synced: LinkedFolderStatus = {
  kind: "linked",
  projectId: "test",
  macPath: "/Users/paulcroft/Documents/test",
  serverPath: "/code/test",
  otherMacPath: null,
  macFolderMissing: false,
  lastError: null,
  lastSync: {
    at: "2026-12-19T12:33:00",
    downloaded: 2,
    uploaded: 0,
    movedAside: 0,
    removedOnServer: 0,
    deferred: 0,
    conflicts: [],
    massRemoval: null,
    skipped: [],
    skippedCount: 0,
    removedTo: null,
    firstSync: false,
    sample: ["index.html", "styles.css"],
  },
};

const conflicted: LinkedFolderStatus = {
  ...synced,
  lastSync: {
    ...synced.lastSync!,
    downloaded: 1,
    conflicts: [
      {
        path: "index.html",
        kind: "both-changed",
        macHash: "a",
        serverHash: "b",
      },
      {
        path: "styles.css",
        kind: "both-changed",
        macHash: "c",
        serverHash: "d",
      },
    ],
  },
};

function SidebarRow(props: {
  children: ReactNode;
  active?: boolean;
  muted?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-2 truncate rounded-md px-2 py-1 text-[13px]",
        props.active
          ? "bg-sidebar-accent text-foreground"
          : props.muted
            ? "text-muted-foreground"
            : "text-foreground/85",
      )}
    >
      {props.children}
    </div>
  );
}

function WindowStage(props: {
  status: LinkedFolderStatus;
  busy?: boolean;
  actionError?: string | null;
  initiallyOpen?: boolean;
  /** The main pane alone, for the narrow split-pane check. */
  paneOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // Open after the window has laid out, the way a click would — a
  // popover that's open on the very first paint has no trigger to
  // anchor to yet.
  useEffect(() => {
    if (!props.initiallyOpen) return;
    const timer = setTimeout(() => setOpen(true), 250);
    return () => clearTimeout(timer);
  }, [props.initiallyOpen]);
  useEffect(() => {
    previewAppThemeCss(gothicNoirThemeCss);
    return clearAppThemePreview;
  }, []);
  const view = {
    status: props.status,
    busy: props.busy,
    actionError: props.actionError,
    onSync: () => {},
    onResolve: () => {},
    onResolveMany: () => {},
    onMassRemoval: () => {},
    onLink: () => {},
    onServerOnly: () => {},
  };
  return (
    <div className="flex h-screen overflow-hidden bg-background text-foreground">
      {!props.paneOnly ? (
        <aside className="flex w-[248px] shrink-0 flex-col gap-0.5 border-r border-sidebar-border bg-sidebar px-3 py-3">
          <div className="mb-4 flex gap-2 px-1">
            {["#4a4a4a", "#4a4a4a", "#4a4a4a"].map((color, n) => (
              <span
                key={n}
                className="size-3 rounded-full"
                style={{ background: color }}
              />
            ))}
          </div>
          <SidebarRow>
            <Icon name="MessageSquarePlus" className="size-4" /> New thread
            <span className="ml-auto text-xs text-muted-foreground">⌘N</span>
          </SidebarRow>
          <SidebarRow>
            <Icon name="Search" className="size-4" /> Search threads
            <span className="ml-auto text-xs text-muted-foreground">⌘K</span>
          </SidebarRow>
          <SidebarRow>
            <Icon name="Toolbox" className="size-4" /> Plugins
          </SidebarRow>
          <SidebarRow>
            <Icon name="Zap" className="size-4" /> Skills
          </SidebarRow>
          <div className="mt-5 px-2 pb-1 text-xs text-muted-foreground">
            Pinned
          </div>
          <SidebarRow>☁&ensp;Main Chat Thread</SidebarRow>
          <SidebarRow>☁&ensp;PPNA Dashboards</SidebarRow>
          <div className="mt-4 px-2 pb-1 text-xs text-muted-foreground">
            test
          </div>
          <SidebarRow active>
            <span className="truncate">
              ☁&ensp;can you build a single landing pag…
            </span>
          </SidebarRow>
          <div className="mt-4 px-2 pb-1 text-xs text-muted-foreground">
            Threads
          </div>
          <SidebarRow>☁&ensp;Logistics app/dashboard</SidebarRow>
          <SidebarRow>☁&ensp;Everest</SidebarRow>
          <SidebarRow>☁&ensp;Safety email to Eaton SC</SidebarRow>
          <div className="mt-auto flex items-center justify-between px-2 text-[13px] text-muted-foreground">
            <span>Agent browser</span>
            <span className="rounded-md border border-sidebar-border px-2 py-0.5 text-xs">
              Server&ensp;Mac
            </span>
          </div>
        </aside>
      ) : null}

      <main className="flex min-w-0 flex-1 flex-col">
        {/* The real header's shape: title left, the name in the middle
            when there's room, actions right — pill first, in the space
            Paul marked left of Oracle. */}
        <header className="@container/thread-header relative h-12 shrink-0 bg-surface-scrim px-4 select-none">
          <div className="relative flex h-12 items-center gap-1 md:gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <p className="min-w-0 truncate text-xs font-normal text-foreground/70">
                can you build a single landing page talking about american
                bourbon
              </p>
              <Icon
                name="MoreHorizontal"
                className="size-4 shrink-0 text-muted-foreground"
              />
            </div>
            {!props.paneOnly ? (
              <div className="pointer-events-none flex shrink-0 items-center gap-2 px-3 text-base leading-none font-semibold tracking-[-0.035em]">
                <RoomLogo className="size-[1.125rem] rounded-[22%]" />
                <span>Zendo</span>
              </div>
            ) : null}
            <div className="flex flex-1 shrink-0 items-center justify-end gap-1">
              <div className="flex items-center gap-1">
                <LinkedFolderPillView
                  {...view}
                  open={open}
                  onOpenChange={setOpen}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="shrink-0 text-muted-foreground hover:text-foreground"
                >
                  <Icon name="Eye" />
                  Oracle
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
                >
                  <Icon name="FileText" className="size-3.5" />
                  Receipt
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
                >
                  <Icon name="Link" className="size-3.5" />
                  Share
                </Button>
              </div>
              <Icon
                name="PanelLeft"
                className="ml-1 size-4 text-muted-foreground"
              />
            </div>
          </div>
        </header>

        <LinkedFolderBannerView
          status={props.status}
          actionError={props.actionError}
          onOpen={() => setOpen(true)}
        />

        <div className="min-h-0 flex-1 overflow-hidden px-8 py-5">
          <div className="mx-auto flex max-w-[760px] flex-col gap-4 text-[15px] leading-relaxed">
            <div className="self-end rounded-xl bg-user-bubble px-4 py-2.5">
              beginners
            </div>
            <div className="flex items-center gap-3 text-[11px] tracking-wider text-muted-foreground">
              NEW <span className="h-px flex-1 bg-border" />
            </div>
            <p className="text-sm text-muted-foreground">Worked for 48s</p>
            <p>
              Retuned for beginners. Changes in{" "}
              <span className="underline underline-offset-2">index.html</span>:
            </p>
            <ul className="list-disc space-y-1.5 pl-6">
              <li>
                Hero lede now explains bourbon in one plain sentence for
                first-timers.
              </li>
              <li>
                New “Bottle-label cheat sheet” section defines straight, small
                batch, cask strength, single barrel, proof, and wheated.
              </li>
              <li>Added Glossary to the nav and renumbered the sections.</li>
            </ul>
            <p>
              Styles unchanged — the new section reuses the existing card grid.
              Verified the glossary renders correctly in Chrome; no commit made.
            </p>
          </div>
        </div>

        <div className="shrink-0 px-8 pb-3">
          <div className="mx-auto max-w-[760px]">
            <div className="rounded-xl bg-composer px-4 pt-3.5 pb-2.5 shadow-message">
              <p className="text-[15px] text-muted-foreground">
                Ask Zendo&ensp;
                <span className="text-subtle-foreground">
                  @ to tag an Agent
                </span>
              </p>
              <div className="mt-5 flex items-center gap-3 text-[13px] text-muted-foreground">
                <span className="text-lg leading-none">+</span>
                <span className="inline-block size-2.5 bg-yellow-300" />
                <span>opencode/hy4-Flash-Free</span>
                <Icon name="ChevronDown" className="size-3.5" />
                <span className="ml-auto flex size-8 items-center justify-center rounded-full bg-foreground/15 text-foreground">
                  ↑
                </span>
              </div>
            </div>
            <div className="flex items-center gap-4 px-2 pt-2 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <Icon name="Folder" className="size-3.5" /> test
              </span>
              <span>☁ Cloud</span>
              <span>No Git repository</span>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

/** The everyday state: a few words up top, nothing above the composer. */
export function Synced() {
  return <WindowStage status={synced} />;
}

/** One click: the whole old card, in the popover. */
export function DetailsOpen() {
  return <WindowStage status={synced} initiallyOpen />;
}

/** A conflict doesn't get to be quiet. */
export function NeedsAttention() {
  return <WindowStage status={conflicted} />;
}

/** Review, from the banner: the choices, named for what they do. */
export function ConflictChoices() {
  return <WindowStage status={conflicted} initiallyOpen />;
}

export function SyncFailed() {
  return (
    <WindowStage
      status={{
        ...synced,
        lastSync: null,
        lastError: "The server didn't answer.",
      }}
    />
  );
}

/** A narrow split pane: the pill keeps its icon and count, drops its words. */
export function NarrowPane() {
  return <WindowStage status={conflicted} paneOnly />;
}
