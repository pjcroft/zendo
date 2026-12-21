import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { screen } from "electron";
import { z } from "zod";
import {
  DEFAULT_WINDOW_STATE,
  PRIMARY_WINDOW_STATE_KEY,
  type DisplayWorkArea,
  type PersistedWindowStateEntry,
  type PersistedWindowStateFile,
  type PersistedWindowState,
  type WindowBounds,
  type WindowStateKey,
} from "./types.js";

const WINDOW_STATE_FILE_NAME = "window-state.json";
// A corner peeking in by a few pixels isn't a visible window, and neither
// is a tall thin strip — the old area-only check passed both. Paul has to
// be able to grab the thing, so the overlap needs real width and height.
const MIN_VISIBLE_WIDTH = 100;
const MIN_VISIBLE_HEIGHT = 60;
let writeCounter = 0;

const windowBoundsSchema = z.object({
  height: z.number().int().positive(),
  width: z.number().int().positive(),
  x: z.number().int(),
  y: z.number().int(),
});

const persistedWindowStateSchema = z.object({
  bounds: windowBoundsSchema,
  isFullScreen: z.boolean(),
  isMaximized: z.boolean(),
});

const persistedWindowStateEntrySchema = persistedWindowStateSchema.extend({
  route: z.string().startsWith("/").optional(),
  stateKey: z.string().min(1),
});

const persistedWindowStateFileSchema = z.object({
  windows: z.array(persistedWindowStateEntrySchema),
});

interface ReadPersistedWindowStateArgs {
  stateKey: WindowStateKey;
  userDataPath: string;
}

interface ReadPersistedWindowStateEntriesArgs {
  userDataPath: string;
}

interface WritePersistedWindowStateEntriesArgs {
  entries: PersistedWindowStateEntry[];
  userDataPath: string;
}

interface RestoreWindowStateArgs {
  displayWorkAreas: DisplayWorkArea[];
  persistedState: PersistedWindowState | null;
}

interface HasVisibleAreaArgs {
  bounds: WindowBounds;
  displayWorkAreas: DisplayWorkArea[];
}

export interface StatefulBrowserWindow {
  getBounds(): WindowBounds;
  isDestroyed(): boolean;
  isFullScreen(): boolean;
  isMaximized(): boolean;
}

export interface PersistBrowserWindowStateSnapshot {
  browserWindow: StatefulBrowserWindow;
  route: string | null;
  stateKey: WindowStateKey;
}

interface PersistBrowserWindowStatesArgs {
  snapshots: PersistBrowserWindowStateSnapshot[];
  userDataPath: string;
}

interface RestoreBrowserWindowStateArgs {
  displayWorkAreas: DisplayWorkArea[] | null;
  stateKey: WindowStateKey;
  userDataPath: string;
}

interface RemovePersistedWindowStateArgs {
  stateKey: WindowStateKey;
  userDataPath: string;
}

interface RemovePersistedWindowStateEntryArgs {
  entries: PersistedWindowStateEntry[];
  stateKey: WindowStateKey;
}

interface CreatePersistedWindowStateEntryArgs {
  browserWindow: StatefulBrowserWindow;
  route: string | null;
  stateKey: WindowStateKey;
}

interface IntersectingAreaArgs {
  bounds: WindowBounds;
  workArea: DisplayWorkArea;
}

function windowStatePath(userDataPath: string): string {
  return join(userDataPath, WINDOW_STATE_FILE_NAME);
}

function parsePersistedWindowStateFile(
  rawState: string,
): PersistedWindowStateFile | null {
  const parsedJson = JSON.parse(rawState);
  const parsedFile = persistedWindowStateFileSchema.safeParse(parsedJson);
  if (parsedFile.success) {
    return parsedFile.data;
  }

  const parsedLegacyState = persistedWindowStateSchema.safeParse(parsedJson);
  if (!parsedLegacyState.success) {
    return null;
  }

  return {
    windows: [
      {
        ...parsedLegacyState.data,
        stateKey: PRIMARY_WINDOW_STATE_KEY,
      },
    ],
  };
}

function intersectionSize(args: IntersectingAreaArgs): {
  height: number;
  width: number;
} {
  const left = Math.max(args.bounds.x, args.workArea.x);
  const right = Math.min(
    args.bounds.x + args.bounds.width,
    args.workArea.x + args.workArea.width,
  );
  const top = Math.max(args.bounds.y, args.workArea.y);
  const bottom = Math.min(
    args.bounds.y + args.bounds.height,
    args.workArea.y + args.workArea.height,
  );
  return {
    height: Math.max(0, bottom - top),
    width: Math.max(0, right - left),
  };
}

export function hasVisibleArea(args: HasVisibleAreaArgs): boolean {
  return args.displayWorkAreas.some((workArea) => {
    const overlap = intersectionSize({ bounds: args.bounds, workArea });
    return (
      overlap.width >= Math.min(MIN_VISIBLE_WIDTH, args.bounds.width) &&
      overlap.height >= Math.min(MIN_VISIBLE_HEIGHT, args.bounds.height)
    );
  });
}

/**
 * Saved bounds that don't land on any display the system reports, centered
 * on the primary display instead. Paul hit this live on 2026-12-17: Zendo
 * restored at x=5144, y=1488 inside a hidden virtual display, so he got a
 * Dock dot and no window while the app sat there healthy. The saved size
 * survives — only the position was nonsense — unless it's larger than the
 * primary work area, in which case it shrinks to fit rather than spilling
 * off both edges.
 *
 * `displayWorkAreas[0]` is the primary display; `getDisplayWorkAreas`
 * puts it first, and callers that inject their own list owe the same order.
 */
function clampToPrimaryDisplay(args: HasVisibleAreaArgs): WindowBounds | null {
  const primary = args.displayWorkAreas[0];
  if (primary === undefined) {
    return null;
  }
  const width = Math.min(args.bounds.width, primary.width);
  const height = Math.min(args.bounds.height, primary.height);
  return {
    height,
    width,
    x: Math.round(primary.x + (primary.width - width) / 2),
    y: Math.round(primary.y + (primary.height - height) / 2),
  };
}

export function restoreWindowState(
  args: RestoreWindowStateArgs,
): PersistedWindowState {
  if (args.persistedState === null) {
    return DEFAULT_WINDOW_STATE;
  }

  if (
    hasVisibleArea({
      bounds: args.persistedState.bounds,
      displayWorkAreas: args.displayWorkAreas,
    })
  ) {
    // On a real display, including a second monitor: exactly as saved.
    // This fix must not start rearranging windows Paul placed on purpose.
    return args.persistedState;
  }

  const clamped = clampToPrimaryDisplay({
    bounds: args.persistedState.bounds,
    displayWorkAreas: args.displayWorkAreas,
  });
  if (clamped === null) {
    return DEFAULT_WINDOW_STATE;
  }
  // The marker string doubles as the installer's bundle gate for R08:
  // esbuild strips comments, so a comment couldn't prove the clamp shipped.
  const saved = args.persistedState.bounds;
  process.stderr.write(
    `window-clamp: rescued off-screen window from x=${saved.x} y=${saved.y} ` +
      `${saved.width}x${saved.height} to x=${clamped.x} y=${clamped.y} ` +
      `${clamped.width}x${clamped.height} on the primary display\n`,
  );
  return { ...args.persistedState, bounds: clamped };
}

export async function readPersistedWindowState(
  args: ReadPersistedWindowStateArgs,
): Promise<PersistedWindowState | null> {
  const entries = await readPersistedWindowStateEntries({
    userDataPath: args.userDataPath,
  });
  const entry = entries.find(
    (candidate) => candidate.stateKey === args.stateKey,
  );
  if (entry === undefined) {
    return null;
  }
  return {
    bounds: entry.bounds,
    isFullScreen: entry.isFullScreen,
    isMaximized: entry.isMaximized,
  };
}

export async function readPersistedWindowStateEntries(
  args: ReadPersistedWindowStateEntriesArgs,
): Promise<PersistedWindowStateEntry[]> {
  try {
    const rawState = await readFile(windowStatePath(args.userDataPath), "utf8");
    const parsed = parsePersistedWindowStateFile(rawState);
    if (parsed === null) {
      return [];
    }
    const seen = new Set<WindowStateKey>();
    const deduped: PersistedWindowStateEntry[] = [];
    for (const entry of parsed.windows) {
      if (seen.has(entry.stateKey)) {
        continue;
      }
      seen.add(entry.stateKey);
      deduped.push(entry);
    }
    return deduped;
  } catch {
    return [];
  }
}

export async function writePersistedWindowStateEntries(
  args: WritePersistedWindowStateEntriesArgs,
): Promise<void> {
  await mkdir(args.userDataPath, { recursive: true });
  const targetPath = windowStatePath(args.userDataPath);
  writeCounter += 1;
  const tempPath = `${targetPath}.${process.pid}.${writeCounter}.tmp`;
  const payload = `${JSON.stringify({ windows: args.entries }, null, 2)}\n`;
  try {
    await writeFile(tempPath, payload, "utf8");
    await rename(tempPath, targetPath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

export interface DisplayLike {
  detected: boolean;
  id: number;
  workArea: DisplayWorkArea;
}

/**
 * Work areas worth trusting a window to, primary first.
 *
 * Electron's `Display` carries more than bounds, but not enough to settle
 * the case Paul hit on 2026-12-17. Two fields are real signals and both
 * get used here: `detected` is false for a display the system isn't
 * currently detecting (Chromium keeps such an entry around when every
 * display drops, for example), and a negative `id` is never a real
 * monitor — Electron documents -1 as invalid/unknown and -10 as a virtual
 * display for a unified desktop. A non-primary display failing either
 * test doesn't count as somewhere a window can live. The primary always
 * stays, whatever it reports: it's the rescue target, and a headless or
 * curtained session may report nothing better.
 *
 * What this can't tell apart, stated plainly: a macOS virtual display
 * another app creates (the CGVirtualDisplay kind) comes back as an
 * ordinary external monitor — detected, positive display id, plausible
 * size and refresh rate. Electron doesn't expose the vendor, model, or
 * serial CoreGraphics knows, `internal` is false for every real external
 * monitor too, and `label` is free text the creating app or the user
 * chose, so guessing from it would misfire on real hardware. If a hidden
 * virtual display is still enumerated at launch, a window saved inside
 * it looks legitimately placed and the clamp won't move it. The clamp
 * covers the display having gone away, plus corners and slivers; it
 * doesn't cover a display that's present but invisible.
 */
export function displayWorkAreasFromDisplays(args: {
  displays: DisplayLike[];
  primary: DisplayLike;
}): DisplayWorkArea[] {
  return [
    args.primary,
    ...args.displays.filter(
      (display) =>
        display.id !== args.primary.id && display.detected && display.id >= 0,
    ),
  ].map((display) => display.workArea);
}

export function getDisplayWorkAreas(): DisplayWorkArea[] {
  // Primary first: `restoreWindowState` centers off-screen windows on
  // entry zero, and `getAllDisplays` order isn't a promise.
  return displayWorkAreasFromDisplays({
    displays: screen.getAllDisplays(),
    primary: screen.getPrimaryDisplay(),
  });
}

function browserWindowBounds(
  browserWindow: StatefulBrowserWindow,
): WindowBounds {
  const bounds = browserWindow.getBounds();
  return {
    height: bounds.height,
    width: bounds.width,
    x: bounds.x,
    y: bounds.y,
  };
}

export async function restoreBrowserWindowState(
  args: RestoreBrowserWindowStateArgs,
): Promise<PersistedWindowState> {
  return restoreWindowState({
    displayWorkAreas: args.displayWorkAreas ?? getDisplayWorkAreas(),
    persistedState: await readPersistedWindowState({
      stateKey: args.stateKey,
      userDataPath: args.userDataPath,
    }),
  });
}

function createPersistedWindowStateEntry(
  args: CreatePersistedWindowStateEntryArgs,
): PersistedWindowStateEntry {
  return {
    bounds: browserWindowBounds(args.browserWindow),
    isFullScreen: args.browserWindow.isFullScreen(),
    isMaximized: args.browserWindow.isMaximized(),
    ...(args.route === null ? {} : { route: args.route }),
    stateKey: args.stateKey,
  };
}

function removePersistedWindowStateEntry(
  args: RemovePersistedWindowStateEntryArgs,
): PersistedWindowStateEntry[] {
  const entries: PersistedWindowStateEntry[] = [];
  for (const entry of args.entries) {
    if (entry.stateKey !== args.stateKey) {
      entries.push(entry);
    }
  }
  return entries;
}

export async function removePersistedWindowState(
  args: RemovePersistedWindowStateArgs,
): Promise<void> {
  const entries = await readPersistedWindowStateEntries({
    userDataPath: args.userDataPath,
  });
  await writePersistedWindowStateEntries({
    entries: removePersistedWindowStateEntry({
      entries,
      stateKey: args.stateKey,
    }),
    userDataPath: args.userDataPath,
  });
}

export async function persistBrowserWindowStates(
  args: PersistBrowserWindowStatesArgs,
): Promise<void> {
  const entries: PersistedWindowStateEntry[] = [];
  for (const snapshot of args.snapshots) {
    if (!snapshot.browserWindow.isDestroyed()) {
      entries.push(
        createPersistedWindowStateEntry({
          browserWindow: snapshot.browserWindow,
          route: snapshot.route,
          stateKey: snapshot.stateKey,
        }),
      );
    }
  }

  await writePersistedWindowStateEntries({
    entries,
    userDataPath: args.userDataPath,
  });
}
