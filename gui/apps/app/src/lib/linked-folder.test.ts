// The sync line has to be true, especially when the news is bad
// (build 64 cross-review). The first version ignored conflicts
// entirely, so a sync that stopped and waited for Paul could read as
// "both folders already matched", and it called every deferred file
// "still changing" — including the ones that would never clear.
import { describe, expect, it } from "vitest";
import {
  syncLine,
  syncPillState,
  type LinkedFolderStatus,
} from "./linked-folder";

const status = (
  lastSync: Partial<NonNullable<LinkedFolderStatus["lastSync"]>>,
): LinkedFolderStatus => ({
  kind: "linked",
  projectId: "p1",
  macPath: "/Users/alex/Documents/APP Test",
  serverPath: "/code/APP-Test",
  otherMacPath: null,
  lastError: null,
  lastSync: {
    at: "2026-12-18T17:30:00",
    downloaded: 0,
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
    sample: [],
    ...lastSync,
  },
});

describe("syncLine", () => {
  it("leads with conflicts instead of claiming the folders matched", () => {
    const line = syncLine(
      status({
        conflicts: [
          {
            path: "app.ts",
            kind: "both-changed",
            macHash: "a",
            serverHash: "b",
          },
        ],
      }),
    );
    expect(line).toMatch(/^Waiting on you: stopped on 1 file that needs/);
    expect(line).not.toContain("already matched");
  });

  it("still reports the rest of the sync behind what needs Paul", () => {
    const line = syncLine(
      status({
        downloaded: 4,
        massRemoval: { paths: ["a.ts", "b.ts"], token: "t" },
      }),
    );
    expect(line).toMatch(/^Waiting on you: 2 files vanished from the server/);
    expect(line).toContain("hasn't moved any of them");
    expect(line).toContain("4 files came back here");
  });

  it("doesn't promise a deferred file is still changing", () => {
    const line = syncLine(status({ deferred: 2 }));
    expect(line).toContain("weren't carried this time");
    expect(line).not.toContain("still changing");
  });

  it("reports a server removal, and the true skipped count", () => {
    const line = syncLine(
      status({
        removedOnServer: 1,
        // The record caps the list at 100; the count Paul reads isn't
        // the length of what's left.
        skipped: [{ path: "src", reason: "unreadable", side: "server" }],
        skippedCount: 143,
      }),
    );
    expect(line).toContain("removed on the server at your say-so");
    expect(line).toContain("143 files skipped");
    expect(line).toContain("src: couldn't be read");
  });

  it("only says the folders matched when nothing at all is waiting", () => {
    expect(syncLine(status({}))).toContain("both folders already matched");
  });
});

// The pill's few words, and when a banner has to back them up. The
// rule the move up top has to keep: anything waiting on Paul carries
// a banner sentence, and nothing else does.
describe("syncPillState", () => {
  it("keeps an ordinary sync to a few words, with no banner", () => {
    const pill = syncPillState(status({ downloaded: 2 }));
    expect(pill.tone).toBe("synced");
    expect(pill.label).toMatch(/^Synced .*(5:30|17:30)/);
    expect(pill.attention).toBeNull();
    expect(pill.count).toBeNull();
  });

  it("counts conflicts and a held mass removal together", () => {
    const pill = syncPillState(
      status({
        conflicts: [
          { path: "a.ts", kind: "both-changed", macHash: "a", serverHash: "b" },
        ],
        massRemoval: { paths: ["b.ts", "c.ts", "d.ts"], token: "t" },
      }),
    );
    expect(pill).toMatchObject({
      tone: "attention",
      label: "Needs attention",
      count: 4,
    });
    expect(pill.attention?.banner).toContain(
      "1 file needs your choice, and 3 more vanished",
    );
    expect(pill.attention?.banner).toContain(
      "hasn't overwritten or moved any of them",
    );
    expect(pill.attention?.actionLabel).toBe("Review");
  });

  it("says Syncing… in flight without dropping the banner underneath", () => {
    const pill = syncPillState(
      status({
        conflicts: [
          { path: "a.ts", kind: "both-changed", macHash: "a", serverHash: "b" },
        ],
      }),
      { busy: true },
    );
    expect(pill.label).toBe("Syncing…");
    expect(pill.attention?.banner).toContain("1 file needs your choice");
  });

  it("puts a missing folder ahead of an old conflict, because nothing syncs", () => {
    const pill = syncPillState({
      ...status({
        conflicts: [
          { path: "a.ts", kind: "both-changed", macHash: "a", serverHash: "b" },
        ],
      }),
      macFolderMissing: true,
    });
    expect(pill).toMatchObject({ tone: "failed", label: "Folder missing" });
    expect(pill.attention?.banner).toContain(
      "Documents/APP Test isn't on this Mac",
    );
  });

  it("never calls a server-only or other-Mac folder synced", () => {
    expect(
      syncPillState({ ...status({}), kind: "server-only", macPath: null }),
    ).toMatchObject({ tone: "quiet", label: "Server only", attention: null });
    expect(
      syncPillState({ ...status({}), kind: "other-mac", macPath: null }),
    ).toMatchObject({ tone: "quiet", label: "Other Mac", attention: null });
  });

  it("lets a fresh refusal outrank an old conflict in the banner", () => {
    const pill = syncPillState(
      status({
        conflicts: [
          { path: "a.ts", kind: "both-changed", macHash: "a", serverHash: "b" },
        ],
      }),
      { actionError: "The sync didn't finish: refused." },
    );
    expect(pill.attention?.banner).toBe("The sync didn't finish: refused.");
  });

  it("banners a deferred file's sync as ordinary — it waits for the next one", () => {
    expect(syncPillState(status({ deferred: 2 })).attention).toBeNull();
  });
});
