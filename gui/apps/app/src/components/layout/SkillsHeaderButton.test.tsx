// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchWithAppSurface } from "@/lib/app-surface";
import { SkillsHeaderButton } from "./SkillsHeaderButton";

vi.mock("@/lib/app-surface", () => ({ fetchWithAppSurface: vi.fn() }));
const fetchSkills = vi.mocked(fetchWithAppSurface);
const fixture = {
  tierA: [{ name: "room-cli", info: "Zendo controls", on: true }],
  tierB: [
    { name: "docx", info: "Word documents", on: false },
    { name: "pdf", info: "PDF documents", on: true },
  ],
  extras: [{ name: "another-skill", info: "An active extra", on: true }],
  parked: [{ name: "old-skill", info: "A parked cut", on: false }],
};

function mount() {
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><SkillsHeaderButton /></QueryClientProvider>);
  expect(fetchSkills).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Skills" }));
}

afterEach(() => {
  cleanup();
  fetchSkills.mockReset();
});

describe("Skills header panel", () => {
  it("renders the four groups in order with live badges and the parked Tier B wake command", async () => {
    fetchSkills.mockResolvedValue(Response.json(fixture));
    mount();
    const panel = await screen.findByRole("dialog", { name: "Skills" });
    await within(panel).findByText("room-cli");
    expect(fetchSkills).toHaveBeenCalledWith("/api/v1/cloudroom/skills", { signal: expect.any(AbortSignal) });
    const sections = within(panel).getAllByRole("region");
    expect(sections.map((section) => section.getAttribute("aria-label"))).toEqual([
      "Tier A — always on", "Tier B — off by default", "Also active", "Parked cuts",
    ]);
    for (const [name, info, badge] of [
      ["room-cli", "Zendo controls", "On"],
      ["docx", "Word documents", "Off"],
      ["pdf", "PDF documents", "On"],
      ["another-skill", "An active extra", "On"],
      ["old-skill", "A parked cut", "Off"],
    ]) {
      const row = within(panel).getByText(name).closest("li")!;
      expect(within(row).getByText(info)).toBeTruthy();
      expect(within(row).getByText(badge)).toBeTruthy();
    }
    expect(within(sections[1]!).getByText("skill-on docx")).toBeTruthy();
    expect(within(sections[1]!).queryByText("skill-on pdf")).toBeNull();
    expect(within(panel).queryByRole("switch")).toBeNull();
  });

  it("says plainly when the endpoint returns an error", async () => {
    fetchSkills.mockResolvedValue(Response.json({ message: "Core unavailable" }, { status: 503 }));
    mount();
    expect((await screen.findByRole("alert")).textContent).toBe("Couldn’t load skills from the server.");
    expect(screen.queryByRole("region")).toBeNull();
  });
});
