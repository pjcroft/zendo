// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/app-surface", () => ({ fetchWithAppSurface: mocks.fetch }));
vi.mock("@/hooks/useLocalPathPicker", () => ({
  usePathPickerHost: () => ({ canUseNativeFolderPicker: false, hostId: null, clientHostId: null, hostName: null }),
}));
vi.mock("@/components/ui/app-toast", () => ({ appToast: { message: vi.fn(), error: vi.fn() } }));

import { PromptBoxActionsMenu } from "@/components/promptbox/PromptBoxActionsMenu";
import { ThreadEnvironmentSummary } from "@/components/promptbox/ThreadEnvironmentSummary";
import { boundaryLabel } from "@/components/promptbox/BoundaryPill";
import { AddFolderProvider, boundaryAfterChange, useAddFolder } from "./add-folder";
import { MountedDriveGuardHost } from "@/components/dialogs/MountedDriveGuard";

const json = (value: unknown, ok = true) => ({ ok, json: async () => value });
let state: any;
let result: any;

beforeEach(() => {
  state = {
    eligible: true, reason: null, shape: "root", workspace: "/code", attributable: false,
    draftProjectId: "proj_shop", suggestedName: "Shop", busy: false, subagentsBusy: false, queued: null,
    projects: [{ id: "proj_test", name: "TEST", kind: "server", macPath: null, serverPath: "/code/TEST" }],
    files: [
      { name: "dashboard-screens.md", directory: false, bytes: 6000, modified_ms: Date.now(), during_thread: true },
      { name: "scratch-notes", directory: true, bytes: 100, modified_ms: Date.now() - 86_400_000, during_thread: false },
    ],
  };
  result = { moved: true, queued: false, filesPending: false, workspacePath: "/code/Shop-bb_proj_shop", project: { id: "proj_shop", name: "Shop" } };
  mocks.fetch.mockReset();
  mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/mounted-drive/check")) return json({ drive: { path: "/Volumes/Storage/Acme", kind: "network", volume: "Storage", mountPoint: "/Volumes/Storage", host: "fileserver", share: "Storage", coreUnreachable: false, match: { target: "/code/grants/fileserver/storage", folder: "/code/grants/fileserver/storage/Acme", name: "fileserver/storage", mode: "rw", proof: "same-files", partial: false } } });
    if (url.endsWith("/add-folder/mac-folder")) return json({ macPath: "/Volumes/Storage", name: "Storage", existing: { id: "proj_storage", name: "Storage" } });
    if (url.endsWith("/add-folder/plan")) return json({ path: "/code/Shop-bb_proj_shop", folder: "Shop-bb_proj_shop", name: "Shop", taken: true, registered: false });
    if (url.endsWith("/add-folder") && init?.method === "POST") return json(result);
    if (url.endsWith("/add-folder")) return json(state);
    throw new Error(url);
  });
});
afterEach(cleanup);

function OpenButton() {
  const add = useAddFolder();
  return <button onClick={() => add?.open()}>open folder</button>;
}
const wrap = (children: any, projectId = "proj_personal") => (
  <AddFolderProvider threadId="thr_one" projectId={projectId} available>{children}</AddFolderProvider>
);

describe("Add a folder", () => {
  it("sits second in the + menu and as the dashed footer chip", async () => {
    render(wrap(<><PromptBoxActionsMenu onAction={() => {}} onAttach={() => {}} onPasteImage={() => {}} actions={[{ kind: "skills", text: "/skills " }]} /><ThreadEnvironmentSummary environmentLabel="Cloud" environmentIcon="Cloud" /></>));
    expect(screen.getByRole("button", { name: "Add a folder" }).className).toContain("border-dashed");
    fireEvent.pointerDown(screen.getByRole("button", { name: "Prompt actions" }), { button: 0 });
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent).slice(0, 3)).toEqual(["Attach files", "Add a folder…", "Paste image"]);
  });

  it("shows the real collision path and honest old-thread file ticks", async () => {
    render(wrap(<OpenButton />));
    fireEvent.click(screen.getByText("open folder"));
    expect(await screen.findByText("Give this thread a folder")).toBeTruthy();
    expect(await screen.findByText(/\/code\/Shop-bb_proj_shop · that name was taken/)).toBeTruthy();
    expect(screen.getByText(/can't prove this thread made them/)).toBeTruthy();
    expect(screen.getByText(/probably another thread's/)).toBeTruthy();
    // Only the file touched during this thread starts ticked, and the
    // boxes are the app's own: a native unchecked box in the dark
    // themes is a filled grey square that reads as ticked.
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes.map((box) => box.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    expect(boxes.map((box) => box.getAttribute("data-state"))).toEqual(["checked", "unchecked"]);
    fireEvent.click(screen.getByRole("button", { name: "Add folder" }));
    await waitFor(() => expect(mocks.fetch.mock.calls.some(([url, init]: any[]) => url.endsWith("/add-folder") && init?.method === "POST" && JSON.parse(init.body).files.join() === "dashboard-screens.md")).toBe(true));
  });

  it("a queued move says it isn't durable, and no App control rides along", async () => {
    // Build 76 removed App. The queued move still has to be honest about
    // living in memory, and the dialog shouldn't promise a feature that
    // isn't there.
    state.busy = true;
    result = { ...result, moved: false, queued: true };
    render(wrap(<OpenButton />));
    fireEvent.click(screen.getByText("open folder"));
    expect(await screen.findByText(/restarting Zendo first drops them/)).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "App" })).toBeNull();
    expect(screen.queryByText(/turn on App/)).toBeNull();
    await screen.findByText(/Shop-bb_proj_shop/); fireEvent.click(screen.getByRole("button", { name: "Add when this turn ends" }));
    await waitFor(() => expect(screen.queryByText("Give this thread a folder")).toBeNull());
  });

  const changeState = () => {
    state = {
      eligible: true, reason: null, mode: "change", shape: "project", workspace: "/code/Storage", attributable: false,
      draftProjectId: "proj_new", suggestedName: "Real-work", busy: false, subagentsBusy: false, queued: null,
      current: { id: "proj_storage", name: "Storage", kind: "linked", macPath: "/Volumes/Storage", otherMacPath: null, serverPath: "/code/Storage", syncing: false },
      boundary: { mode: "custom", folders: ["/code/grants/nas/work/Acme"] },
      projects: [{ id: "proj_test", name: "TEST", kind: "server-only", macPath: null, serverPath: "/code/TEST" }],
      files: [],
    };
    result = { mode: "change", moved: true, queued: false, filesPending: false, workspacePath: "/code/Real-work", project: { id: "proj_new", name: "Real-work" } };
  };

  it("a thread with a folder gets the + menu item and a footer chip that works", async () => {
    changeState();
    render(wrap(<><PromptBoxActionsMenu onAction={() => {}} onAttach={() => {}} actions={[{ kind: "skills", text: "/skills " }]} /><ThreadEnvironmentSummary projectName="Storage" environmentLabel="Cloud" environmentIcon="Cloud" /></>, "proj_storage"));
    const chip = screen.getByRole("button", { name: "Change this thread's folder, currently Storage" });
    expect(chip.textContent).toContain("Storage");
    fireEvent.pointerDown(screen.getByRole("button", { name: "Prompt actions" }), { button: 0 });
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent).slice(0, 2)).toEqual(["Attach files", "Change this thread's folder…"]);
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(chip);
    expect(await screen.findByText("Change this thread's folder")).toBeTruthy();
  });

  it("the dialog says what stays, what follows, and sends no file list", async () => {
    changeState();
    render(wrap(<OpenButton />, "proj_storage"));
    fireEvent.click(screen.getByText("open folder"));
    expect(await screen.findByText(/It's in Storage at \/code\/Storage/)).toBeTruthy();
    // All three choices, the same as an add — Move to project only
    // ever offered the third.
    expect(screen.getByRole("radio", { name: "New folder on the server" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "A folder on this Mac" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "A project you already have" })).toBeTruthy();
    expect(screen.getByText(/No project files move/)).toBeTruthy();
    expect(screen.getByText(/won't sync with that folder again/)).toBeTruthy();
    expect(screen.getByText(/\/code\/grants\/nas\/work\/Acme/)).toBeTruthy();
    expect(screen.queryByText(/App record/)).toBeNull();
    expect(screen.getByText(/conversation carries across/)).toBeTruthy();
    expect(screen.getByText(/tool output doesn't come/)).toBeTruthy();
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
    await waitFor(() => expect((screen.getByRole("button", { name: "Change folder" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Change folder" }));
    await waitFor(() => expect(mocks.fetch.mock.calls.some(([url, init]: any[]) => url.endsWith("/add-folder") && init?.method === "POST" && JSON.parse(init.body).files.length === 0)).toBe(true));
  });

  it("picking the Mac folder it's already in explains itself and won't submit", async () => {
    changeState();
    render(wrap(<OpenButton />, "proj_storage"));
    fireEvent.click(screen.getByText("open folder"));
    await screen.findByText(/It's in Storage/);
    fireEvent.click(screen.getByRole("button", { name: "Choose…" }));
    fireEvent.change(screen.getByLabelText("Folder on this Mac"), { target: { value: "/Volumes/Storage" } });
    fireEvent.click(screen.getByRole("button", { name: "Use it" }));
    expect(await screen.findByText(/already Storage, the project this thread is in/)).toBeTruthy();
    expect(screen.getByText(/folder pill in the thread links it again/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Change folder" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("a share picked during a change becomes the grant, with a change's rules", async () => {
    // The two build 74 halves meeting in one dialog. The guard was
    // written for an add, where files get ticked; a change copies
    // nothing, and the dialog must not promise ticks it won't offer.
    changeState();
    render(wrap(<><MountedDriveGuardHost /><OpenButton /></>, "proj_storage"));
    fireEvent.click(screen.getByText("open folder"));
    await screen.findByText(/It's in Storage/);
    fireEvent.click(screen.getByRole("button", { name: "Choose…" }));
    fireEvent.change(screen.getByLabelText("Folder on this Mac"), { target: { value: "/Volumes/Storage/Acme" } });
    fireEvent.click(screen.getByRole("button", { name: "Use it" }));
    expect(await screen.findByText(/No files copy across, just as with any other folder change/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use the server grant" }));
    expect(await screen.findByRole("radio", { name: /The server's copy/ })).toBeTruthy();
    expect(screen.getByText(/no project files copy into it/)).toBeTruthy();
    expect(screen.queryByText(/files you tick/)).toBeNull();
    // What stays is still the change story, and the boundary sentence
    // owns the one widening Paul actually picked.
    expect(screen.getByText(/No project files move/)).toBeTruthy();
    expect(screen.getByText(/Taking the server grant adds \/code\/grants\/fileserver\/storage\/Acme/)).toBeTruthy();
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
    await waitFor(() => expect((screen.getByRole("button", { name: "Change folder" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Change folder" }));
    await waitFor(() => expect(mocks.fetch.mock.calls.some(([url, init]: any[]) => {
      if (!url.endsWith("/add-folder") || init?.method !== "POST") return false;
      const body = JSON.parse(init.body);
      return body.choice.kind === "grant" && body.choice.grantFolder === "/code/grants/fileserver/storage/Acme" && body.files.length === 0;
    })).toBe(true));
  });

  it("boundary words for a change keep Full full and extras granted", () => {
    expect(boundaryAfterChange({ mode: "full", folders: [] })).toContain("stays Full access");
    expect(boundaryAfterChange({ mode: "project", folders: [] })).toContain("mean the new folder");
    expect(boundaryAfterChange({ mode: "custom", folders: ["/x"] })).toContain("don't vanish");
    expect(boundaryAfterChange(null)).toContain("couldn't read it");
  });

  it("boundary words tell old, chat, project and Full apart", () => {
    expect(boundaryLabel({ mode: "project", folders: [] }, "root")).toBe("All of /code");
    expect(boundaryLabel({ mode: "project", folders: [] }, "chat")).toBe("This chat only");
    expect(boundaryLabel({ mode: "custom", folders: ["/x"] }, "chat")).toBe("This chat +1");
    expect(boundaryLabel({ mode: "project", folders: [] }, "project")).toBe("Project only");
    expect(boundaryLabel({ mode: "full", folders: [] }, "root")).toBe("Full access");
  });
});
