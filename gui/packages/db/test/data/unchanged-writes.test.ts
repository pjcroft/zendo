import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { noopNotifier, type DbNotifier } from "../../src/notifier.js";
import { threads } from "../../src/schema.js";
import { createThread, updateThread } from "../../src/data/threads.js";
import { createProject } from "../../src/data/projects.js";
import { upsertHost } from "../../src/data/hosts.js";
import { replaceStoredThreadTabs } from "../../src/data/thread-tabs.js";
import { overwriteStoredUiPreference, replaceStoredUiPreference } from "../../src/data/ui-preferences.js";
import { deletedThreadAt, recordDeletedThread } from "../../src/data/deleted-threads.js";
import { createMigratedConnection } from "../helpers/migrated-connection.js";

// Build 56: a write that changes nothing broadcasts nothing and keeps its
// revision. Every broadcast costs the renderer a round of invalidations,
// and clients re-save tabs and read state constantly.
describe("unchanged writes", () => {
  function setup() {
    const db = createMigratedConnection();
    const host = upsertHost(db, noopNotifier, { name: "h" });
    const { project } = createProject(db, noopNotifier, {
      name: "p", source: { type: "local_path", hostId: host.id, path: "/tmp/x" },
    });
    const thread = createThread(db, noopNotifier, { projectId: project.id, providerId: "codex" });
    const notifier: DbNotifier = { ...noopNotifier, notifyThread: vi.fn(), notifySystem: vi.fn() };
    return { db, thread, notifier };
  }

  it("keeps tabs revision and stays silent for the same tabs, key order aside", () => {
    const { db, thread } = setup();
    expect(replaceStoredThreadTabs(db, { threadId: thread.id, expectedRevision: 0, tabsJson: '[{"id":"a","kind":"file"}]' }))
      .toEqual({ outcome: "updated", revision: 1 });
    expect(replaceStoredThreadTabs(db, { threadId: thread.id, expectedRevision: 1, tabsJson: '[{"kind":"file","id":"a"}]' }))
      .toEqual({ outcome: "unchanged", revision: 1 });
    expect(replaceStoredThreadTabs(db, { threadId: thread.id, expectedRevision: 1, tabsJson: "[]" }))
      .toEqual({ outcome: "updated", revision: 2 });
  });

  it("does the same for preferences, resets included", () => {
    const { db } = setup();
    expect(replaceStoredUiPreference(db, { key: "k", expectedRevision: 0, valueJson: '{"a":1}' }).outcome).toBe("updated");
    expect(replaceStoredUiPreference(db, { key: "k", expectedRevision: 1, valueJson: '{"a":1}' }))
      .toEqual({ outcome: "unchanged", revision: 1 });
    expect(overwriteStoredUiPreference(db, { key: "k", valueJson: '{"a":1}' })).toEqual({ revision: 1, changed: false });
    expect(overwriteStoredUiPreference(db, { key: "k", valueJson: '{"a":2}' })).toEqual({ revision: 2, changed: true });
  });

  it("broadcasts nothing for an unchanged title or a re-read thread", () => {
    const { db, thread, notifier } = setup();
    updateThread(db, notifier, thread.id, { title: "Name" });
    expect(notifier.notifyThread).toHaveBeenCalledTimes(1);
    const before = db.select().from(threads).where(eq(threads.id, thread.id)).get()!;
    updateThread(db, notifier, thread.id, { title: "Name" });
    expect(notifier.notifyThread).toHaveBeenCalledTimes(1);
    expect(db.select().from(threads).where(eq(threads.id, thread.id)).get()!.updatedAt).toBe(before.updatedAt);

    // Unread to read is a transition and broadcasts; read again isn't,
    // though the newer time still lands for the divider.
    db.update(threads).set({ latestAttentionAt: 5_000, lastReadAt: 1_000 }).where(eq(threads.id, thread.id)).run();
    updateThread(db, notifier, thread.id, { lastReadAt: 6_000 });
    expect(notifier.notifyThread).toHaveBeenCalledTimes(2);
    updateThread(db, notifier, thread.id, { lastReadAt: 7_000 });
    expect(notifier.notifyThread).toHaveBeenCalledTimes(2);
    expect(db.select().from(threads).where(eq(threads.id, thread.id)).get()!.lastReadAt).toBe(7_000);
  });

  it("remembers a deleted thread once, with its first time", () => {
    const { db, thread } = setup();
    expect(deletedThreadAt(db, thread.id)).toBeNull();
    recordDeletedThread(db, thread.id, 123);
    recordDeletedThread(db, thread.id, 999);
    expect(deletedThreadAt(db, thread.id)).toBe(123);
  });
});
