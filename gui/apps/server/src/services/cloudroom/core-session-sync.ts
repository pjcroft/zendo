import type { AppDeps } from "../../types.js";
import { NotificationBuffer } from "../lib/notification-buffer.js";
import { cloudroom } from "./commands.js";

/** Keeps this GUI reconciled with the self-hosted Core, which owns the shared
 *  view of every server-backed thread (core-sync.ts; tweaks #28/#29/#38 are
 *  the adoption-only fallback for a Core that predates it).
 *
 *  The pass is one session list on a LAN plus whatever edits are waiting, so
 *  it runs every 15 seconds and shortly after launch rather than two minutes
 *  in — that delay was about adoption bursts, and reconciliation doesn't have
 *  them. One pass at a time, and a Core that's asleep or unreachable backs
 *  off instead of being asked four times a minute. Failures are swallowed: a
 *  later pass is the retry, and the outbox holds everything meanwhile. */
let nudge: (() => void) | null = null;

/**
 * A pass now, because something on this Mac just learned the Core has
 * news (build 66: the app card's poll saw a run going, so a Builder
 * may have been spawned a second ago).
 *
 * Fifteen seconds is the right clock for reconciliation and the wrong
 * one for watching agents appear. This doesn't add a second poller —
 * it asks the one pass to run early, at most once every four seconds,
 * one at a time, and never through a backoff. Build 56's renderer
 * storm came from uncapped fan-out, and a nudge that could queue or
 * overlap would be the same mistake in a smaller coat.
 */
export function nudgeCoreSessionSync(): void {
  nudge?.();
}

export function startCoreSessionSync(deps: AppDeps): void {
  let running = false;
  let failures = 0;
  let next = 0;
  let lastStarted = 0;
  const run = () => {
    if (running || Date.now() < next) return;
    running = true;
    lastStarted = Date.now();
    void (async () => {
      const buffer = new NotificationBuffer();
      const changed = await cloudroom(deps).syncSelfHostedCoreSessions(buffer);
      // Flushed inside `quietly`, so a title the Core just gave this Mac can't echo straight back out
      // through the change hook as if the user had typed it here.
      if (changed) cloudroom(deps).quietly(null, () => buffer.flushInto(deps.hub));
      failures = 0;
    })()
      .catch(() => {
        failures += 1;
        next = Date.now() + Math.min(15_000 * 2 ** failures, 5 * 60_000);
      })
      .finally(() => { running = false; });
  };
  nudge = () => {
    if (Date.now() - lastStarted < 4_000) return;
    run();
  };
  setTimeout(run, 10_000).unref();
  setInterval(run, 15_000).unref();
}
