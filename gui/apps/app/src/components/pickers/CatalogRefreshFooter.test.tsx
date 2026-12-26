// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  parseCatalogRefreshReport,
  refreshModelCatalogs,
} from "@/lib/catalog-refresh";
import { createQueryClientTestHarness } from "@/test/queryClientTestHarness";
import {
  CatalogRefreshFooter,
  CatalogRefreshReportView,
} from "./CatalogRefreshFooter";

vi.mock("@/lib/catalog-refresh", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/catalog-refresh")>();
  return { ...original, refreshModelCatalogs: vi.fn() };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// The Core's build-77 answer, in its real shape (core commit
// 99f42930): top-level claude_version, per harness { models, at,
// error? }, Claude's version snapshot on the claude entry too, Pi
// duplicated under "openrouter", Antigravity's saved-list stamp as
// saved_models_at / saved_models_age_ms.
const NOW = Date.parse("2026-12-21T12:00:00Z");
const CORE_ANSWER = {
  version: 1,
  refreshed_at: NOW,
  claude_version: { state: "waiting", installed: "2.0.0", target: "2.1.0", error: null },
  harnesses: {
    claude: {
      models: 17,
      at: NOW - 5_000,
      version: { state: "waiting", installed: "2.0.0", target: "2.1.0" },
    },
    codex: { models: 9, at: NOW - 4_000 },
    opencode: { models: 42, at: NOW - 3_000, error: "OpenCode didn't answer", stale: true },
    pi: { models: 321, at: NOW - 2_000, source: "openrouter" },
    openrouter: { models: 321, at: NOW - 2_000, source: "openrouter" },
    antigravity: {
      models: 12,
      at: NOW - 1_000,
      saved_models_at: Date.parse("2026-12-18T09:30:00Z"),
      saved_models_age_ms: 267_000_000,
    },
  },
};

describe("CatalogRefreshReportView", () => {
  it("renders one line per harness, with counts and times", () => {
    const report = parseCatalogRefreshReport(CORE_ANSWER, NOW);
    render(<CatalogRefreshReportView report={report} now={NOW} />);
    expect(screen.getByText(/Claude Code — 17 models · just now/)).toBeTruthy();
    expect(screen.getByText(/Codex — 9 models · just now/)).toBeTruthy();
  });

  it("puts Claude's waiting update on its line", () => {
    const report = parseCatalogRefreshReport(CORE_ANSWER, NOW);
    render(<CatalogRefreshReportView report={report} now={NOW} />);
    expect(
      screen.getByText(/Claude Code — 17 models · just now · update waiting \(2\.0\.0 → 2\.1\.0\)/),
    ).toBeTruthy();
  });

  it("is honest about Pi: catalogue refreshed, picker still shows only the ticked models", () => {
    const report = parseCatalogRefreshReport(CORE_ANSWER, NOW);
    render(<CatalogRefreshReportView report={report} now={NOW} />);
    expect(
      screen.getByText(
        "Pi — catalogue refreshed · 321 available · just now · the picker still shows only your ticked models",
      ),
    ).toBeTruthy();
  });

  it("renders Antigravity's two-part line: CLI checked now, sign-in list from its saved date", () => {
    const report = parseCatalogRefreshReport(CORE_ANSWER, NOW);
    render(<CatalogRefreshReportView report={report} now={NOW} />);
    const line = screen.getByText(/Antigravity — 12 models/);
    expect(line.textContent).toContain("CLI checked just now");
    expect(line.textContent).toContain("sign-in list from Dec 18");
    expect(line.textContent).toContain("sign in again to refresh that half");
  });

  it("does not double-report Pi, which the Core sends under both pi and openrouter", () => {
    const report = parseCatalogRefreshReport(CORE_ANSWER, NOW);
    expect(report.harnesses.filter((h) => h.id === "pi")).toHaveLength(1);
    expect(report.harnesses).toHaveLength(5);
  });

  it("says so when Pi's answer is the Core's last good catalogue, not a fresh fetch", () => {
    const stale = parseCatalogRefreshReport(
      { harnesses: { pi: { models: 300, at: NOW - 3_600_000, stale: true, source: "openrouter" } } },
      NOW,
    );
    render(<CatalogRefreshReportView report={stale} now={NOW} />);
    expect(
      screen.getByText(/Pi — refresh failed, showing the last good catalogue · 300 available/),
    ).toBeTruthy();
  });

  it("shows a failed harness's error on its line instead of a count", () => {
    const report = parseCatalogRefreshReport(CORE_ANSWER, NOW);
    render(<CatalogRefreshReportView report={report} now={NOW} />);
    expect(
      screen.getByText("OpenCode — couldn't refresh: OpenCode didn't answer"),
    ).toBeTruthy();
  });
});

describe("CatalogRefreshFooter", () => {
  it("shows the refresh button, then replaces it with the report and stays put", async () => {
    vi.mocked(refreshModelCatalogs).mockResolvedValue(
      parseCatalogRefreshReport(CORE_ANSWER, NOW),
    );
    const { wrapper } = createQueryClientTestHarness();
    render(<CatalogRefreshFooter />, { wrapper });
    const button = screen.getByRole("button", { name: "Refresh model lists" });
    fireEvent.click(button);
    await waitFor(() =>
      expect(screen.getByText(/Claude Code — 17 models/)).toBeTruthy(),
    );
    // The button area is now the report; the button itself is gone.
    expect(
      screen.queryByRole("button", { name: "Refresh model lists" }),
    ).toBeNull();
    expect(screen.getByText(/Antigravity — 12 models/)).toBeTruthy();
  });

  it("keeps the button and explains when the refresh itself fails", async () => {
    vi.mocked(refreshModelCatalogs).mockRejectedValue(
      new Error("catalogue refresh failed: 502"),
    );
    const { wrapper } = createQueryClientTestHarness();
    render(<CatalogRefreshFooter />, { wrapper });
    fireEvent.click(screen.getByRole("button", { name: "Refresh model lists" }));
    await waitFor(() =>
      expect(screen.getByText(/Couldn't refresh the model lists/)).toBeTruthy(),
    );
    expect(
      screen.getByRole("button", { name: "Refresh model lists" }),
    ).toBeTruthy();
    expect(screen.getByText(/The list above is the one you already had/)).toBeTruthy();
  });
});
