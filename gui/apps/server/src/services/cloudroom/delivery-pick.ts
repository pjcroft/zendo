// Which Cloud threads the 1.5 s delivery tick works on, split out of delivery.ts to keep it under the size cap.
import type { CloudRuntime } from "./runtime.js";
import { sandboxThread } from "./sandboxes.js";
import { coreCatchUp, openBindings, type OpenBinding } from "./store.js";
import { streamRetryDue } from "./stream-retry.js";

const MAX_BACKGROUND_DELIVERIES = 8;
/** Build 56: urgent starts per tick get a ceiling too. Urgent used to mean
 *  uncapped, so a wake or a Core blip could start every watched, running
 *  and unsent thread in one tick. Sixteen a tick still drains a big backlog
 *  in seconds, and whatever waits keeps its place for the next tick. */
export const MAX_URGENT_STARTS_PER_TICK = 16;
type ReadHistory = (threadId: string) => Promise<unknown>;

function isUrgent(rt: CloudRuntime, row: OpenBinding): boolean {
  return (
    !row.sessionId ||
    Boolean(row.sending) ||
    ["pending", "starting", "active", "stopping"].includes(row.status) ||
    rt.host.watching(row.threadId)
  );
}

/** Prioritizes active, watched, and unsent threads and caps background fan-out so hundreds of open
 *  Cloud threads never storm deliveries at once. */
export function pickDeliveries(rt: CloudRuntime, readHistory: ReadHistory): string[] {
  const rows = openBindings(rt.host.db);
  const now = Date.now();
  let inFlight = 0;
  const urgent: Array<{ priority: number; threadId: string }> = [];
  const background: string[] = [];
  for (const row of rows) {
    if (rt.peek(row.threadId)?.delivery) {
      inFlight += 1;
      continue;
    }
    // A stream in reconnect backoff waits, unless the user has work queued
    // for it: a send shouldn't sit behind a retry timer.
    if (row.sessionId && !row.sending && !streamRetryDue(rt.peek(row.threadId)?.streamRetry, now)) continue;
    if (!needsDelivery(rt, readHistory, row)) continue;
    if (isUrgent(rt, row)) {
      // The user's own work first, then what's on screen, then the rest.
      const priority = !row.sessionId || row.sending ? 0 : rt.host.watching(row.threadId) ? 1 : 2;
      urgent.push({ priority, threadId: row.threadId });
    } else background.push(row.threadId);
  }
  const starts = urgent
    .sort((a, b) => a.priority - b.priority)
    .slice(0, MAX_URGENT_STARTS_PER_TICK)
    .map((entry) => entry.threadId);
  inFlight += starts.length;
  return [...starts, ...background.slice(0, Math.max(0, MAX_BACKGROUND_DELIVERIES - inFlight))];
}

/** The 1.5 s tick skips threads with nothing to do: a live stream with nothing unsent, or an idle sandbox
 *  absent from the shared awake list. Background idle threads wait for discover() to finish or recover
 *  instead of fanning out failed deliveries during a website blip. */
export function needsDelivery(rt: CloudRuntime, readHistory: ReadHistory, row: OpenBinding): boolean {
  const entry = rt.peek(row.threadId);
  // A fresh side chat stays unstarted until its first message so the user can pick any harness first.
  if (!row.sessionId && row.status === "idle" && !row.sending) return false;
  const running = ["pending", "starting", "active", "stopping"].includes(row.status);
  const live = Boolean(entry?.stream);
  const sandbox = sandboxThread(row.coreUrl);
  const detachedChild = Boolean(sandbox && sandbox !== row.threadId && !row.parentThreadId && entry?.leftParent !== row.sessionId);
  if (!row.sessionId || row.sending || running) {
    return !live || !row.sessionId || Boolean(row.sending) || Boolean(entry?.connectionIssues?.delivery) || detachedChild;
  }
  const watching = rt.host.watching(row.threadId);
  if (entry?.connectionIssues?.delivery) {
    if (!watching && sandbox && rt.sandboxes.hasAwakeIssue()) return false;
    return true;
  }
  // A Cloud thread streams here only while it's open on a screen here, a turn this computer sent runs, or this
  // computer acts for it (home). A computer is home for every thread only it prompts (docs/scopes/cloud-threads.md App 4).
  // Zendo sync: a server thread behind the Core catches its history up here too, home or not. The sync
  // pass marks it and clears it once the cursor reaches the Core, so this never streams everything forever.
  if (!watching && !rt.isHome(row.threadId) && !coreCatchUp.has(row.threadId)) {
    const hadIssue = Boolean(entry?.connectionIssues?.stream);
    if (live || hadIssue) {
      rt.detach(row.threadId);
      if (hadIssue) rt.notify(row.threadId);
    }
    return false;
  }
  if (!live && entry?.connectionIssues?.stream) {
    if (!watching && sandbox && rt.sandboxes.hasAwakeIssue()) return false;
    return true;
  }
  if (!live && sandbox) {
    const awake = rt.sandboxes.isAwake(sandbox);
    const forgotten = rt.sandboxes.isForgotten(sandbox);
    if (!awake && !forgotten) {
      if (!watching && (rt.sandboxes.awakeChecks === 0 || rt.sandboxes.hasAwakeIssue())) return false;
      if (!rt.sandboxes.hasAwakeIssue() && entry?.cutOffTries === undefined) {
        if (sandbox === row.threadId && watching) void readHistory(row.threadId);
        return false;
      }
    }
    if (entry?.sleptAtCheck === rt.sandboxes.awakeChecks && !awake) {
      if (sandbox === row.threadId && watching) void readHistory(row.threadId);
      return false;
    }
  }
  if (sandbox && sandbox !== row.threadId && !row.parentThreadId && entry?.leftParent !== row.sessionId) return true;
  return !live;
}
