import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  displayWorkAreasFromDisplays,
  hasVisibleArea,
  readPersistedWindowStateEntries,
  restoreWindowState,
  writePersistedWindowStateEntries,
} from "../src/window-state.js";
import {
  type DisplayWorkArea,
  type PersistedWindowStateEntry,
  type PersistedWindowState,
} from "../src/types.js";

interface TempDir {
  path: string;
}

const displayWorkAreas: DisplayWorkArea[] = [
  {
    height: 900,
    width: 1440,
    x: 0,
    y: 0,
  },
];

const tempDirs: TempDir[] = [];

async function createTempDir(): Promise<TempDir> {
  const path = await mkdtemp(join(tmpdir(), "bb-desktop-window-state-"));
  const tempDir = { path };
  tempDirs.push(tempDir);
  return tempDir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const tempDir = tempDirs.pop();
    if (tempDir !== undefined) {
      await rm(tempDir.path, { force: true, recursive: true });
    }
  }
});

describe("window state helpers", () => {
  it("restores a persisted state when the bounds are visible", () => {
    const persistedState: PersistedWindowState = {
      bounds: {
        height: 700,
        width: 1024,
        x: 100,
        y: 100,
      },
      isFullScreen: false,
      isMaximized: true,
    };

    expect(
      restoreWindowState({
        displayWorkAreas,
        persistedState,
      }),
    ).toEqual(persistedState);
  });

  it("centers offscreen bounds on the primary display, keeping the saved size", () => {
    const persistedState: PersistedWindowState = {
      bounds: {
        height: 700,
        width: 1024,
        x: 10_000,
        y: 10_000,
      },
      isFullScreen: false,
      isMaximized: true,
    };

    expect(
      restoreWindowState({
        displayWorkAreas,
        persistedState,
      }),
    ).toEqual({
      ...persistedState,
      bounds: { height: 700, width: 1024, x: 208, y: 100 },
    });
  });

  it("rescues Paul's hidden-virtual-display bounds (x=5144, y=1488)", () => {
    // 2026-12-17: a Dock dot and no window, while the app was healthy.
    const persistedState: PersistedWindowState = {
      bounds: { height: 720, width: 1100, x: 5144, y: 1488 },
      isFullScreen: false,
      isMaximized: false,
    };

    expect(restoreWindowState({ displayWorkAreas, persistedState })).toEqual({
      ...persistedState,
      bounds: { height: 720, width: 1100, x: 170, y: 90 },
    });
  });

  it("treats a corner or a thin strip as offscreen, not visible", () => {
    for (const bounds of [
      // Five pixels of corner.
      { height: 700, width: 1024, x: 1435, y: 895 },
      // A 20px-wide, full-height strip. The old area-only check passed
      // this (14,000 px²), and nobody can grab it.
      { height: 700, width: 1024, x: 1420, y: 100 },
    ]) {
      expect(hasVisibleArea({ bounds, displayWorkAreas })).toBe(false);
      expect(
        restoreWindowState({
          displayWorkAreas,
          persistedState: { bounds, isFullScreen: false, isMaximized: false },
        }).bounds,
      ).toEqual({ height: 700, width: 1024, x: 208, y: 100 });
    }
  });

  it("shrinks an oversized offscreen window to fit the primary display", () => {
    const persistedState: PersistedWindowState = {
      bounds: { height: 2000, width: 3000, x: 5144, y: 1488 },
      isFullScreen: false,
      isMaximized: false,
    };

    expect(restoreWindowState({ displayWorkAreas, persistedState })).toEqual({
      ...persistedState,
      bounds: { height: 900, width: 1440, x: 0, y: 0 },
    });
  });

  it("leaves a window on a second display exactly as saved", () => {
    const persistedState: PersistedWindowState = {
      bounds: { height: 800, width: 1200, x: 1700, y: 120 },
      isFullScreen: false,
      isMaximized: false,
    };

    expect(
      restoreWindowState({
        // Primary first, then the second monitor to its right.
        displayWorkAreas: [
          { height: 900, width: 1440, x: 0, y: 0 },
          { height: 1080, width: 1920, x: 1440, y: 0 },
        ],
        persistedState,
      }),
    ).toEqual(persistedState);
  });

  it("doesn't trust undetected or negative-id displays, but always keeps the primary", () => {
    const primary = {
      detected: true,
      id: 1,
      workArea: { height: 900, width: 1440, x: 0, y: 0 },
    };
    const second = {
      detected: true,
      id: 2,
      workArea: { height: 1080, width: 1920, x: 1440, y: 0 },
    };
    expect(
      displayWorkAreasFromDisplays({
        displays: [
          // Primary listed again, and not first: order isn't a promise.
          second,
          primary,
          // The system isn't detecting this one any more.
          {
            detected: false,
            id: 3,
            workArea: { height: 1080, width: 1920, x: 3360, y: 0 },
          },
          // Electron: -10 is a virtual unified-desktop display, -1 invalid.
          {
            detected: true,
            id: -10,
            workArea: { height: 1080, width: 1920, x: 5144, y: 1488 },
          },
          {
            detected: true,
            id: -1,
            workArea: { height: 1080, width: 1920, x: 8000, y: 0 },
          },
        ],
        primary,
      }),
    ).toEqual([primary.workArea, second.workArea]);

    // A window saved on the dropped display gets rescued, not trusted.
    expect(
      restoreWindowState({
        displayWorkAreas: displayWorkAreasFromDisplays({
          displays: [
            primary,
            {
              detected: false,
              id: 3,
              workArea: { height: 1080, width: 1920, x: 3360, y: 0 },
            },
          ],
          primary,
        }),
        persistedState: {
          bounds: { height: 720, width: 1100, x: 3400, y: 100 },
          isFullScreen: false,
          isMaximized: false,
        },
      }).bounds,
    ).toEqual({ height: 720, width: 1100, x: 170, y: 90 });

    // The primary is the rescue target even when it reports undetected
    // (headless or curtained session); dropping it would leave nothing.
    expect(
      displayWorkAreasFromDisplays({
        displays: [{ ...primary, detected: false }],
        primary: { ...primary, detected: false },
      }),
    ).toEqual([primary.workArea]);
  });

  it("requires meaningful overlap with a display work area", () => {
    expect(
      hasVisibleArea({
        bounds: {
          height: 400,
          width: 400,
          x: 1_435,
          y: 895,
        },
        displayWorkAreas,
      }),
    ).toBe(false);
  });

  it("persists and reads multiple window states across restart", async () => {
    const tempDir = await createTempDir();
    const persistedStates: PersistedWindowStateEntry[] = [
      {
        bounds: {
          height: 720,
          width: 1100,
          x: 40,
          y: 60,
        },
        isFullScreen: false,
        isMaximized: true,
        stateKey: "main",
      },
      {
        bounds: {
          height: 740,
          width: 1120,
          x: 240,
          y: 160,
        },
        isFullScreen: false,
        isMaximized: false,
        stateKey: "window-2",
      },
    ];

    await writePersistedWindowStateEntries({
      entries: persistedStates,
      userDataPath: tempDir.path,
    });

    await expect(
      readPersistedWindowStateEntries({ userDataPath: tempDir.path }),
    ).resolves.toEqual(persistedStates);
  });

  it("reads legacy single-window state as the main window entry", async () => {
    const tempDir = await createTempDir();
    const legacyState: PersistedWindowState = {
      bounds: {
        height: 720,
        width: 1100,
        x: 40,
        y: 60,
      },
      isFullScreen: false,
      isMaximized: true,
    };

    await writeFile(
      join(tempDir.path, "window-state.json"),
      `${JSON.stringify(legacyState, null, 2)}\n`,
      "utf8",
    );

    await expect(
      readPersistedWindowStateEntries({ userDataPath: tempDir.path }),
    ).resolves.toEqual([
      {
        ...legacyState,
        stateKey: "main",
      },
    ]);
  });
});
