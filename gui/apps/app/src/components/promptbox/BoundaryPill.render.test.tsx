// @vitest-environment jsdom
// The pill Paul couldn't find on 2026-12-20. The Core had the boundary
// all along and answered instantly; the pill had asked during
// provisioning, when the GUI server returns null because the thread
// has no session yet, and it cached that null for 15 seconds with no
// polling and nothing to invalidate it. A brand-new thread therefore
// lost its only route to "Allow another folder…" for the first
// sitting, which is exactly when he wants it. These tests mount the
// pill once and never remount it: switching away and back was the
// accidental workaround, so a test that remounts would pass on the
// broken code.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/app-surface", () => ({ fetchWithAppSurface: mocks.fetch }));

import { BoundaryPill } from "./BoundaryPill";

// Paul's thread as the server recorded it that evening: a server-only
// project that used to be linked (he unlinked /Volumes/Storage himself
// after sync refused it), Project only, no extra folders. The pill
// can't tell it was ever linked, which is the point — nothing about
// this thread was special, and the grant he wanted has to be reachable.
const report = {
  boundary: { mode: "project", folders: [] },
  workspace: "/code/Storage",
  workspace_shape: "project",
  scratch: "/scratch",
  enforced: true,
  unenforced_reason: null,
  running: true,
  busy: false,
  grants: [
    {
      id: "g1",
      device: "gmtek",
      slug: "storage",
      folder: "/",
      mode: "rw",
      target: "/code/grants/gmtek-storage",
    },
  ],
};

type Answer = { ok: boolean; body: unknown };
const json = (body: unknown): Answer => ({ ok: true, body });
const failed = (message: string): Answer => ({ ok: false, body: { message } });

/** The boundary route's answers, in order; the last one repeats, the
 *  way the real route keeps answering the same boundary. */
function answers(...sequence: Answer[]) {
  let next = 0;
  mocks.fetch.mockImplementation(async (url: string) => {
    expect(url).toBe("/api/v1/cloudroom/threads/thr_fresh/boundary");
    const answer = sequence[Math.min(next++, sequence.length - 1)];
    return { ok: answer.ok, json: async () => answer.body };
  });
}

const clients: QueryClient[] = [];
function mountPill() {
  // The app's client retries only transient network reads; a boundary
  // 500 isn't one. Everything that decides caching here — stale time
  // and the refetch interval — is the pill's own, not the client's.
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <BoundaryPill threadId="thr_fresh" />
    </QueryClientProvider>,
  );
}

beforeEach(() => { mocks.fetch.mockReset(); });
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
});

describe("BoundaryPill on a thread that isn't ready yet", () => {
  it("a fresh thread gets its pill without switching away and back", async () => {
    // Provisioning: no session yet, so the GUI server says null twice
    // before the Core can report the boundary it had all along.
    answers(json(null), json(null), json(report));
    mountPill();

    // The spot isn't empty while it waits, and it doesn't claim a
    // boundary nobody has reported yet.
    expect(await screen.findByText("Boundary…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Project only/ })).toBeNull();

    // No rerender, no remount, no focus event: the pill has to ask
    // again by itself. On the broken code this times out, because the
    // first null was the only answer it ever went looking for.
    const pill = await screen.findByRole(
      "button",
      { name: /Project only/ },
      { timeout: 10_000 },
    );
    expect(mocks.fetch.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(screen.queryByText("Boundary…")).toBeNull();

    // And the capability that was unreachable is reachable, with the
    // grant Paul was trying to allow listed in the browser.
    fireEvent.click(pill);
    fireEvent.click(await screen.findByRole("button", { name: "Allow another folder…" }));
    expect(await screen.findByRole("button", { name: /gmtek \/ storage/ })).toBeTruthy();
  });

  it("a failed boundary request says so in that spot, and clicking retries", async () => {
    answers(failed("The Core didn't answer."), json(report));
    mountPill();

    const retry = await screen.findByRole("button", { name: /Couldn't read boundary/ });
    expect(retry.getAttribute("title")).toContain("The Core didn't answer.");
    expect(retry.getAttribute("title")).toContain("try again");

    fireEvent.click(retry);
    expect(await screen.findByRole("button", { name: /Project only/ })).toBeTruthy();
    expect(screen.queryByText("Couldn't read boundary")).toBeNull();
  });

  it("a boundary it already read isn't taken away by a later failure", async () => {
    // Opening the popover refetches. If that read fails, the last
    // boundary the Core reported stays on screen rather than the
    // control vanishing mid-sitting.
    answers(json(report), failed("The Core didn't answer."));
    mountPill();

    fireEvent.click(await screen.findByRole("button", { name: /Project only/ }));
    await waitFor(() => expect(mocks.fetch.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(await screen.findByRole("button", { name: "Allow another folder…" })).toBeTruthy();
    expect(screen.queryByText("Couldn't read boundary")).toBeNull();
  });

  it("a real boundary stops the polling", async () => {
    answers(json(report));
    mountPill();
    expect(await screen.findByRole("button", { name: /Project only/ })).toBeTruthy();

    // Longer than the 1.5s provisioning beat. Established threads were
    // never the problem, and they shouldn't pay for the fix with a
    // boundary request every second and a half.
    await new Promise((resolve) => setTimeout(resolve, 1_900));
    expect(mocks.fetch.mock.calls.length).toBe(1);
  });

  // Build 79: the widen Paul needed on 2026-12-22. His thread sat in one
  // project, the work in a sibling project he'd just created, and the
  // browser offered grants and a raw /code listing — the project itself
  // was in there under its folder name, between the grants tree and the
  // sync sidecars, and neither he nor the agent found it. The Core now
  // names its projects in the report, and one click on the name has to
  // send exactly the widened boundary: custom mode, the project's real
  // path added, nothing else touched.
  it("a project the Core names is one click from the browser, and the click widens by its path", async () => {
    const withProjects = {
      ...report,
      projects: [
        { name: "Sumi-landing-page", path: "/code/Sumi-landing-page" },
        { name: "Zendo-landing-page", path: "/code/Zendo-landing-page" },
      ],
    };
    const widened = {
      ...withProjects,
      boundary: { mode: "custom", folders: ["/code/Sumi-landing-page"] },
      running: true,
      pending: true,
    };
    const sent: { url: string; init?: { method?: string; body?: string } }[] = [];
    mocks.fetch.mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
      sent.push({ url, init });
      const body = init?.method === "POST" ? widened : withProjects;
      return { ok: true, json: async () => body };
    });
    mountPill();

    fireEvent.click(await screen.findByRole("button", { name: /Project only/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Allow another folder…" }));
    expect(await screen.findByText("Projects on this server")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /Sumi-landing-page/ }));

    await waitFor(() => expect(sent.some((call) => call.init?.method === "POST")).toBe(true));
    const post = sent.find((call) => call.init?.method === "POST");
    expect(post?.url).toBe("/api/v1/cloudroom/threads/thr_fresh/boundary");
    expect(JSON.parse(post?.init?.body ?? "{}")).toEqual({
      mode: "custom",
      folders: ["/code/Sumi-landing-page"],
    });
    // And what the pill then shows is the Core's answer, not the click's
    // hope: the folder is in the boundary it reports back.
    expect(await screen.findByText("/code/Sumi-landing-page")).toBeTruthy();
  });
});
