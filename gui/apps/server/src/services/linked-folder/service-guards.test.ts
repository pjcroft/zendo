// Two service-level guards the cross-review asked for (build 64).
// Neither needs a database to mean something: one decides whether a
// sync request may join the sync already running, the other decides
// whether a finished sync may still write its record. Both were wrong
// in ways Paul would have read as Zendo lying to him — an answer he
// just gave swallowed by a sync already running, and a folder he'd
// just relinked quietly reverting to the old one.
import { describe, expect, it } from "vitest";
import {
  applySyncOutcome,
  isProjectSyncWorkspace,
  shouldJoinSync,
  type LinkRecord,
} from "./service.js";

describe("shouldJoinSync", () => {
  it("lets an ordinary request join the sync already running", () => {
    expect(shouldJoinSync({}, { hasAnswer: false })).toBe(true);
  });

  it("never swallows an answer Paul just gave, or joins nothing", () => {
    expect(shouldJoinSync({}, { hasAnswer: true })).toBe(false);
    expect(shouldJoinSync(undefined, { hasAnswer: false })).toBe(false);
  });
});

describe("applySyncOutcome", () => {
  const record: LinkRecord = {
    version: 1,
    projectId: "p1",
    mode: "linked",
    macPath: "/Users/alex/Documents/APP Test",
    serverPath: "/code/APP-Test",
    manifest: {},
    lastSync: null,
    lastError: null,
    adopted: true,
  };
  const started = { macPath: record.macPath, mode: record.mode };

  it("applies only the sync's own fields to the record as it stands", () => {
    const next = applySyncOutcome(record, started, {
      manifest: { "app.ts": { hash: "a", size: 1, exec: false } },
      lastError: null,
    });
    expect(next?.manifest).toHaveProperty("app.ts");
    // Not the sync's field; the sync doesn't get to lose it.
    expect(next?.adopted).toBe(true);
  });

  it("drops the outcome when Paul relinked while the sync ran", () => {
    const relinked = {
      ...record,
      macPath: "/Users/alex/Documents/APP Test Two",
      manifest: null,
    };
    expect(
      applySyncOutcome(relinked, started, {
        manifest: { "app.ts": { hash: "a", size: 1, exec: false } },
      }),
    ).toBeNull();
  });

  it("drops the outcome when Paul put the project on the server only", () => {
    expect(
      applySyncOutcome({ ...record, mode: "server-only" }, started, {
        lastError: "the server didn't answer",
      }),
    ).toBeNull();
    expect(applySyncOutcome(null, started, { lastError: null })).toBeNull();
  });
});

describe("isProjectSyncWorkspace", () => {
  it("accepts only the project's own registered folder", () => {
    expect(isProjectSyncWorkspace("proj_1", { shape: "project", workspace_id: "bb_proj_1", path: "/code/anything" })).toBe(true);
    for (const workspace of [
      { shape: "project", workspace_id: "at-check-0123", path: "/code/test" },
      { shape: "chat", workspace_id: "chat_abc", path: "/code/.chats/cr_1" },
      { shape: "root", workspace_id: "legacy", path: "/code" },
      { shape: "project", workspace_id: "legacy", path: "/code/example" },
      { shape: "project", workspace_id: "bb_proj_2", path: "/code/test" },
      { shape: "project", workspace_id: "subfolder", path: "/code/test/src" },
      { path: "/code/test" },
      null,
    ]) expect(isProjectSyncWorkspace("proj_1", workspace)).toBe(false);
  });
});
