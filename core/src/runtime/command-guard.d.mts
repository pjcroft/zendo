export type GuardContext = {
  cwd?: string;
  workspace?: string;
  home?: string;
  scratch?: string;
  boundary?: { mode: "project" | "custom" | "full"; folders: string[] };
  grants?: string[];
  gitState?: (cwd: string | null) => { dirty: boolean; untracked: boolean } | null;
  gitDirty?: boolean;
  detailed?: boolean;
};
export type GuardVerdict = { decision: "allow" | "ask" | "block"; reason: string | null; rule: string | null; target: string | null };
export function checkCommand(command: unknown, context?: GuardContext): string | null;
export function inspectCommand(command: string, context?: GuardContext): GuardVerdict;
export function gitStateFor(cwd: string | null | undefined): { dirty: boolean; untracked: boolean } | null;
export function codexHookSource(): string;
export function codexGuardConfig(command: string): {
  "hooks.PreToolUse": { matcher: string; hooks: { async: boolean; command: string; timeout: number; type: string }[] }[];
  "hooks.state": Record<string, { enabled: boolean; trusted_hash: string }>;
};
export function commandGuardBlockReason(params: unknown): string | null;
export function shellQuote(value: string): string;
