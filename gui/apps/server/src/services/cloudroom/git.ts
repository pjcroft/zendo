// Build 72 removed Zendo's git feature: no repo attaching, no branch
// picker, no diff panel, no footer chip, and no cloud git routes. Paul
// can still tell a bot to clone a repo, and that bot uses git itself.
// What stays here is only what non-git code shares: running a script in
// a thread's folder (the skills list does that) needs these errors and
// the saved folder path.
export class CloudGitError extends Error {
  constructor(message: string, readonly exitCode: number | null) { super(message); }
}

/** The thread has no session yet, so there is no sandbox to ask. */
export class CloudThreadUnstarted extends CloudGitError {
  constructor() { super("The cloud thread has not started yet.", null); }
}

export function savedWorkspacePath(lastWorkspace: string | null): string | null {
  if (!lastWorkspace) return null;
  try {
    const value = JSON.parse(lastWorkspace) as { path?: unknown } | null;
    return typeof value?.path === "string" && value.path ? value.path : null;
  } catch { return null; }
}
