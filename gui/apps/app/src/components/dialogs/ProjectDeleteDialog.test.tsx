// @vitest-environment jsdom

// The confirmation is the one screen where naming the wrong folder matters most,
// so it names the server's real one and won't offer the button until it knows.
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectDeleteDialog } from "./ProjectDeleteDialog";

function show(preview: unknown) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(preview), { status: 200 })));
  render(
    <ProjectDeleteDialog
      target={{ id: "proj_1", name: "test" }}
      pending={false}
      onOpenChange={() => {}}
      onDelete={() => {}}
    />,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("delete project confirmation (Paul, 2026-12-19)", () => {
  it("names the real server folder and keeps the Mac out of it", async () => {
    show({
      server: { folder: "/code/test-bb_proj_rd68rbz3tw", folderName: "test-bb_proj_rd68rbz3tw", folderOnDisk: true, serverThreads: 2 },
      blocked: null, serverThreads: 2, sandboxThreads: 0,
    });
    expect(await screen.findByText(/\/code\/test-bb_proj_rd68rbz3tw/)).toBeDefined();
    expect(screen.getByText(/gone forever, not archived/)).toBeDefined();
    expect(screen.getByText(/folder on this Mac is not touched/)).toBeDefined();
    expect((screen.getByRole("button", { name: "Delete project" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("a blocked server disables the delete and says why", async () => {
    show({ server: null, blocked: "The server isn't answering. Nothing was deleted.", serverThreads: 1, sandboxThreads: 0 });
    expect(await screen.findByText(/Nothing was deleted/)).toBeDefined();
    expect((screen.getByRole("button", { name: "Delete project" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("a local-only project says there's no server folder", async () => {
    show({ server: null, blocked: null, serverThreads: 0, sandboxThreads: 0 });
    expect(await screen.findByText(/only lives on this Mac/)).toBeDefined();
  });
});
