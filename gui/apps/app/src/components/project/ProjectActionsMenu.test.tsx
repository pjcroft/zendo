// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import { ProjectActionsMenu } from "./ProjectActionsMenu";
import { ProjectDeleteDialog } from "@/components/dialogs/ProjectDeleteDialog";
import { makeProjectResponse } from "@/test/fixtures/projects";

const mockPathPickerHost = vi.hoisted(() => ({
  value: { hostId: null as string | null, hostName: null as string | null },
}));

const mockProjectActions = vi.hoisted(() => ({
  requestRename: vi.fn(),
  requestHide: vi.fn(),
  requestDelete: vi.fn(),
  requestAddLocalPath: vi.fn(),
}));

vi.mock("@/hooks/useLocalPathPicker", () => ({
  usePathPickerHost: () => mockPathPickerHost.value,
}));

vi.mock("@/hooks/queries/thread-queries", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useThreads: () => ({ data: undefined }),
}));

const mockUpdateProject = vi.hoisted(() => ({
  mutate: vi.fn(),
  isPending: false,
}));

vi.mock("@/hooks/mutations/project-mutations", () => ({
  useUpdateProject: () => mockUpdateProject,
}));

vi.mock("./ProjectActionsProvider", () => ({
  useProjectActions: () => mockProjectActions,
}));

describe("ProjectActionsMenu", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    mockPathPickerHost.value = { hostId: null, hostName: null };
  });

  it("closes after selecting an action", async () => {
    const project = makeProjectResponse();

    render(
      <MemoryRouter>
        <ProjectActionsMenu project={project} />
      </MemoryRouter>,
    );

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Test project actions" }),
      { button: 0 },
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));

    await waitFor(() => {
      expect(screen.queryByRole("menuitem", { name: "Rename" })).toBeNull();
    });
  });

  it("offers Delete project from the sidebar menu (#2091)", async () => {
    const project = makeProjectResponse();
    render(
      <MemoryRouter>
        <ProjectActionsMenu project={project} />
      </MemoryRouter>,
    );

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Test project actions" }),
      { button: 0 },
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete project…" }),
    );

    expect(mockProjectActions.requestDelete).toHaveBeenCalledWith(project);
  });

  it("sets a project's standing Short and Lean defaults, checked when it says nothing", async () => {
    render(
      <MemoryRouter>
        <ProjectActionsMenu
          project={makeProjectResponse({
            shortModeDefault: null,
            leanModeDefault: false,
          })}
        />
      </MemoryRouter>,
    );
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Test project actions" }),
      { button: 0 },
    );
    const short = await screen.findByRole("menuitemcheckbox", {
      name: "New threads start Short",
    });
    const lean = screen.getByRole("menuitemcheckbox", {
      name: "New threads start Lean",
    });
    expect(short.getAttribute("aria-checked")).toBe("true");
    expect(lean.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(short);
    expect(mockUpdateProject.mutate).toHaveBeenCalledWith({
      id: "proj_test",
      shortModeDefault: false,
    });
    // The menu stays open, so both can be set in one visit.
    fireEvent.click(
      screen.getByRole("menuitemcheckbox", { name: "New threads start Lean" }),
    );
    expect(mockUpdateProject.mutate).toHaveBeenCalledWith({
      id: "proj_test",
      leanModeDefault: true,
    });
  });

  it("offers the personal project no defaults it couldn't save", async () => {
    render(
      <MemoryRouter>
        <ProjectActionsMenu
          project={makeProjectResponse({ kind: "personal" })}
        />
      </MemoryRouter>,
    );
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Test project actions" }),
      { button: 0 },
    );
    await screen.findByRole("menuitem", { name: "Rename" });
    expect(screen.queryByRole("menuitemcheckbox")).toBeNull();
  });

  it("focuses Cancel, not Delete, when the delete dialog opens", async () => {
    render(
      <ProjectDeleteDialog
        target={{ id: "p1", name: "Test project" }}
        pending={false}
        onOpenChange={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Cancel" }),
      );
    });
  });
});
