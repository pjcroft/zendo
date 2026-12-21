import type { ThreadEventType } from "@cloudroom/domain";

// Build 56: two guards for a Cloud stream that isn't behaving.
//
// The first keeps catch-up quiet. A thread adopted with cursor 0, or one
// that was offline for a while, replays its whole history through the
// stream, and the loop used to notify the renderer per record — every
// notification invalidating the timeline and the sidebar while the next
// thousand records were still arriving. That's a large part of why an
// open could take tens of seconds and feel like the CPU was pegged. The
// gate holds those notifications until the replay reaches the head the
// Core reported at connect time, then sends one.
//
// The second is reconnect backoff. A stream that connects and then throws
// during replay used to reopen on the very next 1.5 s delivery tick,
// forever, replaying the same records each time. Each thread now waits
// longer between tries, with jitter so a hundred stuck threads don't all
// come back in the same tick.

export interface ReplayNotification {
  eventTypes: ThreadEventType[];
  historyRewritten: boolean;
  stateChanged: boolean;
}

export class QuietReplay {
  private head: number | null = null;
  private live = false;
  private held = false;
  private readonly eventTypes = new Set<ThreadEventType>();
  private historyRewritten = false;
  private stateChanged = false;

  constructor(
    private readonly notify: (notification: ReplayNotification) => void,
    private readonly onCaughtUp?: () => void,
  ) {}

  /** The Core's last sequence at connect time. Null means we couldn't ask,
   *  and the stream stays live rather than holding news we can't bound. */
  setHead(head: number | null, handled: number): void {
    this.head = head;
    if (head === null || head <= handled) {
      this.live = true;
      if (head !== null) this.onCaughtUp?.();
    }
  }

  get catchingUp(): boolean {
    return !this.live && this.head !== null;
  }

  note(
    sequence: number,
    eventTypes: readonly ThreadEventType[],
    stateChanged: boolean,
    historyRewritten = false,
  ): void {
    if (this.live) {
      this.notify({
        eventTypes: [...new Set(eventTypes)],
        historyRewritten,
        stateChanged,
      });
      return;
    }
    for (const type of eventTypes) this.eventTypes.add(type);
    this.stateChanged ||= stateChanged;
    this.historyRewritten ||= historyRewritten;
    this.held = true;
    if (this.head !== null && sequence >= this.head) {
      this.live = true;
      this.flush();
      this.onCaughtUp?.();
    }
  }

  /** Sends whatever catch-up accumulated. The stream calls this when it
   *  breaks, too: the records are saved, so the renderer should see them
   *  even though the replay never reached the head. */
  flush(): void {
    if (!this.held) return;
    this.held = false;
    const notification: ReplayNotification = {
      eventTypes: [...this.eventTypes],
      historyRewritten: this.historyRewritten,
      stateChanged: this.stateChanged,
    };
    this.eventTypes.clear();
    this.historyRewritten = false;
    this.stateChanged = false;
    this.notify(notification);
  }
}

export interface StreamRetryState {
  attempts: number;
  nextAt: number;
}

export const STREAM_RETRY_BASE_MS = 2_000;
export const STREAM_RETRY_MAX_MS = 60_000;
/** A stream that stayed up this long was healthy; its drop starts fresh. */
export const STREAM_HEALTHY_MS = 60_000;

export function streamBackoffMs(
  attempt: number,
  random: () => number = Math.random,
): number {
  const base = Math.min(
    STREAM_RETRY_MAX_MS,
    STREAM_RETRY_BASE_MS * 2 ** Math.max(0, attempt - 1),
  );
  // ±20% jitter, so threads that failed together don't retry together.
  return Math.round(base * (0.8 + random() * 0.4));
}

export function noteStreamFailure(
  current: StreamRetryState | undefined,
  now: number,
  livedMs: number,
  random: () => number = Math.random,
): StreamRetryState {
  const attempts =
    (livedMs >= STREAM_HEALTHY_MS ? 0 : (current?.attempts ?? 0)) + 1;
  return { attempts, nextAt: now + streamBackoffMs(attempts, random) };
}

export function streamRetryDue(
  current: StreamRetryState | undefined,
  now: number,
): boolean {
  return current === undefined || now >= current.nextAt;
}
