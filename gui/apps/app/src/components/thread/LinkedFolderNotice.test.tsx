// @vitest-environment jsdom
//
// The details' job is plain words: where the files go, whether the
// sync happened, and a conflict as a choice. Build 66 moved them
// behind a header pill, so these tests also pin the pill's few
// words, the banner that backs up anything needing Paul, and the
// placement itself — pill left of Oracle, nothing above the
// composer. The wording tests
// feed it each real shape and check it never claims more than the
// record says — no "synced" without a sync, no silent overwrite, and
// the other Mac offered its own folder rather than shown a dead end.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LinkedFolderStatus } from "@/lib/linked-folder";
import { useState } from "react";
import {
  LinkedFolderBannerView,
  LinkedFolderDetails,
  LinkedFolderPillView,
  type LinkedFolderViewProps,
} from "./LinkedFolderNotice";

afterEach(cleanup);

const base: LinkedFolderStatus = {
  kind: "linked",
  projectId: "p1",
  macPath: "/Users/alex/Documents/APP Test",
  serverPath: "/code/APP-Test",
  otherMacPath: null,
  lastSync: null,
  lastError: null,
};

describe("LinkedFolderDetails", () => {
  it("says the server works and the files come back to the picked folder", () => {
    render(<LinkedFolderDetails status={base} onSync={() => {}} />);
    expect(
      screen.getByText(
        "Folder on this Mac — runs on the server, files come back to Documents/APP Test",
      ),
    ).toBeTruthy();
    expect(screen.getByText(/Hasn't synced yet/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sync now" })).toBeTruthy();
  });

  it("reports what a sync did, including removals that weren't deletions", () => {
    render(
      <LinkedFolderDetails
        status={{
          ...base,
          lastSync: {
            at: "2026-12-18T17:30:00",
            downloaded: 12,
            uploaded: 1,
            movedAside: 2,
            removedOnServer: 0,
            deferred: 0,
            conflicts: [],
            skipped: [],
            removedTo: "Zendo removed files/2026-12-18 1730",
            firstSync: false,
            sample: [],
          },
        }}
      />,
    );
    expect(screen.getByText(/12 files came back here/)).toBeTruthy();
    expect(screen.getByText(/not deleted/)).toBeTruthy();
  });

  it("shows a conflict as Paul's choice, with buttons named for what they do", () => {
    const onResolve = vi.fn();
    render(
      <LinkedFolderDetails
        status={{
          ...base,
          lastSync: {
            at: "2026-12-18T17:30:00",
            downloaded: 0,
            uploaded: 0,
            movedAside: 0,
            removedOnServer: 0,
            deferred: 0,
            conflicts: [
              {
                path: "src/app.ts",
                kind: "both-changed",
                macHash: "a",
                serverHash: "b",
              },
              {
                path: "old.md",
                kind: "mac-deleted",
                macHash: null,
                serverHash: "c",
              },
            ],
            skipped: [],
            removedTo: null,
            firstSync: false,
            sample: [],
          },
        }}
        onResolve={onResolve}
      />,
    );
    expect(
      screen.getByText(/stopped on this file rather than overwrite/),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Keep mine (the server's copy is kept aside)",
      }),
    );
    expect(onResolve).toHaveBeenCalledWith(
      expect.objectContaining({ path: "src/app.ts" }),
      "mac",
    );
    expect(
      screen.getByRole("button", {
        name: "Delete it on the server too (a copy is kept aside there)",
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Bring it back here" }),
    ).toBeTruthy();
  });

  it("gives the other Mac the server copy and a folder of its own", () => {
    render(
      <LinkedFolderDetails
        status={{
          ...base,
          kind: "other-mac",
          macPath: null,
          otherMacPath: "/Users/alex/Documents/APP Test",
        }}
        onLink={() => {}}
      />,
    );
    expect(screen.getByText(/Linked to your other Mac/)).toBeTruthy();
    expect(
      screen.getByText(/neither can delete anything on the other/),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Link a folder on this Mac" }),
    ).toBeTruthy();
  });

  it("keeps a server folder on the server, and says why a sync hasn't happened", () => {
    const { rerender } = render(
      <LinkedFolderDetails
        status={{ ...base, kind: "server-only", macPath: null }}
        onLink={() => {}}
      />,
    );
    expect(
      screen.getByText("Folder on the Zendo server — files stay on the server"),
    ).toBeTruthy();
    rerender(
      <LinkedFolderDetails
        status={{ ...base, lastError: "The server didn't answer." }}
      />,
    );
    expect(
      screen.getByText(/Hasn't synced: The server didn't answer/),
    ).toBeTruthy();
  });

  it("renders nothing for local threads or no project", () => {
    const { container, rerender } = render(
      <LinkedFolderDetails status={{ ...base, kind: "local" }} />,
    );
    expect(container.textContent).toBe("");
    rerender(<LinkedFolderDetails status={{ ...base, kind: "none" }} />);
    expect(container.textContent).toBe("");
  });

  it("offers one choice for a first sync where dozens of files differ", () => {
    const onResolveMany = vi.fn();
    const differing = Array.from({ length: 12 }, (_, n) => ({
      path: `src/file-${n}.ts`,
      kind: "first-sync-differs" as const,
      macHash: `m${n}`,
      serverHash: `s${n}`,
    }));
    render(
      <LinkedFolderDetails
        status={{
          ...base,
          lastSync: {
            at: "2026-12-18T17:30:00",
            downloaded: 3,
            uploaded: 0,
            movedAside: 0,
            removedOnServer: 0,
            deferred: 0,
            conflicts: differing,
            skipped: [],
            removedTo: null,
            firstSync: true,
            sample: [],
          },
        }}
        onResolveMany={onResolveMany}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: /Use the server's for all 12 that differ — mine kept aside/,
      }),
    );
    expect(onResolveMany).toHaveBeenCalledWith(differing, "server");
  });

  it("asks once about a mass removal, with both ways forward", () => {
    const onMassRemoval = vi.fn();
    render(
      <LinkedFolderDetails
        status={{
          ...base,
          lastSync: {
            at: "2026-12-18T17:30:00",
            downloaded: 1,
            uploaded: 0,
            movedAside: 0,
            removedOnServer: 0,
            deferred: 0,
            conflicts: [],
            massRemoval: {
              paths: Array.from({ length: 25 }, (_, n) => `src/file-${n}.ts`),
              token: "t",
            },
            skipped: [],
            removedTo: null,
            firstSync: false,
            sample: [],
          },
        }}
        onMassRemoval={onMassRemoval}
      />,
    );
    expect(
      screen.getAllByText(/hasn't moved any of them/).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText(/Waiting on you/)).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: /keep mine and send them back up/ }),
    );
    expect(onMassRemoval).toHaveBeenCalledWith("restore");
    fireEvent.click(
      screen.getByRole("button", { name: /They were meant to go/ }),
    );
    expect(onMassRemoval).toHaveBeenCalledWith("move-aside");
  });
});

// The pill and the banner the way the provider puts them together:
// pill in the header, banner underneath, one open state between them.
function HeaderSync(props: LinkedFolderViewProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <LinkedFolderPillView {...props} open={open} onOpenChange={setOpen} />
      <LinkedFolderBannerView
        status={props.status}
        actionError={props.actionError}
        onOpen={() => setOpen(true)}
      />
    </>
  );
}

const syncedStatus: LinkedFolderStatus = {
  ...base,
  lastSync: {
    at: "2026-12-19T12:33:00",
    downloaded: 2,
    uploaded: 0,
    movedAside: 0,
    removedOnServer: 0,
    deferred: 0,
    conflicts: [],
    skipped: [],
    removedTo: null,
    firstSync: false,
    sample: ["index.html", "styles.css"],
  },
};

const conflictStatus: LinkedFolderStatus = {
  ...syncedStatus,
  lastSync: {
    ...syncedStatus.lastSync!,
    downloaded: 3,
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

describe("the header sync pill", () => {
  it("says a few words up top, and keeps the whole card behind a click", () => {
    render(
      <HeaderSync
        status={syncedStatus}
        onSync={() => {}}
        onServerOnly={() => {}}
      />,
    );
    const pill = screen.getByRole("button", {
      name: /Project folder sync: Synced .*12:33/,
    });
    expect(pill.getAttribute("data-linked-folder-pill")).toBe("synced");
    expect(pill.textContent).toMatch(/^Synced .*12:33/);
    // An ordinary sync never raises the banner, and the details
    // aren't sitting in the thread taking room.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/2 files came back here/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Sync now" })).toBeNull();

    fireEvent.click(pill);
    expect(
      screen.getByText(
        "Folder on this Mac — runs on the server, files come back to Documents/APP Test",
      ),
    ).toBeTruthy();
    expect(screen.getByText(/2 files came back here/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sync now" })).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: "Keep this project's files on the server only",
      }),
    ).toBeTruthy();
  });

  it("names each quiet state without claiming a sync that didn't happen", () => {
    const { rerender } = render(<HeaderSync status={base} />);
    expect(
      screen.getByRole("button", {
        name: /Project folder sync: Not synced yet/,
      }),
    ).toBeTruthy();
    rerender(<HeaderSync status={syncedStatus} busy />);
    expect(
      screen.getByRole("button", { name: /Project folder sync: Syncing…/ }),
    ).toBeTruthy();
    rerender(
      <HeaderSync status={{ ...base, kind: "server-only", macPath: null }} />,
    );
    expect(
      screen.getByRole("button", { name: /Project folder sync: Server only/ }),
    ).toBeTruthy();
    rerender(
      <HeaderSync
        status={{
          ...base,
          kind: "other-mac",
          macPath: null,
          otherMacPath: "/Users/alex/Documents/APP Test",
        }}
      />,
    );
    expect(
      screen.getByRole("button", { name: /Project folder sync: Other Mac/ }),
    ).toBeTruthy();
    // Quiet states never borrow the banner.
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sheds its words in a narrow header, not its meaning", () => {
    render(<HeaderSync status={conflictStatus} />);
    const pill = screen.getByRole("button", {
      name: /Needs attention, 2 files waiting/,
    });
    const label = [...pill.querySelectorAll("span")].find(
      (span) => span.textContent === "Needs attention",
    );
    // The header is the container, so a split pane counts as narrow.
    expect(label?.className).toContain("@max-[38rem]/thread-header:hidden");
    // The count has no such class: icon and number stay at any width.
    const count = [...pill.querySelectorAll("span")].find(
      (span) => span.textContent === "2",
    );
    expect(count?.className).not.toContain("hidden");
  });
});

describe("what needs Paul can't be walked past", () => {
  it("puts conflicts in a banner with the choices one click away", () => {
    const onResolve = vi.fn();
    render(<HeaderSync status={conflictStatus} onResolve={onResolve} />);
    const pill = screen.getByRole("button", {
      name: /Needs attention, 2 files waiting/,
    });
    expect(pill.getAttribute("data-linked-folder-pill")).toBe("attention");
    const banner = screen.getByRole("alert");
    expect(banner.textContent).toContain("2 files need your choice");
    expect(banner.textContent).toContain("rather than overwrite anything");
    // No dismiss button: the banner goes when the state clears.
    expect(screen.queryByRole("button", { name: /dismiss|close/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(screen.getByText(/index\.html changed in both places/)).toBeTruthy();
    fireEvent.click(
      screen.getAllByRole("button", {
        name: "Use the server's (mine is kept aside)",
      })[0],
    );
    expect(onResolve).toHaveBeenCalledWith(
      expect.objectContaining({ path: "index.html" }),
      "server",
    );
  });

  it("keeps the banner up while a retry syncs, and the pill says so", () => {
    render(<HeaderSync status={conflictStatus} busy />);
    expect(
      screen.getByRole("button", { name: /Project folder sync: Syncing…/ }),
    ).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(
      "2 files need your choice",
    );
  });

  it("banners a held mass removal, a missing folder and a failed sync", () => {
    const { rerender } = render(
      <HeaderSync
        status={{
          ...syncedStatus,
          lastSync: {
            ...syncedStatus.lastSync!,
            massRemoval: {
              paths: Array.from({ length: 25 }, (_, n) => `src/file-${n}.ts`),
              token: "t",
            },
          },
        }}
      />,
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "25 files vanished from the server at once",
    );
    expect(
      screen.getByRole("button", { name: /Needs attention, 25 files waiting/ }),
    ).toBeTruthy();

    rerender(
      <HeaderSync status={{ ...syncedStatus, macFolderMissing: true }} />,
    );
    expect(
      screen.getByRole("button", {
        name: /Project folder sync: Folder missing/,
      }),
    ).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(
      "isn't on this Mac any more, so this folder isn't syncing",
    );

    rerender(
      <HeaderSync
        status={{ ...base, lastError: "The server didn't answer." }}
      />,
    );
    expect(
      screen.getByRole("button", { name: /Project folder sync: Sync failed/ }),
    ).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(
      "This folder hasn't synced: The server didn't answer.",
    );
    expect(screen.getByRole("button", { name: "Open sync" })).toBeTruthy();
  });

  it("banners a refused press in the server's own words", () => {
    render(
      <HeaderSync
        status={base}
        actionError="The sync didn't finish: This action is not enabled for Cloud threads. Press Sync now to try again."
        onSync={() => {}}
      />,
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "not enabled for Cloud threads",
    );
    expect(
      screen.getByRole("button", {
        name: /Project folder sync: Needs attention/,
      }),
    ).toBeTruthy();
  });
});

// Paul marked the spot himself, in the empty header space left of
// Oracle, and the complaint was the box above the composer. A
// component test can't see either place, so pin both in the source:
// the pill renders before Oracle in the header actions, the provider
// wraps the header (that's what puts the banner underneath it), and
// the prompt area doesn't render folder sync at all any more.
describe("where folder sync lives", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const read = (name: string) =>
    readFileSync(
      join(here, "..", "..", "views", "thread-detail", name),
      "utf8",
    );

  it("puts the pill left of Oracle, with the provider around the header", () => {
    const view = read("ThreadDetailView.tsx");
    const pill = view.indexOf("<LinkedFolderPill />");
    expect(pill).toBeGreaterThan(-1);
    expect(pill).toBeLessThan(view.indexOf("<ThreadOracleButton"));
    expect(pill).toBeLessThan(view.indexOf("<ThreadReceiptButton"));
    expect(pill).toBeLessThan(view.indexOf("<ThreadShareButton"));
    const provider = view.indexOf("<LinkedFolderProvider");
    expect(provider).toBeGreaterThan(-1);
    expect(view.indexOf("{timelineHeader}", provider)).toBeGreaterThan(
      provider,
    );
    expect(view).toContain('enabled={thread.executionTarget === "cloud"}');
    expect(view).toContain("threadStatus={thread.status}");
  });

  it("leaves nothing above the composer", () => {
    const promptArea = read("ThreadDetailPromptArea.tsx");
    expect(promptArea).not.toContain("<LinkedFolder");
    expect(promptArea).not.toContain(
      'from "@/components/thread/LinkedFolderNotice"',
    );
  });

  it("makes the thread header the container the pill measures", () => {
    expect(read("ThreadDetailHeader.tsx")).toContain(
      "@container/thread-header",
    );
  });
});
