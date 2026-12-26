// @vitest-environment jsdom
//
// The provider's triggers, and what a refusal looks like. Build 66
// moved the face of this from a card above the composer to a header
// pill with a banner under it; these tests drive that exact shape —
// provider around a header, pill inside it — so the move can't have
// quietly dropped a trigger or hidden a refusal behind a click.
//
// Build 64 failed on Paul's MacBook with a card that read correctly:
// every sync POST was refused by the cloud-thread guard with a 409, and
// the card turned a non-OK answer into null, so opening the thread, a
// turn finishing and pressing Sync now all looked exactly like nothing
// happening. These tests drive the real component against a fake Mac
// server and check both halves — the triggers really do POST, and a
// refusal lands in the banner in plain words, unclicked.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LinkedFolderStatus } from "@/lib/linked-folder";

const server = vi.hoisted(() => ({
  calls: [] as Array<{ path: string; method: string }>,
  syncAnswer: null as (() => Response) | null,
  status: null as LinkedFolderStatus | null,
}));

const linked: LinkedFolderStatus = {
  kind: "linked",
  projectId: "p1",
  macPath: "/Users/paulcroft/Documents/test",
  serverPath: null,
  otherMacPath: null,
  macFolderMissing: false,
  lastSync: null,
  lastError: null,
};
const synced: LinkedFolderStatus = {
  ...linked,
  serverPath: "/code/test",
  lastSync: {
    at: "2026-12-19T10:12:00",
    downloaded: 1,
    uploaded: 0,
    movedAside: 0,
    removedOnServer: 0,
    deferred: 0,
    conflicts: [],
    skipped: [],
    removedTo: null,
    firstSync: true,
    sample: ["index.html"],
  },
};

vi.mock("@/lib/app-surface", () => ({
  fetchWithAppSurface: async (path: string, init?: RequestInit) => {
    server.calls.push({ path, method: init?.method ?? "GET" });
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    if (path.endsWith("/sync"))
      return server.syncAnswer ? server.syncAnswer() : json(synced);
    return json(server.status ?? linked);
  },
}));
vi.mock("@/hooks/useLocalPathPicker", () => ({
  usePathPickerHost: () => ({
    canUseNativeFolderPicker: false,
    clientHostId: null,
    hostId: null,
    hostName: null,
  }),
}));

import { LinkedFolderPill, LinkedFolderProvider } from "./LinkedFolderNotice";

// The thread's shape in miniature: a header with the pill in its
// actions, wrapped by the provider that renders the banner under it.
function ThreadHeader(props: {
  threadId: string;
  threadStatus: string;
  enabled?: boolean;
}) {
  return (
    <LinkedFolderProvider
      threadId={props.threadId}
      threadStatus={props.threadStatus}
      enabled={props.enabled}
    >
      <header>
        <LinkedFolderPill />
        <button type="button">Oracle</button>
      </header>
    </LinkedFolderProvider>
  );
}

const syncPosts = () =>
  server.calls.filter((c) => c.method === "POST" && c.path.endsWith("/sync"));

beforeEach(() => {
  server.calls = [];
  server.syncAnswer = null;
  server.status = null;
});
afterEach(cleanup);

describe("LinkedFolderProvider sync triggers", () => {
  it("syncs when the thread opens, and again when a turn finishes", async () => {
    const view = render(<ThreadHeader threadId="thr_1" threadStatus="idle" />);
    await waitFor(() => expect(syncPosts()).toHaveLength(1));
    // Up top it says a few words; what moved is behind the click.
    const pill = await screen.findByRole("button", {
      name: /Project folder sync: Synced/,
    });
    expect(screen.queryByText(/1 file came back here/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(pill);
    expect(await screen.findByText(/1 file came back here/)).toBeTruthy();

    // An ordinary cloud turn: active, then idle. That's a run
    // finishing as far as the folder is concerned.
    view.rerender(<ThreadHeader threadId="thr_1" threadStatus="active" />);
    view.rerender(<ThreadHeader threadId="thr_1" threadStatus="idle" />);
    await waitFor(() => expect(syncPosts()).toHaveLength(2));
  });

  it("shows the server's refusal in a banner, without anyone clicking", async () => {
    server.syncAnswer = () =>
      new Response(
        JSON.stringify({
          message:
            "This action is not enabled for Cloud threads. Native execution is blocked.",
          code: "cloudroom_unsupported",
        }),
        { status: 409, headers: { "Content-Type": "application/json" } },
      );
    render(<ThreadHeader threadId="thr_1" threadStatus="idle" />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/The sync didn't finish/);
    expect(alert.textContent).toMatch(/not enabled for Cloud threads/);
    expect(alert.textContent).toMatch(/Press Sync now to try again/);
    // The banner opens the details, and Sync now is usable again
    // there, not stuck on Syncing…
    fireEvent.click(screen.getByRole("button", { name: "Open sync" }));
    expect(
      (screen.getByRole("button", { name: "Sync now" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("Sync now posts, and says Syncing… while it waits", async () => {
    render(<ThreadHeader threadId="thr_1" threadStatus="idle" />);
    await waitFor(() => expect(syncPosts()).toHaveLength(1));
    let release: (value: Response) => void = () => {};
    server.syncAnswer = () =>
      new Promise<Response>((resolve) => {
        release = resolve;
      }) as unknown as Response;
    fireEvent.click(
      screen.getByRole("button", { name: /Project folder sync: Synced/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));
    expect(
      await screen.findByRole("button", { name: "Syncing…" }),
    ).toBeTruthy();
    // The pill up top says it too, while the popover stays open.
    expect(
      screen.getByRole("button", { name: /Project folder sync: Syncing…/ }),
    ).toBeTruthy();
    release(
      new Response(JSON.stringify(synced), {
        headers: { "Content-Type": "application/json" },
      }),
    );
    await waitFor(() => expect(syncPosts()).toHaveLength(2));
    expect(
      await screen.findByRole("button", { name: "Sync now" }),
    ).toBeTruthy();
  });

  it("syncs the new thread when the header survives a thread switch", async () => {
    const view = render(<ThreadHeader threadId="thr_1" threadStatus="idle" />);
    await waitFor(() => expect(syncPosts()).toHaveLength(1));
    view.rerender(<ThreadHeader threadId="thr_2" threadStatus="idle" />);
    await waitFor(() =>
      expect(syncPosts().some((c) => c.path.includes("/threads/thr_2/"))).toBe(
        true,
      ),
    );
  });

  it("opening a check child attempts no sync at all", async () => {
    server.status = { ...linked, kind: "none", macPath: null };
    const view = render(<ThreadHeader threadId="thr_check" threadStatus="active" />);
    await waitFor(() => expect(server.calls).toHaveLength(1));
    view.rerender(<ThreadHeader threadId="thr_check" threadStatus="idle" />);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(syncPosts()).toEqual([]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: /Project folder/ })).toBeNull();
  });

  it("doesn't even ask for a local thread", async () => {
    render(
      <ThreadHeader threadId="thr_1" threadStatus="idle" enabled={false} />,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(server.calls).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /Project folder/ })).toBeNull();
    // The rest of the header is untouched.
    expect(screen.getByRole("button", { name: "Oracle" })).toBeTruthy();
  });
});
