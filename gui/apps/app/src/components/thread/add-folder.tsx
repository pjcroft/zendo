// Add or change a folder, as Paul approved the first half in build 70
// and asked for the rest on 2026-12-20 ("cant add additional folder or
// change the folder either"). The + menu and the folder chip in the
// composer footer both open one dialog, and that dialog does the whole
// job rather than sending him through a wizard. A thread with a folder
// gets the same three choices a folderless one does; what changes is
// the honesty around them — the old folder and its files stay put, its
// link stays with the project, and the boundary follows the thread.
//
// The choices are the real homes a thread can get, and the /Volumes
// guard feeds this same dialog rather than standing beside it: a share
// Paul picks as a Mac folder comes back here as the server grant that
// already holds those files, with the add-or-change rules of this
// thread still applying. A new
// server folder comes first because it's the common case for an idea
// that got real, and its path comes from the Core's own allocation
// logic, collision suffix included, so the dialog never promises a
// folder the server won't make. A Mac folder goes through the ordinary
// linked-folder life. An existing project is the buried move, surfaced
// where he's actually looking.
//
// The files section changes its words with the thread's shape, because
// the truth changed in this build. A chat with its own directory made
// those files, so the dialog says so. An older thread ran in /code next
// to everything else, and nothing can prove which loose entries were
// its, so times only decide the starting ticks and the copy never moves
// or overwrites anything.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { PERSONAL_PROJECT_ID } from "@cloudroom/domain";
import { Button } from "@cloudroom/shared-ui/button";
import { Checkbox } from "@cloudroom/shared-ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@cloudroom/shared-ui/dialog";
import { Icon } from "@cloudroom/shared-ui/icon";
import { Input } from "@cloudroom/shared-ui/input";
import { cn } from "@cloudroom/shared-ui/lib/utils";
import { appToast } from "@/components/ui/app-toast";
import { checkMountedDrive, type GrantMatch, type MountedDriveInfo } from "@/components/dialogs/MountedDriveGuard";
import { usePathPickerHost } from "@/hooks/useLocalPathPicker";
import { fetchWithAppSurface } from "@/lib/app-surface";
import { sdk } from "@/lib/sdk";

interface FolderFile {
  name: string;
  directory: boolean;
  bytes: number;
  modified_ms: number;
  during_thread: boolean;
}
interface FolderProject {
  id: string;
  name: string;
  kind: string;
  macPath: string | null;
  serverPath: string | null;
}
export interface AddFolderState {
  eligible: boolean;
  reason: string | null;
  mode?: "add" | "change";
  current?: {
    id: string;
    name: string;
    kind: string;
    macPath: string | null;
    otherMacPath: string | null;
    serverPath: string;
    syncing: boolean;
  } | null;
  boundary?: { mode: "project" | "custom" | "full"; folders: string[] } | null;
  shape?: "root" | "chat" | "project";
  workspace?: string;
  attributable?: boolean;
  files?: FolderFile[];
  draftProjectId?: string;
  suggestedName?: string;
  busy?: boolean;
  subagentsBusy?: boolean;
  queued?: { projectId: string } | null;
  projects?: FolderProject[];
}
interface FolderPlan {
  path: string;
  folder: string | null;
  name: string;
  taken: boolean;
  registered: boolean;
}
interface MacFolder {
  macPath: string;
  name: string;
  existing: { id: string; name: string } | null;
}
interface AddFolderResult {
  mode?: "add" | "change";
  moved: boolean;
  queued: boolean;
  filesPending: boolean;
  workspacePath: string | null;
  project: { id: string; name: string };
}

interface AddFolderContextValue {
  available: boolean;
  /** Which job the dialog is doing, so the menu and chip can say so. */
  mode: "add" | "change";
  open: () => void;
}
const AddFolderContext = createContext<AddFolderContextValue | null>(null);

export function useAddFolder(): AddFolderContextValue | null {
  return useContext(AddFolderContext);
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetchWithAppSurface(url, init);
  const body = (await response.json().catch(() => null)) as
    | (T & { message?: string; error?: { message?: string } | string })
    | null;
  if (!response.ok) {
    const nested =
      body && typeof body.error === "object" ? body.error?.message : undefined;
    throw new Error(
      body?.message ??
        nested ??
        (typeof body?.error === "string" ? body.error : undefined) ??
        "The server didn't answer that, so nothing was changed.",
    );
  }
  return body as T;
}

const post = (value: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(value),
});

function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let size = bytes / 1024;
  let unit = units[0]!;
  for (const next of units.slice(1)) {
    if (size < 1024) break;
    size /= 1024;
    unit = next;
  }
  return `${size >= 10 ? Math.round(size) : size.toFixed(1).replace(/\.0$/, "")} ${unit}`;
}

function fileTime(modifiedMs: number, now = Date.now()): string {
  const date = new Date(modifiedMs);
  const today = new Date(now);
  const sameDay = date.toDateString() === today.toDateString();
  const yesterday = new Date(now - 86_400_000);
  if (sameDay)
    return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (date.toDateString() === yesterday.toDateString()) return "yesterday";
  return date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
  });
}

function Choice(props: {
  selected: boolean;
  title: string;
  action?: ReactNode;
  onSelect: () => void;
  children?: ReactNode;
}) {
  return (
    <section
      className={cn(
        "rounded-[13px] border border-border bg-background/40 px-4 py-3.5",
        props.selected && "border-primary/60 bg-primary/[0.06]",
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          role="radio"
          aria-checked={props.selected}
          aria-label={props.title}
          onClick={props.onSelect}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        >
          <span
            aria-hidden
            className={cn(
              "flex size-[17px] shrink-0 items-center justify-center rounded-full border-[1.5px] border-muted-foreground/70",
              props.selected && "border-primary",
            )}
          >
            {props.selected ? <span className="size-[9px] rounded-full bg-primary" /> : null}
          </span>
          <span className="min-w-0 truncate text-sm font-semibold">{props.title}</span>
        </button>
        {props.action}
      </div>
      {props.children}
    </section>
  );
}

/** The boundary in the pill's own terms, for a thread about to move. */
export function boundaryAfterChange(
  boundary: AddFolderState["boundary"],
  grantFolder?: string | null,
): string {
  // Taking a grant is the one change that does widen the boundary, and
  // it's the change Paul just picked, so the sentence has to say so
  // rather than leaving "Project only" standing as the whole story.
  const grant = grantFolder
    ? ` Taking the server grant adds ${grantFolder} to that boundary as well.`
    : "";
  if (!boundary)
    return `The edit boundary follows the thread unchanged. Zendo couldn't read it just now, so the pill is where you'll see where it landed.${grant}`;
  if (boundary.mode === "full")
    return `The edit boundary stays Full access. Changing folders won't narrow it behind your back — the pill is where you'd do that.${grantFolder ? ` It already covers ${grantFolder}.` : ""}`;
  if (boundary.mode === "custom" && boundary.folders.length)
    return `The edit boundary follows the thread: the new folder, plus the extra folders you granted (${boundary.folders.join(", ")}). Those extras were your call, so they don't vanish here; remove one in the pill if it's done its job.${grant}`;
  if (boundary.mode === "custom")
    return `The edit boundary follows the thread unchanged, and its project part will mean the new folder.${grant}`;
  return `The edit boundary follows the thread, and Project only will mean the new folder rather than the old one.${grant}`;
}

function AddFolderDialog(props: {
  threadId: string;
  mode: "add" | "change";
  onClose: () => void;
  onDone: (result: AddFolderResult) => void;
}) {
  const base = `/api/v1/threads/${encodeURIComponent(props.threadId)}/add-folder`;
  const picker = usePathPickerHost();
  const [state, setState] = useState<AddFolderState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [kind, setKind] = useState<"server" | "mac" | "existing" | "grant">("server");
  const [name, setName] = useState("");
  const [plan, setPlan] = useState<FolderPlan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  const [mac, setMac] = useState<MacFolder | null>(null);
  const [grant, setGrant] = useState<{ drive: MountedDriveInfo; match: GrantMatch } | null>(null);
  const [typedMac, setTypedMac] = useState<string | null>(null);
  const [macBusy, setMacBusy] = useState(false);
  const [projectId, setProjectId] = useState("");
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void requestJson<AddFolderState>(base)
      .then((next) => {
        if (!live) return;
        setState(next);
        setName(next.suggestedName ?? "");
        setProjectId(next.projects?.[0]?.id ?? "");
        setTicked(
          new Set(
            (next.files ?? [])
              .filter((file) => file.during_thread)
              .map((file) => file.name),
          ),
        );
      })
      .catch((caught: unknown) => {
        if (live)
          setLoadError(
            caught instanceof Error
              ? caught.message
              : "Zendo couldn't read this thread's folder state, so nothing was changed.",
          );
      });
    return () => {
      live = false;
    };
  }, [base]);

  const draftProjectId = state?.draftProjectId;
  useEffect(() => {
    if (!draftProjectId || !name.trim()) {
      setPlan(null);
      return;
    }
    let live = true;
    setPlanning(true);
    const timer = window.setTimeout(() => {
      void requestJson<FolderPlan>(
        `${base}/plan`,
        post({ draftProjectId, name }),
      )
        .then((next) => {
          if (!live) return;
          setPlan(next);
          setPlanError(null);
        })
        .catch((caught: unknown) => {
          if (!live) return;
          setPlan(null);
          setPlanError(
            caught instanceof Error ? caught.message : "That name doesn't fit.",
          );
        })
        .finally(() => live && setPlanning(false));
    }, 220);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [base, draftProjectId, name]);

  const checkMac = useCallback(
    async (macPath: string) => {
      // Before the folder check, and long before anything gets created:
      // /Volumes/Storage is fileserver's storage over the network, and the
      // server already has it as a grant. Taking the grant lands back
      // in this dialog as its own choice rather than moving the thread
      // on the spot, because the rest of this dialog is still Paul's to
      // review — the file ticks on an add, what stays behind on a change.
      const decision = await checkMountedDrive(macPath, {
        serverFolder: "accept",
        grantLabel: "Use the server grant",
        grantNote: props.mode === "change"
          ? "Zendo will make a small project on the server for this thread and allow the grant folder in its boundary. No files copy across, just as with any other folder change; the work itself happens in the grant."
          : "Zendo will make a small project on the server for this thread and allow the grant folder in its boundary. The files you tick below go into that project; the work itself happens in the grant.",
      });
      if (decision.action === "cancel") return;
      if (decision.action === "server-project") {
        // A project Paul already has, picked from the Zendo share.
        // Preselecting it is as far as this goes: the ticks and the
        // change rules below are still his to review.
        if (decision.project.id === state?.current?.id) {
          setError(`This thread is already in ${decision.project.name}, so there's nothing to change. Pick a different folder, or cancel.`);
          return;
        }
        setProjectId(decision.project.id);
        setMac(null);
        setTypedMac(null);
        setError(null);
        setKind("existing");
        return;
      }
      if (decision.action === "grant") {
        const existing = decision.drive.server?.kind === "grant" ? decision.drive.server.existingProject : null;
        if (existing && existing.id !== state?.current?.id) {
          setProjectId(existing.id);
          setMac(null);
          setTypedMac(null);
          setError(null);
          setKind("existing");
          return;
        }
        if (existing) {
          setError(`This thread is already in ${existing.name}, which works in ${decision.match.folder}. There's nothing to change.`);
          return;
        }
        setGrant({ drive: decision.drive, match: decision.match });
        setMac(null);
        setTypedMac(null);
        setError(null);
        setKind("grant");
        return;
      }
      setMacBusy(true);
      setError(null);
      try {
        const checked = await requestJson<MacFolder>(
          `${base}/mac-folder`,
          post({ macPath }),
        );
        setMac(checked);
        setTypedMac(null);
        setKind("mac");
      } catch (caught) {
        setMac(null);
        setError(
          caught instanceof Error ? caught.message : "That folder couldn't be checked.",
        );
      } finally {
        setMacBusy(false);
      }
    },
    [base, props.mode, state?.current?.id],
  );

  const chooseMac = async () => {
    setKind("mac");
    if (picker.canUseNativeFolderPicker && picker.hostId && picker.clientHostId) {
      try {
        const { path } = await sdk.hosts.pickFolder({
          hostId: picker.hostId,
          clientHostId: picker.clientHostId,
        });
        if (path) await checkMac(path);
        return;
      } catch {
        // Typing the path is better than a dead button.
      }
    }
    setTypedMac("");
  };

  const selectedProject = state?.projects?.find((project) => project.id === projectId);
  const choiceReady =
    kind === "server" || kind === "grant"
      ? Boolean(name.trim() && draftProjectId && plan && !planning && (kind === "server" || grant))
      : kind === "mac"
        ? Boolean(mac) && mac!.existing?.id !== state?.current?.id
        : Boolean(projectId);
  const canSubmit = Boolean(
    state?.eligible && choiceReady && !state.subagentsBusy && !state.current?.syncing && !busy,
  );

  const submit = async () => {
    if (!state || !canSubmit) return;
    setBusy(true);
    setError(null);
    const choice =
      kind === "server"
        ? { kind, name: name.trim(), draftProjectId: state.draftProjectId! }
        : kind === "grant"
          ? { kind, name: name.trim(), draftProjectId: state.draftProjectId!, grantFolder: grant!.match.folder }
          : kind === "mac"
            ? { kind, macPath: mac!.macPath, name: mac!.name }
            : { kind, projectId };
    try {
      const result = await requestJson<AddFolderResult>(
        base,
        post({ choice, files: state.mode === "change" ? [] : [...ticked] }),
      );
      props.onDone(result);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "The thread couldn't be moved, and it stays where it was.",
      );
      setBusy(false);
    }
  };

  const files = state?.files ?? [];
  const oldShape = state?.shape === "root";
  const fileHeading = oldShape
    ? `${files.length === 1 ? "One file is" : `${files.length} files are`} sitting loose in /code`
    : "This thread's own files";

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && props.onClose()}>
      <DialogContent className="max-h-[min(92vh,900px)] overflow-y-auto sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle>
            {props.mode === "change" ? "Change this thread's folder" : "Give this thread a folder"}
          </DialogTitle>
          <DialogDescription className="leading-relaxed">
            {!state
              ? props.mode === "change"
                ? "Reading where this thread runs now…"
                : "Reading where this thread runs and what files it can take with it…"
              : state.mode === "change" && state.current
                ? `It's in ${state.current.name} at ${state.current.serverPath} right now. Pick a different folder and the agent restarts there with the whole conversation. ${state.current.name} stays exactly where it is.`
                : oldShape
                ? "It's running in /code right now — the folder that holds every project. Pick a folder and the agent restarts there with the whole conversation. Nothing in /code gets moved or deleted."
                : `This chat has its own folder${state.workspace ? ` at ${state.workspace}` : ""}. Pick a project folder and the agent restarts there with the whole conversation.`}
          </DialogDescription>
        </DialogHeader>

        {loadError ? (
          <p role="alert" className="text-sm text-destructive">{loadError}</p>
        ) : !state ? (
          <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
            <Icon name="Spinner" className="size-4 animate-spin" aria-hidden />
            Reading the server…
          </p>
        ) : !state.eligible ? (
          <p className="text-sm leading-relaxed text-muted-foreground">
            {state.reason ?? "This thread's folder can't be changed from here."}
          </p>
        ) : (
          <div className="space-y-2.5">
            {state.queued ? (
              <p className="rounded-lg border border-border px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                A folder move is already queued for when this turn ends. Picking again replaces that queued move; it isn't saved anywhere durable.
              </p>
            ) : null}

            <div role="radiogroup" aria-label="Folder for this thread" className="space-y-2.5">
              {grant ? (
                <Choice
                  selected={kind === "grant"}
                  title={`The server's copy — ${grant.match.name}`}
                  onSelect={() => setKind("grant")}
                >
                  <div className="mt-3 pl-7">
                    <Input
                      aria-label="Server project name"
                      value={name}
                      onFocus={() => setKind("grant")}
                      onChange={(event) => setName(event.target.value)}
                      className="h-9"
                    />
                    <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                      A small project on the server{plan ? <> at <span className="font-mono">{plan.path}</span></> : ""} holds this thread{state.mode === "change" ? ", and no project files copy into it" : " and the files you tick"}. The work happens in{" "}
                      <span className="font-mono">{grant.match.folder}</span>
                      {grant.match.mode === "ro" ? ", which is read-only, so the agent can read it but not change it" : ", which Zendo allows in this thread's boundary"} — nothing syncs through this Mac, and {grant.drive.mountPoint} stays unlinked.
                    </p>
                  </div>
                </Choice>
              ) : null}

              <Choice
                selected={kind === "server"}
                title="New folder on the server"
                onSelect={() => setKind("server")}
              >
                <div className="mt-3 pl-7">
                  <Input
                    aria-label="New folder name"
                    value={name}
                    onFocus={() => setKind("server")}
                    onChange={(event) => setName(event.target.value)}
                    className="h-9"
                  />
                  <p className="mt-2 break-all font-mono text-xs leading-relaxed text-muted-foreground">
                    {plan
                      ? `${plan.path} · ${plan.taken ? "that name was taken, so this is the real folder Zendo will make" : "stays on the server; link a Mac folder later if you want one"}`
                      : planning
                        ? "Checking the real path…"
                        : planError ?? "Name the folder and Zendo will check the real path."}
                  </p>
                </div>
              </Choice>

              <Choice
                selected={kind === "mac"}
                title="A folder on this Mac"
                onSelect={() => setKind("mac")}
                action={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={macBusy}
                    onClick={() => void chooseMac()}
                  >
                    {macBusy ? "Checking…" : mac ? "Choose another…" : "Choose…"}
                  </Button>
                }
              >
                <p className="mt-1.5 pl-7 text-xs leading-relaxed text-muted-foreground">
                  The server does the work and the files come back to the folder you picked, like your other linked projects. The Studio sees the server copy and can link a folder of its own.
                </p>
                {typedMac !== null ? (
                  <div className="mt-3 flex gap-2 pl-7">
                    <Input
                      aria-label="Folder on this Mac"
                      placeholder="/Users/you/Documents/My App"
                      value={typedMac}
                      onChange={(event) => setTypedMac(event.target.value)}
                      className="h-8 min-w-0 text-xs"
                    />
                    <Button
                      type="button"
                      size="sm"
                      disabled={!typedMac.trim() || macBusy}
                      onClick={() => void checkMac(typedMac.trim())}
                    >
                      Use it
                    </Button>
                  </div>
                ) : null}
                {mac ? (
                  <p className="mt-2 break-all pl-7 text-xs leading-relaxed">
                    <span className="font-mono text-muted-foreground">{mac.macPath}</span>
                    {mac.existing && mac.existing.id === state.current?.id
                      ? ` — that's already ${mac.existing.name}, the project this thread is in, so there's nothing to change. If you unlinked it and want the sync back, the folder pill in the thread links it again.`
                      : mac.existing
                        ? ` — that's already the project ${mac.existing.name} here, so Zendo will use that project rather than making a twin.`
                        : ""}
                  </p>
                ) : null}
              </Choice>

              <Choice
                selected={kind === "existing"}
                title="A project you already have"
                onSelect={() => state.projects?.length && setKind("existing")}
                action={
                  state.projects?.length ? (
                    <select
                      aria-label="Existing project"
                      value={projectId}
                      onFocus={() => setKind("existing")}
                      onChange={(event) => {
                        setProjectId(event.target.value);
                        setKind("existing");
                      }}
                      className="h-8 max-w-[230px] shrink rounded-lg border border-border bg-background px-2 text-xs"
                    >
                      {state.projects.map((project) => (
                        <option key={project.id} value={project.id}>{project.name}</option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-xs text-muted-foreground">{state.mode === "change" ? "No other projects yet" : "None yet"}</span>
                  )
                }
              >
                {kind === "existing" && selectedProject ? (
                  <p className="mt-1.5 break-all pl-7 font-mono text-xs text-muted-foreground">
                    {selectedProject.serverPath ?? selectedProject.macPath ?? "The server copy of this project"}
                  </p>
                ) : null}
              </Choice>
            </div>

            {state.mode === "change" && state.current ? (
              <section className="space-y-1.5 border-t border-border pt-3.5">
                <h3 className="text-sm font-semibold">What stays, and what follows</h3>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  <strong className="text-foreground">No project files move.</strong>{" "}
                  {state.current.name} keeps everything in it, and Zendo won't copy,
                  delete or overwrite any of it — other threads may share that folder,
                  and its keys and history shouldn't ride along by accident. The
                  thread's own attachments follow it. Reads stay broad, so you can ask
                  the agent to bring a named file across once it's settled.
                </p>
                {state.current.kind === "linked" && state.current.macPath ? (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {state.current.name} stays linked to{" "}
                    <span className="font-mono">{state.current.macPath}</span> on this
                    Mac for its other threads. This thread won't sync with that folder
                    again, and nothing will keep retrying on its behalf.
                  </p>
                ) : state.current.kind === "other-mac" ? (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {state.current.name} is linked on your other Mac, and that link
                    stays with the project. This thread simply stops being part of it.
                  </p>
                ) : null}
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {boundaryAfterChange(state.boundary, kind === "grant" ? grant?.match.folder : null)}
                </p>
                {state.current.syncing ? (
                  <p role="alert" className="text-sm leading-relaxed text-destructive">
                    {state.current.name}'s linked folder is syncing right now. Give it a
                    moment to finish, then open this again — nothing was changed.
                  </p>
                ) : null}
              </section>
            ) : null}

            {files.length ? (
              <section className="border-t border-border pt-3.5">
                <h3 className="text-sm font-semibold">{fileHeading}</h3>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {oldShape ? (
                    <>Zendo can't prove this thread made them — every folderless thread shares that space. Ticked ones get <strong className="text-foreground">copied</strong> in; the originals stay where they are.</>
                  ) : (
                    <>Ticked files get <strong className="text-foreground">copied</strong> into the project folder. The chat's own folder keeps the originals, and a name that's already in the project is left alone.</>
                  )}
                </p>
                <div className="mt-2 max-h-52 overflow-y-auto pr-1">
                  {files.map((file) => (
                    <label
                      key={file.name}
                      className="flex min-w-0 cursor-pointer items-center gap-2.5 py-1.5 text-sm"
                    >
                      {/* The app's own checkbox, not the native one:
                          in the dark themes a native unchecked box is
                          a filled grey square, which reads as ticked
                          at a glance. This one is an empty outline
                          until Paul ticks it. */}
                      <Checkbox
                        checked={ticked.has(file.name)}
                        onCheckedChange={(checked) =>
                          setTicked((current) => {
                            const next = new Set(current);
                            if (checked === true) next.add(file.name);
                            else next.delete(file.name);
                            return next;
                          })
                        }
                        aria-label={`Copy ${file.name} into the folder`}
                      />
                      <code className="min-w-0 truncate text-xs">
                        {file.name}{file.directory ? "/" : ""}
                      </code>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {fileTime(file.modified_ms)} · {fileSize(file.bytes)}
                        {oldShape && !file.during_thread ? " — probably another thread's" : ""}
                      </span>
                    </label>
                  ))}
                </div>
              </section>
            ) : null}

            {state.subagentsBusy ? (
              <p role="alert" className="text-sm leading-relaxed text-destructive">
                This thread's subagents are still working in the folder it has. Wait until they finish, then {state.mode === "change" ? "change its folder" : "give it a folder"} — nothing was changed.
              </p>
            ) : null}
            {error ? <p role="alert" className="text-sm leading-relaxed text-destructive">{error}</p> : null}

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <p className="min-w-[220px] flex-1 text-xs leading-relaxed text-muted-foreground">
                The conversation carries across, and the agent reads it so far from a
                file; tool output doesn't come, so it re-reads the folder rather than
                remembering what commands printed.
                {state.busy
                  ? state.mode === "change"
                    ? " The move waits in memory until this turn ends — restarting Zendo first drops it, and you'd pick again."
                    : " The move and your file ticks wait in memory until this turn ends — restarting Zendo first drops them, and you'd pick again."
                  : ""}
              </p>
              <Button type="button" variant="outline" disabled={busy} onClick={props.onClose}>
                Cancel
              </Button>
              <Button type="button" disabled={!canSubmit} onClick={() => void submit()}>
                {busy
                  ? state.mode === "change" ? "Changing…" : "Adding…"
                  : state.busy
                    ? state.mode === "change" ? "Change when this turn ends" : "Add when this turn ends"
                    : state.mode === "change" ? "Change folder" : "Add folder"}
              </Button>
            </div>
          </div>
        )}

        {loadError || (state && !state.eligible) ? (
          <div className="flex justify-end">
            <Button type="button" variant="outline" onClick={props.onClose}>Close</Button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

export function AddFolderProvider(props: {
  threadId: string;
  projectId: string;
  available: boolean;
  children: ReactNode;
}) {
  const [openCount, setOpenCount] = useState(0);
  const [open, setOpen] = useState(false);
  const mode = props.projectId === PERSONAL_PROJECT_ID ? "add" as const : "change" as const;
  const value = useMemo<AddFolderContextValue>(
    () => ({
      available: props.available,
      mode,
      open: () => {
        setOpenCount((count) => count + 1);
        setOpen(true);
      },
    }),
    [props.available, mode],
  );

  return (
    <AddFolderContext.Provider value={value}>
      {props.children}
      {open ? (
        <AddFolderDialog
          key={openCount}
          threadId={props.threadId}
          mode={mode}
          onClose={() => {
            setOpen(false);
          }}
          onDone={(result) => {
            setOpen(false);
            if (result.queued) {
              appToast.message(
                `This thread ${result.mode === "change" ? "moves to" : "gets"} ${result.project.name} when the turn ends. The queued move lives in memory, so restarting Zendo first means picking again.`,
              );
              return;
            }
            if (result.filesPending) {
              appToast.message(
                `This thread is in ${result.project.name} now. Its project files are still copying, and the thread notice will say what landed.`,
              );
            }
          }}
        />
      ) : null}
    </AddFolderContext.Provider>
  );
}
