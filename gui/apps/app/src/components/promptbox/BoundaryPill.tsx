// A server thread's edit boundary, in the composer footer where the permission picker sits
// disabled for cloud threads. The Core enforces it with Landlock (core/src/boundary.rs), so
// this pill is a window onto the Core's record rather than a setting this Mac keeps: both Macs
// read the same boundary, and a pill that disagreed with the kernel would be worse than none.
//
// There's no prompt when an agent hits the edge. The command guard refuses with a reason that
// names this pill, and a write the kernel refuses comes back as a plain permission error, so
// the agent asks in chat and the user decides here. A fake approval prompt that timed out into
// running the command would be worse than either.
//
// Build 79: the browser opens on the server's project folders, named by the Core's registry.
// The widen Paul actually needed on 2026-12-22 — a thread in one project, its work in a
// sibling project he'd just created — took a raw /code browse to reach, and in the event
// neither he nor the agent found it: the agent guessed its limits were frozen at session
// start and prescribed a new thread. They weren't; the grant machinery already restarted the
// agent under the new ruleset before its next turn. What was missing was the project, named
// as a project, one click from the pill.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Icon } from "@cloudroom/shared-ui/icon";
import { cn } from "@cloudroom/shared-ui/lib/utils";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@cloudroom/shared-ui/popover";
import { fetchWithAppSurface } from "@/lib/app-surface";

export type BoundaryMode = "project" | "custom" | "full";
export interface ThreadBoundary {
  mode: BoundaryMode;
  folders: string[];
}
interface Grant {
  id: string;
  device: string;
  slug: string;
  folder: string;
  mode: string;
  target: string;
}
interface ProjectFolder {
  name: string;
  path: string;
}
interface BoundaryReport {
  boundary: ThreadBoundary;
  workspace: string | null;
  scratch: string;
  enforced: boolean;
  unenforced_reason: string | null;
  running: boolean;
  busy: boolean;
  grants?: Grant[];
  /** The server's project folders, from the Core's registry (build 79). An older Core sends none. */
  projects?: ProjectFolder[];
  /** From the Core after the change, never inferred here. An older Core sends none of them. */
  pending?: boolean;
  releasing?: boolean;
  resumable?: boolean;
  turn_running?: boolean;
  skipped_folders?: string[];
  workspace_shape?: "root" | "chat" | "project" | null;
  workspace_id?: string | null;
}

/** What a boundary change actually did, in the Core's own terms. This used to say the agent
 *  restarted whenever it had been running before the click, while the Core's ordinary sleep
 *  could sit behind a queue and background jobs indefinitely — a thread narrowed mid-turn
 *  kept its old access and the pill said otherwise. */
export function boundaryChangeNote(report: BoundaryReport): string {
  if (report.releasing) {
    return "Saved. The agent is restarting now, and anything queued runs afterwards under the new boundary. Background tasks may have stopped.";
  }
  if (report.pending && report.resumable === false) {
    return "Saved, but this agent can't restart safely yet, so it keeps its old boundary until it can.";
  }
  if (report.pending && report.turn_running) {
    return "Saved. The turn in flight finishes under the old boundary, then the agent restarts before anything queued runs. Background tasks may stop.";
  }
  if (report.pending) {
    return "Saved. The agent restarts under the new boundary before your next message runs. Background tasks may stop.";
  }
  return report.running
    ? "Saved."
    : "Saved. The next start uses the new boundary.";
}

async function readJson(response: Response) {
  const body = (await response.json().catch(() => null)) as {
    message?: string;
    error?: string;
  } | null;
  if (!response.ok) {
    throw new Error(
      body?.message ?? body?.error ?? "The server didn't answer that.",
    );
  }
  return body;
}

export function boundaryLabel(
  boundary: ThreadBoundary,
  shape?: BoundaryReport["workspace_shape"],
): string {
  if (boundary.mode === "full") return "Full access";
  // Build 70: "Project only" was the lie Paul found. An older folderless
  // thread's workspace is /code itself, so its boundary really does cover
  // every project and grant under there; a new chat covers only its own
  // directory. The Core names the shape, because a path can't prove it.
  if (shape === "root") return "All of /code";
  if (shape === "chat")
    return boundary.folders.length ? `This chat +${boundary.folders.length}` : "This chat only";
  if (!boundary.folders.length) return "Project only";
  return `Project +${boundary.folders.length}`;
}

function boundaryModes(shape: BoundaryReport["workspace_shape"], workspace: string | null) {
  if (shape === "root")
    return [
      { mode: "project" as const, label: "All of /code", note: `This older thread runs in ${workspace ?? "/code"}, the folder holding every project and grant, so this boundary can write to all of them. Add a folder to narrow it to one project.` },
      { mode: "custom" as const, label: "All of /code plus folders", note: "The same broad /code boundary, plus folders you allow below." },
      { mode: "full" as const, label: "Full access", note: "No boundary. The command guard still stops destructive commands." },
    ];
  if (shape === "chat")
    return [
      { mode: "project" as const, label: "This chat only", note: `Writes stay in this chat's own folder${workspace ? ` (${workspace})` : ""}, scratch and caches. Other projects and NAS grants are read-only.` },
      { mode: "custom" as const, label: "This chat plus folders", note: "The same, plus the folders you allow below." },
      { mode: "full" as const, label: "Full access", note: "No boundary. The command guard still stops destructive commands." },
    ];
  return MODES;
}

const MODES: { mode: BoundaryMode; label: string; note: string }[] = [
  {
    mode: "project",
    label: "Project only",
    note: "Writes stay in the project folder, scratch and caches. NAS grants are read-only.",
  },
  {
    mode: "custom",
    label: "Project plus folders",
    note: "The same, plus the folders you add below.",
  },
  {
    mode: "full",
    label: "Full access",
    note: "No boundary. The command guard still stops destructive commands.",
  },
];

/** The projects section's heading, as one literal: it is also build 79's
 *  bundle marker, and a marker split by JSX layout would fail good builds. */
const PROJECTS_HEADING = "Projects on this server";

function FolderBrowser({
  threadId,
  grants,
  projects,
  onPick,
  onClose,
}: {
  threadId: string;
  grants: Grant[];
  projects: ProjectFolder[];
  onPick: (path: string) => void;
  onClose: () => void;
}) {
  const [path, setPath] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const listing = useQuery({
    queryKey: ["boundary-folders", threadId, path],
    enabled: path !== null,
    queryFn: async ({ signal }) =>
      (await readJson(
        await fetchWithAppSurface(
          `/api/v1/cloudroom/threads/${encodeURIComponent(threadId)}/boundary/folders?path=${encodeURIComponent(path ?? "")}`,
          { signal },
        ),
      )) as unknown as { path: string; folders: string[] },
  });
  // Projects first (build 79): the widen a thread usually needs mid-job is
  // a sibling project's folder, and until now finding one meant browsing
  // the raw root — grants, chat folders and sync sidecars included — by
  // folder name. The Core's registry names them, so one click adds one.
  // Grants next, because a share is the other usual need, and its top is
  // rarely the right thing to grant — the browser opens there so a subfolder is one click away.
  const roots = [...new Map(grants.map((g) => [g.target, g])).values()];
  if (path === null) {
    return (
      <div className="space-y-1">
        <p className="px-1 pb-1 text-xs text-muted-foreground">
          {projects.length
            ? "Projects and NAS grants, then anywhere else under /code."
            : "NAS grants, then anywhere else under /code."}
        </p>
        <div className="max-h-56 space-y-0.5 overflow-y-auto">
          {projects.length ? (
            <>
              <p className="px-2 pt-1 text-xs font-medium text-muted-foreground">
                {PROJECTS_HEADING}
              </p>
              {projects.map((project) => (
                <button
                  key={project.path}
                  type="button"
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                  onClick={() => onPick(project.path)}
                >
                  <Icon
                    name="Folder"
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1 truncate">{project.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    Add
                  </span>
                </button>
              ))}
            </>
          ) : null}
          {roots.map((grant) => (
            <button
              key={grant.target}
              type="button"
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
              onClick={() => setPath(grant.target)}
            >
              <Icon
                name="Folder"
                className="size-4 shrink-0 text-muted-foreground"
                aria-hidden
              />
              <span className="min-w-0 flex-1 truncate">
                {grant.device} / {grant.slug}
                {grant.folder && grant.folder !== "/"
                  ? ` / ${grant.folder}`
                  : ""}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {grant.mode}
              </span>
            </button>
          ))}
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
            onClick={() => setPath("/code")}
          >
            <Icon
              name="Folder"
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden
            />
            <span className="truncate">/code</span>
          </button>
        </div>
        <form
          className="flex gap-1 pt-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (typed.trim().startsWith("/"))
              onPick(typed.trim().replace(/\/+$/, ""));
          }}
        >
          <input
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            placeholder="/absolute/path"
            aria-label="Folder path"
            className="h-7 min-w-0 flex-1 rounded-md border border-border bg-transparent px-2 text-sm"
          />
          <button
            type="submit"
            className="h-7 shrink-0 rounded-md border border-border px-2 text-sm"
          >
            Add
          </button>
        </form>
        <button
          type="button"
          className="px-1 pt-1 text-xs text-muted-foreground underline"
          onClick={onClose}
        >
          Back
        </button>
      </div>
    );
  }
  const parent = path.replace(/\/[^/]+$/, "") || "/";
  return (
    <div className="space-y-1">
      <p className="truncate px-1 text-xs text-muted-foreground" title={path}>
        {path}
      </p>
      <div className="max-h-56 space-y-0.5 overflow-y-auto">
        {listing.isLoading ? (
          <p className="px-2 py-1.5 text-sm text-muted-foreground">Reading…</p>
        ) : listing.isError ? (
          <p className="px-2 py-1.5 text-sm text-muted-foreground">
            {(listing.error as Error).message}
          </p>
        ) : !listing.data?.folders.length ? (
          <p className="px-2 py-1.5 text-sm text-muted-foreground">
            No folders in here.
          </p>
        ) : (
          listing.data.folders.map((name) => (
            <button
              key={name}
              type="button"
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
              onClick={() => setPath(`${path.replace(/\/$/, "")}/${name}`)}
            >
              <Icon
                name="Folder"
                className="size-4 shrink-0 text-muted-foreground"
                aria-hidden
              />
              <span className="truncate">{name}</span>
            </button>
          ))
        )}
      </div>
      <div className="flex items-center gap-2 pt-1">
        <button
          type="button"
          className="h-7 rounded-md bg-primary px-2.5 text-sm text-primary-foreground disabled:opacity-50"
          disabled={path.split("/").filter(Boolean).length < 2}
          onClick={() => onPick(path)}
        >
          Add this folder
        </button>
        <button
          type="button"
          className="text-xs text-muted-foreground underline"
          onClick={() =>
            parent === "/" || (parent === "/code" && path === "/code")
              ? setPath(null)
              : setPath(parent)
          }
        >
          Up
        </button>
        <button
          type="button"
          className="text-xs text-muted-foreground underline"
          onClick={() => setPath(null)}
        >
          Grants
        </button>
      </div>
    </div>
  );
}

export function BoundaryPill({
  threadId,
  disabled = false,
}: {
  threadId: string;
  disabled?: boolean;
}) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const query = useQuery<BoundaryReport | null>({
    queryKey: ["thread-boundary", threadId],
    // Null isn't an answer worth keeping. The GUI server returns it
    // while a thread has no session yet (and while its sandbox sleeps),
    // and a brand-new thread mounts this pill during provisioning, so
    // caching that null for 15 seconds with nothing to invalidate it
    // left Paul's new thread with no pill at all for the whole sitting
    // (2026-12-20) — exactly when he wanted "Allow another folder…",
    // which lives only in here. Keep asking on the same 1.5s beat the
    // cloud thread state polls on until a real boundary lands; a real
    // one keeps its 15 seconds, and a failed request backs off rather
    // than hammering a server that's already not answering.
    staleTime: (current) => (current.state.data ? 15_000 : 0),
    refetchInterval: (current) =>
      current.state.data
        ? false
        : current.state.status === "error"
          ? 15_000
          : 1_500,
    queryFn: async ({ signal }) =>
      (await readJson(
        await fetchWithAppSurface(
          `/api/v1/cloudroom/threads/${encodeURIComponent(threadId)}/boundary`,
          { signal },
        ),
      )) as unknown as BoundaryReport | null,
  });
  const change = useMutation({
    mutationFn: async (boundary: ThreadBoundary) =>
      (await readJson(
        await fetchWithAppSurface(
          `/api/v1/cloudroom/threads/${encodeURIComponent(threadId)}/boundary`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(boundary),
          },
        ),
      )) as unknown as BoundaryReport,
    onSuccess: (report) => {
      client.setQueryData(
        ["thread-boundary", threadId],
        (previous: BoundaryReport | null) => ({
          ...report,
          grants: previous?.grants ?? report.grants,
          projects: previous?.projects ?? report.projects,
        }),
      );
      setNote(boundaryChangeNote(report));
    },
    onError: (error) => setNote((error as Error).message),
  });

  const report = query.data;
  // The spot never sits empty. An empty footer reads as "this thread
  // has no boundary control", which sent Paul hunting for a pill that
  // wasn't there; waiting and couldn't-read are both sayable in the
  // same quiet pill shape, and the polling above swaps the real
  // boundary in without his switching away and back.
  if (!report) {
    if (query.isError) {
      return (
        <button
          type="button"
          disabled={disabled}
          title={`${(query.error as Error).message} Click to try again.`}
          className="flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-xs text-destructive hover:bg-accent disabled:opacity-50"
          onClick={() => void query.refetch()}
        >
          <Icon name="Lock" className="size-3.5" aria-hidden />
          Couldn't read boundary
        </button>
      );
    }
    return (
      <span
        title="Waiting for the server to report this thread's boundary."
        className="flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-xs text-muted-foreground"
      >
        <Icon name="Lock" className="size-3.5" aria-hidden />
        Boundary…
      </span>
    );
  }
  const { boundary } = report;
  const apply = (next: ThreadBoundary) => {
    setBrowsing(false);
    change.mutate(next);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setBrowsing(false);
          setNote(null);
        } else {
          void query.refetch();
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          title={
            boundary.mode === "full"
              ? "This thread can write anywhere the agent account can. Click to bound it."
              : report.enforced
                ? "Where this thread's agent may write, enforced by the kernel. Reads stay open."
                : "This thread has a boundary, but nothing is enforcing it. Click for why."
          }
          className={cn(
            "flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50",
            boundary.mode !== "full" && !report.enforced && "text-destructive",
          )}
        >
          <Icon
            name={boundary.mode === "full" ? "FolderOpen" : "Lock"}
            className="size-3.5"
            aria-hidden
          />
          {boundaryLabel(boundary, report.workspace_shape)}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-3">
        {browsing ? (
          <FolderBrowser
            threadId={threadId}
            grants={report.grants ?? []}
            projects={report.projects ?? []}
            onClose={() => setBrowsing(false)}
            onPick={(path) =>
              apply({
                mode: "custom",
                folders: [...new Set([...boundary.folders, path])],
              })
            }
          />
        ) : (
          <div className="space-y-2">
            <div>
              <p className="text-sm font-medium">Where this thread can write</p>
              <p className="text-xs text-muted-foreground">
                Reading stays open everywhere. The server's kernel refuses
                writes outside the boundary, whatever tool the agent uses.
              </p>
            </div>
            {report.unenforced_reason ? (
              <p className="rounded-md border border-destructive/40 px-2 py-1.5 text-xs text-destructive">
                {report.unenforced_reason}
              </p>
            ) : null}
            {report.skipped_folders?.length ? (
              <div className="rounded-md border border-border px-2 py-1.5 text-xs text-muted-foreground">
                <p>
                  Granted, but not in this agent's boundary —{" "}
                  {report.skipped_folders.length === 1 ? "it wasn't" : "they weren't"}{" "}
                  there when the agent started, which usually means the NAS wasn't mounted.
                  Restarting the agent picks {report.skipped_folders.length === 1 ? "it" : "them"} up.
                </p>
                {report.skipped_folders.map((folder) => (
                  <p key={folder} className="truncate" title={folder}>{folder}</p>
                ))}
              </div>
            ) : null}
            <div className="space-y-0.5">
              {boundaryModes(report.workspace_shape, report.workspace).map(({ mode, label, note: modeNote }) => (
                <button
                  key={mode}
                  type="button"
                  disabled={change.isPending}
                  className={cn(
                    "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent",
                    boundary.mode === mode && "bg-accent",
                  )}
                  onClick={() =>
                    boundary.mode !== mode &&
                    apply({
                      mode,
                      folders: mode === "custom" ? boundary.folders : [],
                    })
                  }
                >
                  <Icon
                    name="Check"
                    className={cn(
                      "mt-0.5 size-4 shrink-0",
                      boundary.mode !== mode && "opacity-0",
                    )}
                    aria-hidden
                  />
                  <span className="min-w-0">
                    <span className="block text-sm">{label}</span>
                    <span className="block text-xs text-muted-foreground">
                      {modeNote}
                    </span>
                  </span>
                </button>
              ))}
            </div>
            {boundary.mode !== "full" ? (
              <div className="space-y-1 border-t border-border pt-2">
                <p
                  className="truncate px-1 text-xs text-muted-foreground"
                  title={report.workspace ?? undefined}
                >
                  {report.workspace_shape === "root" ? "Older thread in" : report.workspace_shape === "chat" ? "This chat" : "Project"}: {report.workspace ?? "—"}
                </p>
                {boundary.folders.map((folder) => (
                  <div
                    key={folder}
                    className="flex items-center gap-2 px-1 text-sm"
                  >
                    <Icon
                      name="Folder"
                      className="size-4 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 truncate" title={folder}>
                      {folder}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${folder}`}
                      className="shrink-0 text-muted-foreground hover:text-foreground"
                      onClick={() => {
                        const folders = boundary.folders.filter(
                          (f) => f !== folder,
                        );
                        apply({
                          mode: folders.length ? "custom" : "project",
                          folders,
                        });
                      }}
                    >
                      <Icon name="X" className="size-3.5" aria-hidden />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="px-1 pt-0.5 text-sm text-foreground underline underline-offset-2"
                  onClick={() => setBrowsing(true)}
                >
                  Allow another folder…
                </button>
                <p className="px-1 text-xs text-muted-foreground">
                  Scratch and caches are always writable. Recursive deletes on a
                  NAS grant still need your OK in chat, even in a folder you've
                  added.
                </p>
              </div>
            ) : null}
            {note ? (
              <p className="px-1 text-xs text-muted-foreground">{note}</p>
            ) : null}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
