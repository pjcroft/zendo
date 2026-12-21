import { Icon } from "@cloudroom/shared-ui/icon";
import { cn } from "@cloudroom/shared-ui/lib/utils";

// The cloud queue: these cards only say what an upstream account's Cloud is doing and offer Local instead.
// Zendo build 65 removed every upgrade button, price, plan meter, credits pop-up and queue chip that
// used to live here -- Paul's Cloud is his server, and it has nothing to sell him.
export type CloudQueue = { position: number; total: number; regionBlocked: boolean };
export type CloudCapacity = "paid" | "priority";

/** Under the new-thread composer when Metal is near capacity and reserving slots for higher plans (ADR 20261124-103714). */
export function CloudCapacityCard({ capacity }: { capacity: CloudCapacity; onUseLocal?: () => void }) {
  const priority = capacity === "priority";
  return (
    <section aria-label="Cloud capacity reserved" className="mt-3 flex gap-3 rounded-lg border border-warning/30 bg-surface-raised-solid p-4">
      <Icon name="Cloud" className="mt-0.5 size-4 shrink-0 text-warning-text" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground">
          {priority ? "Cloud capacity is reserved for priority plans" : "Cloud capacity is reserved for paid plans"}
        </p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {priority
            ? "Cloud servers are near full capacity right now, so the last VM slots are reserved for Super, Business, and Ultra plans. Your existing Cloud threads keep working, and "
            : "Cloud servers are near full capacity right now, so remaining VM slots are reserved for paid plans. Your existing Cloud threads keep working, and "}
        </p>
      </div>
    </section>
  );
}

/** "Dec 18" from an ISO date, or null. */
export const limitDay = (iso: string | null | undefined) => {
  const at = iso ? new Date(iso) : null;
  return at && Number.isFinite(at.getTime()) ? at.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : null;
};

/** Under the new-thread composer when Free's Cloud is used up (David, 2026-11-26): says so before the send, with when it
 *  comes back, and offers Local, which is free and unlimited. Send still works: the thread waits for the reset. */
export function CloudLimitCard({ limit }: { limit: { kind: "credits" | "threads"; resetsAt: string | null }; onUseLocal?: () => void }) {
  const day = limitDay(limit.resetsAt);
  return (
    <section aria-label="Free Cloud limit" className="mt-3 flex gap-3 rounded-lg border border-warning/30 bg-surface-raised-solid p-4">
      <Icon name="Cloud" className="mt-0.5 size-4 shrink-0 text-warning-text" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground">
          {limit.kind === "threads" ? "You used Free's 10 Cloud threads this month" : "You used Free's Cloud Credits this month"}
        </p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {day ? `Cloud starts again on ${day}.` : "Cloud starts again when your credits refill."} 
        </p>
      </div>
    </section>
  );
}

/** Under the new-thread composer while Cloud is picked and the account waits. */
export function CloudQueueCard({ queue }: { queue: CloudQueue; onUseLocal?: () => void }) {
  const local = null;
  if (queue.regionBlocked) {
    return (
      <section aria-label="Cloud unavailable" className="mt-3 flex gap-3 rounded-lg border border-foreground/10 bg-surface-raised-solid p-4">
        <Icon name="Cloud" className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <p className="text-sm font-medium text-foreground">Cloud isn't available in your region yet</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">We're adding cloud capacity region by region. </p>
          </div>
          {local}
        </div>
      </section>
    );
  }
  // The share of the line behind you: it fills up as people ahead get in.
  const behind = queue.total > 0 ? Math.max(4, Math.round(((queue.total - queue.position + 1) / queue.total) * 100)) : 4;
  return (
    <section aria-label="Cloud queue" className="mt-3 flex gap-3 rounded-lg border border-foreground/10 bg-surface-raised-solid p-4">
      <Icon name="Cloud" className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium text-foreground">You're in the cloud queue</p>
          <span className="rounded-full bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary">#{queue.position.toLocaleString("en-US")} in line</span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">We let people into the cloud in small batches so it stays fast. We'll tell you here when it's your turn. </p>
        <div className="mt-3 h-1 overflow-hidden rounded-full bg-foreground/10"><div className="h-full rounded-full bg-primary" style={{ width: `${behind}%` }} /></div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {local}
        </div>
      </div>
    </section>
  );
}

/** Cloud Credits left as one bar, like /billing: extra credits first, in blue, then the plan's. A bar empties from the
 *  right, so extra reads as used last, as it is (ADR 0317). Without extra credits it is the plan's bar alone. */
/** When plan credits refill, all at once (ADR 20261108-142517). A paid plan's wait for that payment, charged during
 *  the day, so it's late only once the day is over. Older websites send none. */
export function refillText(resetsAt: string | null | undefined, now = Date.now()) {
  const date = refillDate(resetsAt, now);
  if (date) return `Your credits refill on ${date}.`;
  return resetsAt ? "Your credits refill once your next payment goes through." : "Your credits refill every month.";
}

/** The refill day, like "Dec 24"; null when unknown or that payment is late. */
export function refillDate(resetsAt: string | null | undefined, now = Date.now()) {
  if (!resetsAt || now >= Date.parse(resetsAt) + 86_400_000) return null;
  return new Date(resetsAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function CreditsBar({ plan, limit, extra, extraTotal, className, planClassName, edgeClassName }: { plan: number; limit: number; extra: number; extraTotal: number; className: string; planClassName: string; edgeClassName: string }) {
  const room = limit + (extra > 0 ? Math.max(extra, extraTotal) : 0), width = (part: number) => `${room > 0 ? Math.min(100, (part / room) * 100) : 0}%`;
  return (
    <div className={cn("flex overflow-hidden rounded-full", className)}>
      {extra > 0 && <div className={cn("h-full bg-sky-400", plan > 0 && "border-r-2", edgeClassName)} style={{ width: width(extra) }} />}
      <div className={cn("h-full", extra > 0 ? null : "rounded-full", planClassName)} style={{ width: width(plan) }} />
    </div>
  );
}
