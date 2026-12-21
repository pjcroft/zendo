import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTelemetryService,
  runWithTelemetryAppSurface,
} from "../../src/services/system/telemetry.js";

// Zendo build 65: upstream's telemetry suite tested a sender that no longer
// exists. These tests pin the replacement contract instead -- no setting,
// environment or target can make the service send anything or create an
// install ID. Local statistics were never fed by this service (Analytics
// and Wrapped read thread history on each load), so their own tests still
// cover them.
describe("telemetry service (build 65: removed at the source)", () => {
  let dataDir: string;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "bb-telemetry-test-"));
    fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    await rm(dataDir, { recursive: true, force: true });
  });

  const create = (overrides: Record<string, unknown> = {}) =>
    createTelemetryService({
      appSurface: "desktop",
      appVersion: "1.2.3",
      dataDir,
      desktopVersion: "v66",
      telemetryEnabled: true,
      enabled: true,
      logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
      ...overrides,
    } as Parameters<typeof createTelemetryService>[0]);

  it("stays a no-op even when every switch says enabled", async () => {
    const telemetry = await create();
    telemetry.setTargetSource(async () => ({ website: "https://example.test" }));
    telemetry.setEnabled(true);
    telemetry.capture({ name: "app_started" });
    runWithTelemetryAppSurface("desktop", () => {
      telemetry.capture({
        name: "token_usage",
        properties: { day: "2026-12-19", provider: "claude-code", model: "Opus 5.5", is_child_thread: false, input: 10, cached: 0, cache_write: 0, output: 5, turns: 1 },
      });
    });
    telemetry.capturePlugin("automations", "plan_loops", { action: "opened" });
    telemetry.recordFeatureUsage("app", {});
    telemetry.recordUiHealth({});
    telemetry.flushHourly();
    await telemetry.flush();

    expect(telemetry.isEnabled()).toBe(false);
    expect(telemetry.pendingCount()).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    // No install ID file, and nothing else written either.
    expect(await readdir(dataDir)).toEqual([]);
  });

  it("has no timers left to flush anything later", async () => {
    vi.useFakeTimers();
    const telemetry = await create();
    telemetry.capture({ name: "app_started" });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
